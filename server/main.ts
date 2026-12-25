import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { join } from "node:path"
import { BadEdit, fileName, type Doc } from "../shared/doc.ts"
import { addressOf, placeOf } from "../shared/places.ts"
import { isLang, LANGS, sayIn, type Lang } from "../shared/say.ts"
import { starterIn, STARTERS } from "../shared/starters.ts"
import { orcaPrinter } from "../shared/threemf.ts"
import { Accounts } from "./accounts.ts"
import { Addresses } from "./address.ts"
import { handleApi, start } from "./api.ts"
import { Billing, NOTIFY } from "./billing.ts"
import { COMMON, policy, sendFile } from "./files.ts"
import { Heavy } from "./heavy.ts"
import { complain, creations, LIMITS, lookups, printLookups, Refusal, refuseAgent, requests, tooMany, tooManyMinis, work } from "./limits.ts"
import { isId, isView } from "./links.ts"
import { serveLive } from "./live.ts"
import { PrintLinks } from "./print-links.ts"
import { handleMcp, refuseMessages } from "./mcp.ts"
import { appManifest, manifestAt, Pages, robots, sitemap } from "./pages.ts"
import { removeInTime } from "./removal.ts"
import { Rooms } from "./rooms.ts"
import { shop, signIn, siteTerms } from "./settings.ts"
import { CALLBACK, finishSignIn, startSignIn } from "./signin.ts"
import { Storage } from "./storage.ts"
import { notified, sources } from "./sumup.ts"
import { langOf, refusal } from "./words.ts"

const PORT = Number(process.env.PORT ?? 4747)
const HOST = process.env.HOST ?? "127.0.0.1"
const storage = new Storage(process.env.DATA_DIR ?? join(import.meta.dirname, "../data"), LIMITS.storage)
const accounts = new Accounts(storage.dir, signIn(process.env), isId), rooms = new Rooms(storage, accounts)
const heavy = new Heavy(), billing = new Billing(accounts, shop(process.env, !!accounts.config), () => rooms.tellLives(), (who, paper) => heavy.paper(who, paper))
const addresses = new Addresses(process.env), pages = new Pages(), printLinks = new PrintLinks()

/** The same empty page, which looks at the address: they are for one person or need no search engine. */
const FRAMES = new Set(["/gallery", "/account", "/privacy", "/imprint"])
/** Only where something is or was sold */
const SHOP_FRAMES = new Set(["/pricing", "/checkout", "/terms", "/cancel", "/withdraw"])
/** The form of the payment provider is loaded on one page only, and nothing else of theirs anywhere. */
const CHECKOUT = { "content-security-policy": policy(billing.shop.sumup && sources(billing.shop.sumup)) }
/** Removes itself and everything it stored from every browser that still has a worker, see the README. */
const NO_WORKER = `self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",(e)=>e.waitUntil((async()=>{for(const n of await caches.keys())await caches.delete(n);await self.registration.unregister()})()))`

async function readJson(req: IncomingMessage, most: number): Promise<any> {
  if (Number(req.headers["content-length"]) > most) throw new Refusal(413, ["bad.large"])
  const parts: Buffer[] = []
  let size = 0
  for await (const c of req) {
    if ((size += c.length) > most) throw new Refusal(413, ["bad.large"])
    parts.push(c)
  }
  try { return JSON.parse(Buffer.concat(parts).toString() || "{}") } catch { throw new BadEdit("bad.json") }
}
const send = (res: ServerResponse, code: number, v: unknown) => {
  res.writeHead(code, { "content-type": "application/json", "x-content-type-options": "nosniff" }).end(JSON.stringify(v))
}

const selling = () => (billing.here ? { sells: billing.selling, prices: billing.shop.prices } : undefined)
/** For people who opened an address: a page in their language. Anything else gets the reason in English. */
async function sayOnPage(req: IncomingMessage, res: ServerResponse, status: number, title: (lang: Lang) => string, why: (lang: Lang) => string) {
  if (!/text\/html/.test(req.headers.accept ?? "")) return void res.writeHead(status, { ...COMMON, "content-type": "text/plain; charset=utf-8", "x-robots-tag": "noindex" }).end(why("en"))
  const lang = langOf(req, /^\/(\w\w)(\/|$)/.exec(req.url ?? "")?.[1])
  await pages.message(req, res, lang, addresses.origin(req), status, title(lang), why(lang), selling())
}

async function sendPrint(res: ServerResponse, who: string, doc: Doc, orca?: string) {
  const data = await heavy.file(who, doc, orca)
  if (!data) throw new Refusal(404, ["no.drawing"])
  res.writeHead(200, {
    "content-type": "model/3mf", "content-length": data.length, "cache-control": "no-store", "x-content-type-options": "nosniff",
    "content-disposition": `attachment; filename="${fileName(doc)}"`,
  }).end(data)
}

async function route(req: IncomingMessage, res: ServerResponse) {
  if (!addresses.allowed(req)) throw new Refusal(403, ["no.ownAddress"])
  let url: URL, path: string
  try { url = new URL(req.url ?? "/", "http://x"); path = decodeURIComponent(url.pathname) } catch { throw new Refusal(400, ["bad.address"]) }
  if (path === "/healthz") return send(res, 200, { ok: true })
  const who = addresses.visitor(req), done = requests.take(who)
  if (typeof done === "string") throw new Refusal(429, tooMany(who))
  res.once("close", done)
  if (res.destroyed) done()
  if (path === "/mcp") {
    // Every request stands alone, so there is nothing to listen to (GET) or to end (DELETE).
    if (req.method !== "POST") { res.setHeader("allow", "POST"); throw refuseAgent(405, "Send a POST request.") }
    if (!work.take(who)) throw new Refusal(429, tooMany(who))
    const body = await readJson(req, LIMITS.message), wrong = refuseMessages(who, body)
    if (wrong) throw refuseAgent(wrong.status, wrong.error)
    return handleMcp({ rooms, heavy, who, origin: addresses.origin(req) }, req, res, body)
  }
  if (path === "/auth/github") return startSignIn(accounts, who, url, req, res)
  if (path === CALLBACK) return finishSignIn(accounts, who, url, req, res)
  if (path === NOTIFY && req.method === "POST" && billing.here) {
    // From the provider's server, so there is no page to check. It says only where to look, and is always thanked.
    const checkout = work.take(who, 0.2) ? notified(await readJson(req, 4096).catch(() => null)) : null
    if (checkout) void billing.notified(checkout).catch((e) => complain("notified", "Could not look at a payment:", e))
    return void res.writeHead(204).end()
  }
  const ask = { rooms, accounts, billing, addresses, printLinks, req, res, who, url, path, readJson: (most: number) => readJson(req, most), send: (code: number, v: unknown) => send(res, code, v) }
  if (path === "/api/minis" && req.method === "POST") {
    if (addresses.foreign(req)) throw new Refusal(403, ["no.onPage"])
    await rooms.mayCreate()
    if (creations.left(who) < 1) throw tooManyMinis(who)
    const { start: from, lang } = (await readJson(req, 4096)) ?? {}
    return start(ask, starterIn(isLang(lang) ? lang : "en", typeof from === "string" && Object.hasOwn(STARTERS, from) ? from : "empty"))
  }
  const file = /^\/api\/minis\/([\w-]+)\/mini\.3mf$/.exec(path)
  if (file) {
    if (!work.take(who, 6)) throw new Refusal(429, tooMany(who))
    const found = await lookups.find(who, () => rooms.enter(file[1]!))
    if (!found) return send(res, 404, refusal(new BadEdit("no.mini")))
    return sendPrint(res, who, found.room.doc, orcaPrinter(url.searchParams.get("orca")))
  }
  // The name at the end is for the slicer. The mini may have a new one by now.
  const print = /^\/print\/([^/]+)\/[^/]+\.3mf$/.exec(path)
  if (print) {
    res.setHeader("cache-control", "no-store")
    const made = await printLookups.find(who, async () => printLinks.find(print[1]!))
    // Old links cost nothing, or a slicer that keeps trying one would use up the downloads too.
    if (made && !work.take(who, 6)) throw new Refusal(429, tooMany(who))
    const found = made && (await rooms.enter(made.link))
    if (!found) throw new Refusal(404, ["no.printLink"])
    return sendPrint(res, who, found.room.doc, made!.orca)
  }
  if (path.startsWith("/api/")) return (await handleApi(ask)) ? undefined : send(res, 404, refusal(new BadEdit("no.found")))
  const page = /^\/([mv])\/(.*)$/s.exec(path), link = page?.[2] ?? ""
  if (page) {
    if (page[1] === "m" && isView(link)) return void res.writeHead(302, { location: `/v/${link}` }).end()
    const role = page[1] === "v" ? "view" : "edit"
    let there = true, status = 200
    try {
      there = !!(await lookups.find(who, async () => {
        const found = await rooms.access(link)
        return found?.role === role ? rooms.exists(found.id) : null
      }))
    } catch (e) {
      // The page itself says what became of it.
      if (!(e instanceof Refusal && e.status === 410)) throw e
      status = 410
    }
    if (!there) return void res.writeHead(302, { location: `${addressOf({ lang: langOf(req) })}?missing`, vary: "cookie, accept-language, referer" }).end()
    if (await pages.frame(req, res, langOf(req), addresses.origin(req), status)) return
    return void res.writeHead(404, { ...COMMON, "content-type": "text/plain" }).end(sayIn("en", ["no.pages"]))
  }
  const place = placeOf(path)
  // "/index.html" is what the service worker opens for an address it has no page for.
  if (place || FRAMES.has(path) || (SHOP_FRAMES.has(path) && billing.here) || path === "/index.html") {
    const about = () => ({ origin: addresses.origin(req), accounts: accounts.status, terms: siteTerms(), shop: selling() })
    if (place ? await pages.public(req, res, place, about()) : await pages.frame(req, res, langOf(req), addresses.origin(req), 200, path === "/checkout" ? CHECKOUT : {})) return
    return void res.writeHead(404, { ...COMMON, "content-type": "text/plain" }).end(sayIn("en", ["no.pages"]))
  }
  // What is written here instead of by the build. Without a build there are no pages either.
  const text = (type: string, write: () => string) => pages.text(req, res, `${addresses.origin(req)} ${path}`, type, write)
  if (path === "/robots.txt" && (await text("text/plain", () => robots(addresses.origin(req))))) return
  if (path === "/sitemap.xml" && (await text("application/xml", () => sitemap(addresses.origin(req))))) return
  const app = LANGS.find((lang) => manifestAt(lang) === path)
  if (app && (await text("application/manifest+json", () => appManifest(app)))) return
  if (path === "/sw.js" && process.env.SERVICE_WORKER === "off" && (await text("text/javascript", () => NO_WORKER))) return
  // The address of a picture names its content, see pictureAt() in pages.ts.
  if (await sendFile(req, res, path, await pages.named(path, url.searchParams.get("v")))) return
  await sayOnPage(req, res, 404, (l) => sayIn(l, ["no.pageTitle"]), (l) => sayIn(l, path.includes(".") ? ["no.page"] : ["no.pageWhy"]))
}

// Whoever sends too slowly is cut off. The time for headers must be the shorter one, or Node swaps the two.
const http = createServer({ headersTimeout: 15_000, requestTimeout: 30_000, connectionsCheckingInterval: 5_000 }, (req, res) => {
  route(req, res).catch((e) => {
    const refused = e instanceof BadEdit
    // Someone who left in the middle of sending is no problem of ours.
    if (!refused && !req.destroyed) complain(String(e?.code ?? e?.message), "A request failed:", e)
    if (res.headersSent) return void res.destroy()
    const status = e instanceof Refusal ? e.status : refused ? 400 : 500, why: BadEdit = refused ? e : new BadEdit("no.trouble")
    if (e instanceof Refusal && (status === 429 || status === 503)) res.setHeader("retry-after", String(e.retryAfter))
    // A page shows the text itself, not JSON.
    const path = (req.url ?? "").split("?")[0]!
    if (!/^\/(api\/|mcp$|healthz$)/.test(path)) return void sayOnPage(req, res, status, (l) => sayIn(l, ["no.title"]), (l) => (typeof why.why === "string" ? why.why : sayIn(l, why.why))).catch(() => res.destroy())
    // Agents get their English text and nothing else.
    send(res, status, path === "/mcp" ? { error: why.message } : refusal(why))
  })
})
// Connections that do nothing. An agent may wait up to 50 seconds for its answer.
http.setTimeout(120_000)
http.maxConnections = LIMITS.connections + LIMITS.spareConnections
serveLive(http, rooms, accounts, addresses)
removeInTime(rooms, accounts, billing)

// "0.0.0.0" means everywhere, so include IPv6: Coolify sets it, then asks "localhost", which can be ::1.
http.listen(PORT, HOST === "0.0.0.0" ? undefined : HOST, () => console.log(`Gridlings: http://${HOST}:${PORT}`))
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => void rooms.close().finally(() => { billing.close(); accounts.close(); process.exit(0) }))
