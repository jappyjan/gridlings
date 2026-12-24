// What a link opens. A mini is stored under one name for good: the code of its first edit link.
// Its links are separate from that, so the owner can replace them, and only this file knows both.
//
// <name>.links says which links a mini has, and is the only thing that counts. <link>.link leads
// from a link to the name; it is written first, so a crash in between leaves the old link working.
// <name>.link says that the first link was replaced, so it never counts again should <name>.links get lost.
import { randomInt } from "node:crypto"
import { complain, Refusal } from "./limits.ts"
import type { Storage } from "./storage.ts"

/** edit: may change everything. view: may only look. */
export type Role = "edit" | "view"
/** No `view`: it could not be stored so far. `starter`: hash of the secret given to whoever started the mini, if nobody owned it then. */
export type Links = { edit: string; view?: string; starter?: string }
/** `id` is the name the mini is stored under. It may be an edit link, so it is never sent to anybody. */
export type Access = { id: string; role: Role }

const WORDS_A = "brave tiny mossy iron sleepy golden grumpy lucky ember frosty hidden noble rusty swift wobbly cosmic".split(" ")
const WORDS_B = "owl knight goblin potion wizard slime turnip dragon beacon badger anvil mushroom raven golem lantern axe".split(" ")
const CODE = "abcdefghjkmnpqrstuvwxyz23456789"
const pick = <T>(a: ArrayLike<T>) => a[randomInt(a.length)]!
const code = () => Array.from({ length: 16 }, () => pick(CODE)).join("") // 79 bits

export const newEditLink = () => `${pick(WORDS_A)}-${pick(WORDS_B)}-${code()}`
/** Made on its own, so nobody can work out the edit link from it. */
export const newViewLink = () => `view-${pick(WORDS_B)}-${code()}`
/** Those with 6 characters are from before and work for as long as their mini. */
export const isId = (s: string) => /^(?!view-)[a-z]{3,10}-[a-z]{3,10}-(?:[a-z2-9]{6}|[a-z2-9]{16})$/.test(s)
export const isView = (s: string) => /^view-[a-z]{3,10}-[a-z2-9]{16}$/.test(s)

/** The code in what somebody gave us: a link, or the code alone. Never a part of something longer. */
export function codeIn(text: string): string | null {
  const all = text.trim(), found = /\/[mv]\/([\w-]+)/.exec(all)?.[1] ?? all
  return isId(found) || isView(found) ? found : null
}

export const VIEW_ONLY = "This link is view-only. Ask for the edit link to draw."
export const viewOnly = () => new Refusal(403, VIEW_ONLY)
export const REPLACED = "The owner replaced this link."
export const replaced = () => new Refusal(410, REPLACED)

const absent = (e: unknown) => { if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return null; throw e }

export class LinkBook {
  #storage: Storage
  constructor(storage: Storage) { this.#storage = storage }

  /** The links of a mini. One from before has only the link it was made with. */
  async of(id: string): Promise<Links> {
    const text = await this.#storage.read(id + ".links").catch(absent)
    if (text === null && !(await this.#storage.info(id + ".link"))) return { edit: id }
    if (text !== null) try {
      const { edit, view, starter } = JSON.parse(text)
      if (isId(edit) && (view === undefined || isView(view))) return { edit, view, ...(typeof starter === "string" && { starter }) }
    } catch { /* the same as nonsense */ }
    // Guessing could bring a replaced link back.
    complain(id + ".links", `${id}.links is damaged or missing. The mini cannot be opened until it is restored from a backup.`)
    throw new Refusal(500, "The links of this mini are damaged, so it cannot be opened. Ask the owner of this site for a backup.")
  }

  /** What a link opens, whether or not the mini still exists. Null if it opens nothing. */
  async find(link: string): Promise<Access | null> {
    const role = isView(link) ? "view" : isId(link) ? "edit" : null
    if (!role) return null
    // Without a way to another mini, it is the first link of its own one. Whether that still counts, `.links` says.
    const to = await this.#storage.read(link + ".link").catch(absent), id = to && isId(to) ? to : role === "edit" ? link : null
    return id && (await this.of(id))[role] === link ? { id, role } : null
  }

  /** The links of a mini, with everything that is still missing. If that cannot be stored now, it is tried again next time. */
  async complete(id: string, starter?: string): Promise<Links> {
    const links = { ...(await this.of(id)), ...(starter && { starter }) }
    try {
      if (!links.view) return await this.set(id, { ...links, view: newViewLink() })
      await this.heal(id, links)
    } catch (e) { complain("links", "Could not store the links of a mini, will try again:", e) }
    return links
  }
  /** A backup made at the wrong moment may lack the way from a link to its mini. */
  async heal(id: string, links: Links) {
    await this.#lead(id, links)
    await this.#retire(id, links)
  }
  async #lead(id: string, links: Links) {
    for (const l of [links.edit, links.view]) if (l && l !== id && !(await this.#storage.info(l + ".link"))) await this.#storage.write(l + ".link", () => id)
  }
  /** Only once `.links` is there: from then on the mini does not open without it. */
  async #retire(id: string, links: Links) {
    if (links.edit !== id && !(await this.#storage.info(id + ".link"))) await this.#storage.write(id + ".link", () => "replaced")
  }

  /** From the moment the second file is there, the new links count and the old ones do not. */
  async set(id: string, links: Links): Promise<Links> {
    const before = await this.of(id), only = (a: Links, b: Links) => [a.edit, a.view].filter((l) => l && l !== id && l !== b.edit && l !== b.view).map((l) => l + ".link")
    try {
      await this.#lead(id, links)
      await this.#storage.write(id + ".links", () => JSON.stringify(links))
    } catch (e) {
      await this.#storage.remove(...only(links, before)).catch(() => {}) // it leads to a mini that does not know it
      throw e
    }
    try {
      await this.#storage.remove(...only(before, links))
      await this.#retire(id, links)
    } catch (e) { complain("old link", "Could not clean up after an old link. It opens nothing any more:", e) }
    return links
  }
}
