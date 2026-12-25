// What all pages share: asking the server, signing in and keeping minis.
import { BadEdit, type Doc } from "../shared/doc.ts"
import { addressOf } from "../shared/places.ts"
import type { Life, Site } from "../shared/protocol.ts"
import { format, heard, spoken, t, tell, type Said } from "../shared/say.ts"
import { el, read, write } from "./dom.ts"
import { languageChoice } from "./language.ts"

export class Refused extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}
/** The answer, or an error whose text can be shown as it is. */
export async function ask<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, { method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }).catch(() => null)
  if (!r) throw new Refused(0, t("no.unreached"))
  const answer = await r.json().catch(() => null)
  if (r.ok && answer) return answer
  throw new Refused(r.status, (!r.ok && serverSays(answer)) || t("no.trouble"))
}
/** What is wrong, in the language of this page. "" if the server did not say. */
export const serverSays = (answer: any): string => tell(heard(answer?.say) ?? (typeof answer?.error === "string" ? answer.error : ""))
/** The same for anything that was thrown */
export const wordsOf = (e: unknown) => (e instanceof BadEdit ? tell(e.why) : (e as Error).message)
let latest: Promise<Site | null> | undefined
/** Null if the server cannot say. */
export const site = () => (latest = ask<Site>("GET", "/api/site").catch(() => null))

// ---- secrets with which a mini can be kept, and where somebody was going when they left to sign in ----

type Secret = { id: string; secret: string }
const box = (key: string) => {
  const list = () => read<Secret[]>(key, [])
  return {
    /** Usually one. A link with a wrong one must not cost the right one, and nobody here can tell which is which. */
    of: (id: string) => list().filter((s) => s.id === id).map((s) => s.secret),
    add: (id: string, secret: string) => write(key, [{ id, secret }, ...list().filter((s) => s.id !== id || s.secret !== secret)].slice(0, 200)),
    drop: (id: string) => write(key, list().filter((s) => s.id !== id)),
  }
}
export const secrets = box("gridlings.keep")
/** These only show that this browser started a mini, also to the page behind its view-only link. */
export const started = box("gridlings.started")
export const proofs = (id: string) => [...new Set([...secrets.of(id), ...started.of(id)])].slice(0, 10)
/** From a keep link into this browser, and out of the address bar before anyone copies it. */
export function takeSecret(id: string) {
  const secret = /^#keep=([\w-]{20,100})$/.exec(location.hash)?.[1]
  if (!location.hash.startsWith("#keep=")) return
  if (secret) secrets.add(id, secret)
  history.replaceState(null, "", location.pathname + location.search)
}

const session = {
  take(key: string) { try { const v = sessionStorage.getItem(key); sessionStorage.removeItem(key); return v } catch { return null } },
  put(key: string, v: string) { try { sessionStorage.setItem(key, v) } catch { /* private mode: the person has to click once more */ } },
}
/** Something the next page should say */
export const note = { leave: (text: string) => session.put("gridlings.note", text), take: () => session.take("gridlings.note") }
/** The mini to be kept as soon as somebody is signed in */
export const intent = { leave: (id: string) => session.put("gridlings.intent", id), take: () => session.take("gridlings.intent") }

export const signInLink = (back: string) => `/auth/github?back=${encodeURIComponent(back)}`
/** How signing in went, if somebody comes back from it right now. "" for "ok". Null if not. */
export function cameBack(): string | null {
  const q = new URLSearchParams(location.search), how = q.get("signin")
  if (!how) return null
  q.delete("signin")
  history.replaceState(null, "", location.pathname + (q.size ? `?${q}` : "") + location.hash)
  return how === "ok" ? "" : t(how === "cancelled" ? "signin.cancelled" : how === "busy" ? "signin.busy" : how === "unavailable" ? "keep.down" : "signin.failed")
}

// ---- new minis ----

export type Started = { id: string; keep?: string; starter?: string; why?: string; say?: Said }
export function goTo({ id, keep, starter, why, say }: Started) {
  if (starter) started.add(id, starter)
  if (keep) secrets.add(id, keep)
  if (why) note.leave(tell(heard(say) ?? why))
  location.href = `/m/${id}`
}

// ---- words ----

const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
/** Days from one to the other */
const apart = (from: number, to: number) => Math.round((day(new Date(to)) - day(new Date(from))) / 86_400_000)
export const onDate = (at: number) => format(spoken(), "date", at)
const clock = (at: number) => ({ time: format(spoken(), "time", at) }), both = (at: number) => ({ date: onDate(at), ...clock(at) })
/** today at 14:05, tomorrow at 14:05, on 3 March 2027 */
export function when(at: number): string {
  const days = apart(Date.now(), at)
  return days === 0 ? t("when.today", clock(at)) : days === 1 ? t("when.tomorrow", clock(at)) : t("when.date", { date: onDate(at) })
}
/** The same for the past: today at 14:05, yesterday at 14:05, on 3 March 2027 at 14:05 */
export function since(at: number): string {
  const days = apart(at, Date.now())
  return days === 0 ? t("since.today", clock(at)) : days === 1 ? t("since.yesterday", clock(at)) : t("since.date", both(at))
}
/** The same without "on", as it follows "the version from" */
export const from = (at: number) => (apart(at, Date.now()) > 1 ? t("time.date", both(at)) : since(at))
/** The same standing alone, with a capital letter */
export function moment(at: number): string {
  const days = apart(at, Date.now())
  return days === 0 ? t("time.today", clock(at)) : days === 1 ? t("time.yesterday", clock(at)) : t("time.date", both(at))
}
/** The names the program gives, in the language of whoever reads them. The number tells several of them apart. */
export function shownName(name: string): string {
  const [, given, number = ""] = /^(Author|Guest|Agent|Browser agent)( \(\d+\))?$/.exec(name) ?? []
  return !given ? name : t(given === "Author" ? "name.author" : given === "Guest" ? "name.guest" : given === "Agent" ? "name.agent" : "name.browserAgent") + number
}
export const DAY = 86_400_000
/** "90 days", to stand in another text */
export const days = (n: number) => ({ say: ["days", { n }] as const })
/** For a mini in one's own gallery */
export function ownWords(life: Life | null, lockedDays: number): { text: string; urgent: boolean } {
  if (life?.state === "locked") return { text: t("own.locked", { when: when(life.until) }), urgent: true }
  if (life?.state !== "kept" || !life.until) return { text: "", urgent: false }
  const urgent = life.until - Date.now() <= 30 * DAY
  return { text: t(urgent ? "own.freeUrgent" : "own.free", { date: onDate(life.until), days: days(lockedDays) }), urgent }
}

// ---- parts of pages ----

/** Screen readers only read what changes in a status that is already there. */
export const sayNow = (status: HTMLElement, text: string | null) => { if (text) setTimeout(() => (status.textContent = text), 100) }

export const legalLinks = () => [el("a", { href: "/privacy" }, t("link.privacy")), el("a", { href: "/imprint" }, t("link.imprint")), shopLinks()]
/** Nothing, unless plans are or were sold here. People must be able to cancel from every page then, without signing in.
 * The pages that the server writes have them already, see shopLinks() in server/pages.ts. */
function shopLinks() {
  const place = el("span", { hidden: true })
  // Most pages ask about the site right after they are built. Then one question is enough.
  setTimeout(async () => {
    const s = await (latest ?? site())
    if (s?.shop) place.replaceWith(...(sells(s) ? [el("a", { href: "/pricing" }, t("link.pricing"))] : []), el("a", { href: "/terms" }, t("link.terms")),
      el("a", { href: "/cancel" }, t("link.cancel")), el("a", { href: "/withdraw" }, t("link.withdraw")))
  })
  return place
}
export const sells = (s: Site | null) => !!s?.shop && Object.keys(s.shop.prices).length > 0
/** Said only to people who have reached a limit of their own account. */
export const plansHint = () => [t("plans.noLimit") + " ", el("a", { href: "/pricing" }, t("plans.see"))]
/** The start page in the language of this page */
export const startPage = () => addressOf({ lang: spoken() })
export const startLink = () => el("a", { href: startPage() }, t("link.start"))
/** Below every page: `first` stands before the links that are always there. */
export const foot = (...first: Node[]) => el("footer", { className: "links" }, ...first, ...legalLinks(), languageChoice())
export const wordmark = () => el("a", { href: startPage(), className: "wordmark" }, "Gridlings")
export const signInButton = (back: string) => el("a", { className: "primary", href: signInLink(back) }, t("sign.in"))
/** The frame of every page that is not the start page or a drawing */
export function page(app: HTMLElement, title: string, ...kids: (Node | string | null | false | undefined)[]) {
  document.body.className = "home page"
  document.title = `${title} · Gridlings`
  // Whoever has just changed the language is at that choice, also after what stood here while the page was loading.
  const choosing = !!app.querySelector(".language select:focus")
  app.replaceChildren(
    el("header", { className: "page-head" }, wordmark(), el("h1", { tabIndex: -1 }, title)),
    ...kids.filter((k): k is Node | string => !!k), foot())
  if (choosing) app.querySelector<HTMLElement>(".language select")!.focus()
}
/** Asks before something that cannot be undone. The harmless answer has the focus. `no`: what it says where “Cancel” could mean something else. */
export function confirm(title: string, answer: string | { yes: string; no: string }, ...body: (Node | string)[]): Promise<boolean> {
  const { yes, no } = typeof answer === "string" ? { yes: answer, no: t("cancel") } : answer
  return new Promise((done) => {
    const dialog = el("dialog", { "aria-labelledby": "confirm-title" }, el("h1", { id: "confirm-title" }, title), ...body,
      el("form", { method: "dialog", className: "answers" }, el("button", { className: "secondary", value: "", autofocus: true }, no), el("button", { className: "danger", value: "yes" }, yes)))
    dialog.addEventListener("close", () => { dialog.remove(); done(dialog.returnValue === "yes") })
    document.body.append(dialog)
    dialog.showModal()
  })
}
