// What all pages share: asking the server, signing in, keeping minis, and minis as files.
import type { Doc } from "../shared/doc.ts"
import { toPicture } from "../shared/picture.ts"
import type { Life, Site } from "../shared/protocol.ts"
import { fileName } from "../shared/threemf.ts"
import { el, read, write } from "./dom.ts"

export const TROUBLE = "The server has a problem. Try again in a few minutes."
export class Refused extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}
/** The answer, or an error whose text can be shown as it is. */
export async function ask<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, { method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }).catch(() => null)
  if (!r) throw new Refused(0, "The server could not be reached. Check your connection and try again.")
  const answer = await r.json().catch(() => null)
  if (r.ok && answer) return answer
  throw new Refused(r.status, !r.ok && typeof answer?.error === "string" ? answer.error : TROUBLE)
}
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
  return ({
    ok: "", cancelled: "Signing in was cancelled. Nothing has changed.", busy: "Too many attempts to sign in from your address. Wait a few minutes and try again.",
    unavailable: "Accounts are temporarily unavailable. Drawing still works. Try again in a few minutes.",
  } as Record<string, string>)[how] ?? "Signing in did not work. Please try again."
}

// ---- new minis and files ----

export type Started = { id: string; keep?: string; starter?: string; why?: string }
export function goTo({ id, keep, starter, why }: Started) {
  if (starter) started.add(id, starter)
  if (keep) secrets.add(id, keep)
  if (why) note.leave(why)
  location.href = `/m/${id}`
}
export function download(data: BlobPart, name: string, type: string) {
  const href = URL.createObjectURL(new Blob([data], { type }))
  el("a", { href, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(href), 60_000)
}
export const plainName = (d: Doc) => fileName(d).replace(/\.3mf$/, "")
/** The second part of the name tells it from other pictures. */
export const ENDING = ".gridlings.png"
export const saveAsFile = (d: Doc) => download(toPicture(d), plainName(d) + ENDING, "image/png")

// ---- words ----

const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
const DATE = new Intl.DateTimeFormat("en", { day: "numeric", month: "long", year: "numeric" }), TIME = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
export const onDate = (at: number) => DATE.format(at)
/** today at 14:05, tomorrow at 14:05, on 3 March 2027 */
export function when(at: number): string {
  const days = Math.round((day(new Date(at)) - day(new Date())) / 86_400_000)
  return days === 0 || days === 1 ? `${days ? "tomorrow" : "today"} at ${TIME.format(at)}` : `on ${onDate(at)}`
}
/** The same for the past: today at 14:05, yesterday at 14:05, on 3 March 2027 at 14:05 */
export function since(at: number): string {
  const days = Math.round((day(new Date()) - day(new Date(at))) / 86_400_000)
  return `${days === 0 ? "today" : days === 1 ? "yesterday" : `on ${onDate(at)}`} at ${TIME.format(at)}`
}
export const DAY = 86_400_000
/** For a mini in one's own gallery */
export function ownWords(life: Life | null, lockedDays: number): { text: string; urgent: boolean } {
  if (life?.state === "locked") return { text: `Read-only, because its free period has ended. Save it as a file: it is deleted ${when(life.until)}.`, urgent: true }
  if (life?.state !== "kept" || !life.until) return { text: "", urgent: false }
  const urgent = life.until - Date.now() <= 30 * DAY
  return { text: `Free until ${onDate(life.until)}, then read-only for ${lockedDays} days, then deleted.${urgent ? " Save it as a file if you want to have it for longer." : ""}`, urgent }
}

// ---- parts of pages ----

/** Screen readers only read what changes in a status that is already there. */
export const sayNow = (status: HTMLElement, text: string | null) => { if (text) setTimeout(() => (status.textContent = text), 100) }

export const legalLinks = () => [el("a", { href: "/privacy" }, "Privacy"), el("a", { href: "/imprint" }, "Imprint"), shopLinks()]
/** Nothing, unless plans are or were sold here. People must be able to cancel from every page then, without signing in. */
function shopLinks() {
  const place = el("span", { hidden: true })
  // Most pages ask about the site right after they are built. Then one question is enough.
  setTimeout(async () => {
    const s = await (latest ?? site())
    if (s?.shop) place.replaceWith(...(sells(s) ? [el("a", { href: "/pricing" }, "Pricing")] : []), el("a", { href: "/terms" }, "Terms"),
      el("a", { href: "/cancel" }, "Cancel contracts here"), el("a", { href: "/withdraw" }, "Withdraw from contract here"))
  })
  return place
}
export const sells = (s: Site | null) => !!s?.shop && Object.keys(s.shop.prices).length > 0
/** Said only to people who have reached a limit of their own account. */
export const plansHint = () => ["With a paid plan there is no limit. ", el("a", { href: "/pricing" }, "See the plans")]
export const foot = () => el("footer", { className: "links" }, ...legalLinks())
export const signInButton = (back: string) => el("a", { className: "primary", href: signInLink(back) }, "Sign in with GitHub")
/** The frame of every page that is not the start page or a drawing */
export function page(app: HTMLElement, title: string, ...kids: (Node | string | null | false | undefined)[]) {
  document.body.className = "home page"
  document.title = `${title} · Gridlings`
  app.replaceChildren(
    el("header", { className: "page-head" }, el("a", { href: "/", className: "wordmark" }, "Gridlings"), el("h1", { tabIndex: -1 }, title)),
    ...kids.filter((k): k is Node | string => !!k), foot())
}
/** Asks before something that cannot be undone. The harmless answer has the focus. `no`: what it says where “Cancel” could mean something else. */
export function confirm(title: string, answer: string | { yes: string; no: string }, ...body: (Node | string)[]): Promise<boolean> {
  const { yes, no } = typeof answer === "string" ? { yes: answer, no: "Cancel" } : answer
  return new Promise((done) => {
    const dialog = el("dialog", { "aria-labelledby": "confirm-title" }, el("h1", { id: "confirm-title" }, title), ...body,
      el("form", { method: "dialog", className: "answers" }, el("button", { className: "secondary", value: "", autofocus: true }, no), el("button", { className: "danger", value: "yes" }, yes)))
    dialog.addEventListener("close", () => { dialog.remove(); done(dialog.returnValue === "yes") })
    document.body.append(dialog)
    dialog.showModal()
  })
}
