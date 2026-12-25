// What the pages ask for: keeping minis, the gallery and the account. Everything here is
// checked again on the server, whatever the page showed.
import type { IncomingMessage, ServerResponse } from "node:http"
import { fromFile, type Doc } from "../shared/doc.ts"
import { fileName, ORCA_PRINTERS } from "../shared/threemf.ts"
import type { Kept, Site } from "../shared/protocol.ts"
import { down, goneText, NOT_NOW, type Account, type Accounts } from "./accounts.ts"
import type { Addresses } from "./address.ts"
import { shopFor, type Billing } from "./billing.ts"
import { claims, creations, LIMITS, lookups, Refusal, tooMany, tooManyMinis, work } from "./limits.ts"
import { viewOnly } from "./links.ts"
import type { PrintLinks } from "./print-links.ts"
import { humanPerson, whoIs, type Rooms } from "./rooms.ts"
import { siteTerms } from "./settings.ts"
import { handleShop } from "./shop.ts"
import { endSession, sessionOf } from "./signin.ts"

export type Desk = { rooms: Rooms; accounts: Accounts; billing: Billing; addresses: Addresses; links: PrintLinks }
export type Ask = Desk & { req: IncomingMessage; res: ServerResponse; who: string; url: URL; path: string; readJson(most: number): Promise<any>; send(code: number, v: unknown): void }

/**
 * Who is signed in. A page of another site could send the cookie along, so changes must come from exactly ours:
 * the same host without https counts as another one, because anybody on the way could have written that page.
 */
function signedIn({ accounts, req }: Pick<Ask, "accounts" | "req">): Account | null {
  const token = sessionOf(accounts, req)
  if (token && req.method !== "GET" && req.headers.origin !== accounts.config?.url) throw new Refusal(403, "Do this on the page itself.")
  return accounts.who(token)
}
function mustBeSignedIn(ask: Ask): Account {
  const me = signedIn(ask)
  if (me) return me
  if (ask.accounts.status === "down") throw down()
  throw new Refusal(401, "You are not signed in any more. Sign in again.")
}
const pay = (who: string, cost: number) => { if (!work.take(who, cost)) throw new Refusal(429, tooMany(who)) }
/** The same answer whether it belongs to somebody else or does not exist. */
const notYours = () => new Refusal(404, "There is no such mini in your gallery.")
/** Who renames a mini in the gallery, which must not send the browser's secret. The same after a restart, and nobody can tell from it whose account it is. */
const renamer = (me: Account) => ({ secret: `gallery-of-account-${me.id}` })

/** The mini behind a link that may be used to change it. */
async function toChange(rooms: Rooms, who: string, link: string): Promise<string | null> {
  const found = await lookups.find(who, () => rooms.access(link))
  if (found?.role === "view") throw viewOnly()
  return found && found.id
}

/** False if it is not for us. */
export async function handleApi(ask: Ask): Promise<boolean> {
  const { rooms, accounts, addresses, links, req, res, who, url, path, readJson, send } = ask, does = `${req.method} ${path}`
  if (req.method !== "GET" && addresses.foreign(req)) throw new Refusal(403, "Do this on the page itself.")
  res.setHeader("cache-control", "no-store")

  if (does === "GET /api/site") {
    const me = signedIn(ask)
    send(200, {
      accounts: accounts.status, ...(me && { account: { id: me.id, minis: accounts.count(me), unlimited: me.plan === "unlimited" } }),
      operator: accounts.operator,
      terms: siteTerms(),
      cloudflare: addresses.cloudflare, shop: shopFor(ask.billing),
    } satisfies Site)
    return true
  }

  // ---- any mini, for whoever has its link ----

  if (does === "POST /api/minis/from-file") {
    await rooms.mayCreate()
    pay(who, 2)
    const doc = fromFile(await readJson(LIMITS.importBytes))
    await start(ask, doc)
    return true
  }
  if (does === "GET /api/minis") {
    const ids = [...new Set((url.searchParams.get("ids") ?? "").split(","))].filter(Boolean).slice(0, 12)
    const look = async (link: string) => {
      try {
        const a = await rooms.access(link), s = a && (await rooms.look(a.id))
        if (!s || "gone" in s) return s && { gone: goneText(s.gone) }
        return { life: a.role === "edit" ? accounts.life(a.id, s) : null }
      } catch (e) {
        if (!(e instanceof Refusal)) throw e
        return e.status === 410 ? { gone: e.message } : { life: null } // one that is damaged must not cost the others
      }
    }
    let found: Awaited<ReturnType<typeof look>>[] = []
    // A page asks for all its recent minis at once. Old ones nobody remembers count as one wrong link, or a few visits would use up the limit.
    await lookups.find(who, async () => { found = await Promise.all(ids.map(look)); return found.includes(null) ? null : true })
    send(200, Object.fromEntries(ids.map((id, i) => [id, found[i] ?? null])))
    return true
  }
  const one = /^\/api\/minis\/([\w-]{1,100})(\/claim|\/links)?$/.exec(path), link = one?.[1]
  if (link && !one[2] && req.method === "GET") {
    const found = await lookups.find(who, async () => { const a = await rooms.access(link), s = a && (await rooms.look(a.id)); return s && { ...a, s } }).catch((e) => {
      if (e instanceof Refusal && e.status === 410) return send(410, { error: e.message, gone: true })
      throw e
    })
    if (res.headersSent) return true
    const s = found?.s, me = signedIn(ask)
    // `gone` tells an open page to stop trying. Any other 404 may only be a proxy's.
    if (!s) return send(404, { error: "That mini does not exist.", gone: true }), true
    if ("gone" in s) return send(410, { error: goneText(s.gone), gone: true }), true
    // Who only looks is told nothing about who owns it, and neither is the owner who came through that link.
    if (found!.role === "view") return send(200, { life: null, mine: false }), true
    const mine = !!me && accounts.owns(me, found!.id)
    send(200, { life: accounts.life(found!.id, s, mine), mine })
    return true
  }
  if (link && one[2] === "/links" && req.method === "POST") {
    const me = mustBeSignedIn(ask)
    pay(who, 5)
    const { replace } = (await readJson(4096)) ?? {}, id = await toChange(rooms, who, link)
    if (replace !== "edit" && replace !== "view") throw new Refusal(400, "Say which link to replace: edit or view.")
    if (!id) throw new Refusal(404, "That mini does not exist.")
    const owns = () => accounts.owns(me, id)
    if (!owns()) throw new Refusal(403, "Only the owner of this mini can replace its links.")
    const { edit, view } = await rooms.replaceLink(id, replace, link, owns)
    send(200, { edit, view })
    return true
  }
  if (link && one[2] === "/claim" && req.method === "POST") {
    const me = mustBeSignedIn(ask)
    if (!claims.take(who)) throw new Refusal(429, tooMany(who))
    const { secret } = (await readJson(4096)) ?? {}
    const id = await toChange(rooms, who, link)
    if (!id || !(await rooms.exists(id))) throw new Refusal(404, "That mini does not exist.")
    await rooms.claim(id, me, secret)
    send(200, { ok: true })
    return true
  }
  const print = /^\/api\/minis\/([\w-]{1,100})\/print-link$/.exec(path)?.[1]
  if (print && req.method === "POST") {
    pay(who, 1)
    const { orca } = (await readJson(4096)) ?? {}
    const found = await lookups.find(who, () => rooms.enter(print))
    if (!found) throw new Refusal(404, "No such mini.")
    const code = links.add(who, print, typeof orca === "string" && Object.hasOwn(ORCA_PRINTERS, orca) ? orca : undefined)
    // Slicers take the file's name from the end of the address, and nothing may follow it.
    send(201, { file: `${addresses.origin(req)}/print/${code}/${fileName(found.room.doc)}` })
    return true
  }

  // ---- the account and what is in it ----

  if (does === "POST /api/sign-out") {
    const token = sessionOf(accounts, req), { everywhere } = (await readJson(4096)) ?? {}
    signedIn(ask) // refuses other sites
    if (token) try { accounts.signOut(token, everywhere === true) } catch (e) {
      // This browser can still forget who it was. The others cannot be reached.
      if (everywhere === true) throw new Refusal(503, "Accounts are temporarily unavailable, so you are still signed in everywhere. Try again in a few minutes.")
      if (!(e instanceof Refusal)) throw e
    }
    if (accounts.config) endSession(accounts, res)
    send(200, { ok: true })
    return true
  }
  if (does === "DELETE /api/account") {
    const me = mustBeSignedIn(ask), { minis } = (await readJson(4096)) ?? {}
    const ids = accounts.deleteAccount(me, minis, (q) => ask.billing.contracts.leave(q, me.id))
    ask.billing.kick()
    endSession(accounts, res)
    // Decided already: should this be interrupted, the timer goes on with it.
    for (const mini of ids) await rooms.finishRemoval(mini)
    send(200, { ok: true })
    return true
  }
  if (does === "GET /api/gallery") {
    const me = mustBeSignedIn(ask)
    pay(who, 5)
    const minis = await Promise.all(accounts.minis(me).map(async (m): Promise<Kept> => {
      const s = await rooms.look(m.id), seen = s && !("gone" in s) ? s : { changed: 0, marked: true }
      // A link that cannot be read must not cost the others. Under its first one it can still be deleted.
      const { edit } = await rooms.linksOf(m.id).catch(() => ({ edit: m.id }))
      return { id: edit, doc: (await rooms.peek(m.id)) ?? undefined, changed: Math.max(m.changed_at, Math.floor(seen.changed)), life: accounts.life(m.id, seen, true) }
    }))
    send(200, { minis })
    return true
  }
  const own = /^\/api\/gallery\/([\w-]{1,100})$/.exec(path)?.[1]
  if (own && (req.method === "DELETE" || req.method === "PATCH")) {
    const me = mustBeSignedIn(ask)
    // Even if its links are damaged, somebody must be able to delete their mini.
    const mine = await toChange(rooms, who, own).catch((e) => { if (e instanceof Refusal && e.status === 500) return own; throw e })
    if (!mine) throw notYours()
    if (req.method === "DELETE") {
      if (!accounts.discard(me, mine)) throw notYours()
      await rooms.finishRemoval(mine)
      send(200, { ok: true })
      return true
    }
    const { name, by } = (await readJson(4096)) ?? {}
    pay(who, 2)
    const room = accounts.owns(me, mine) ? await rooms.get(mine, who) : null
    if (!room) throw notYours()
    // Like in the drawing itself: everyone there sees it, and it can be undone.
    room.edit(room.named(humanPerson(whoIs(renamer(me), room.id), by?.name)), [{ t: "name", name }], "Renamed the mini")
    send(200, { name: room.doc.name })
    return true
  }
  return handleShop(ask, mustBeSignedIn)
}

/** A new mini, in the account of whoever is signed in if there is room. */
export async function start(ask: Ask, doc: Doc) {
  const me = signedIn(ask)
  if (!creations.take(ask.who)) throw tooManyMinis(ask.who)
  const { room, keep, starter, why } = await ask.rooms.createFor(doc, me ?? undefined)
  const unsure = !me && ask.accounts.status === "down" && !!sessionOf(ask.accounts, ask.req)
  ask.send(201, { id: room.links.edit, keep, starter, why: why ?? (unsure ? NOT_NOW : undefined) })
}
