// The start page. The server has written it already, see server/pages.ts. This makes its buttons work and adds
// what only this browser knows: recent minis, the account, and whether there is a connection.
import { fromFile, LARGEST_FILE, type Doc } from "../shared/doc.ts"
import type { Site } from "../shared/protocol.ts"
import { format, spoken, t, type Said } from "../shared/say.ts"
import { STARTERS } from "../shared/starters.ts"
import { checkRecent, copies, type Fate } from "./copies.ts"
import { el, pathOf, recent } from "./dom.ts"
import { offerInstall } from "./install.ts"
import { offlineBar, watchNet } from "./net.ts"
import { ask, cameBack, goTo, intent, plansHint, sayNow, sells, signInLink, site, startPage, when, wordsOf, type Started } from "./site.ts"
import { together } from "./together.ts"

/** A picture with the drawing in it, or the drawing alone, as files were until December 2026. */
async function readFile(file: File): Promise<string> {
  const unread = () => { throw new Error(t("file.unread")) }, picture = file.type.startsWith("image/")
  // Only few people open a file, so nobody else waits for this.
  const { fromPicture, isPng, LARGEST_PICTURE } = await import("../shared/picture.ts").catch(unread)
  if (file.size > (picture ? LARGEST_PICTURE : LARGEST_FILE)) throw new Error(t("file.large"))
  const bytes = new Uint8Array(await file.arrayBuffer().catch(unread))
  const text = isPng(bytes) ? fromPicture(bytes) : picture ? null : new TextDecoder().decode(bytes)
  if (text === null) throw new Error(t("file.noMini"))
  let content: unknown
  try { content = JSON.parse(text) } catch { /* fromFile says it */ }
  fromFile(content)
  return JSON.stringify(content)
}

/** What becomes of a mini, in a few words */
function fateText(s: Fate | undefined): string {
  if (s === undefined) return ""
  // It may still exist: whoever owns it can have replaced this link.
  if (s === null) return t("fate.link")
  if ("gone" in s) return t("fate.removed")
  if (s.life?.state === "kept") return t("fate.kept")
  if (s.life?.state === "locked") return t("fate.locked", { when: when(s.life.until) })
  if (!s.life?.until) return ""
  return s.life.until > Date.now() ? t("fate.until", { when: when(s.life.until) }) : t("fate.soon")
}

/** The drawing itself, without 3D: at once, and for good where there is no WebGL. */
function flat(c: CanvasRenderingContext2D, d: Doc, x0: number, y0: number, cell: number) {
  const hex = Object.fromEntries(d.palette.map((s) => [s.key, s.hex]))
  for (let i = 0; i < d.cells.length; i++) {
    const colour = hex[d.cells[i]!], x = i % d.w, y = Math.floor(i / d.w)
    if (!colour) continue
    // From edge to edge of whole pixels of the screen, or hairlines show between the colours.
    const l = Math.round(x0 + x * cell), top = Math.round(y0 + y * cell)
    c.fillStyle = colour
    c.fillRect(l, top, Math.round(x0 + (x + 1) * cell) - l, Math.round(y0 + (y + 1) * cell) - top)
  }
}

/** Where the film shows the drawing first, as parts of the room it has. Measured: see film() in film.ts. */
const FLAT = { cell: 0.0317, down: -0.029 }
/** Phones, where the text stands below the mini. The same as in style.css */
const TALL = "(max-width: 860px) and (orientation: portrait)"
/** Where the mini stands in the scene */
export type Room = { x: number; y: number; w: number; h: number; /** fill it to the edge */ close?: boolean }
/** Below the text on a phone, and between it and the mini */
const GAP = 20
const within = (v: number) => Math.min(1, Math.max(0, v))
const ease = (p: number) => p * p * p * (p * (p * 6 - 15) + 10)
/** Text that scrolls past a mini, which is made meanwhile. On a phone each text stops below the mini, and then leaves over the floor and behind it. */
function film(app: HTMLElement, d: Doc) {
  const still = matchMedia("(prefers-reduced-motion: reduce)"), tall = matchMedia(TALL)
  const steps = [...app.querySelectorAll<HTMLElement>(".step")], top = app.querySelector<HTMLElement>(".top")!, scene = app.querySelector<HTMLElement>(".scene3d")!
  const [drawing, solid] = scene.querySelectorAll("canvas") as unknown as [HTMLCanvasElement, HTMLCanvasElement], words = steps.map((s) => s.firstElementChild as HTMLElement)
  const at = () => {
    const all = scene.clientHeight, boxes = steps.map((s) => s.getBoundingClientRect())
    if (tall.matches) {
      // From when a step fills the screen until the text of the next one has arrived
      const parts = boxes.slice(0, -1).map((b, i) => within(-b.top / (b.height - all + words[i + 1]!.offsetHeight + GAP)))
      return parts.reduce((t, p) => t + (still.matches ? Math.round(p) : ease(p)), 0)
    }
    const y = boxes.map((b) => b.top + b.height / 2 - innerHeight / 2), next = y.findIndex((v) => v > 0)
    if (next < 1) return next ? steps.length - 1 : 0
    const part = -y[next - 1]! / (y[next]! - y[next - 1]!) // rests at every step
    return next - 1 + (still.matches ? Math.round(part) : ease(within((part - 0.1) / 0.8)))
  }
  /** Beside the text, or all that the text leaves free above it */
  const room = (t: number): Room => {
    const { clientWidth: w, clientHeight: h } = scene
    if (!tall.matches) return { x: w * 0.46, y: 0, w: w * 0.54, h }
    const i = Math.min(steps.length - 2, Math.floor(t)), f = ease(t - i)
    const [a, b] = [i, i + 1].map((n) => { const y = n ? GAP : top.offsetHeight; return { y, h: Math.max(70, h - y - words[n]!.offsetHeight - 2 * GAP) } }) as [Room, Room]
    const y = a.y + (b.y - a.y) * f, high = a.h + (b.h - a.h) * f
    // Between two texts there is more room.
    return { x: 0, y, w, h: high + (h - y - high) * 0.4 * Math.sin(Math.PI * f) ** 2, close: true }
  }
  const walk = () => {
    const all = scene.clientHeight
    // Until it has a style the first step is as high as it was without a script, see style.css. WebKit only notices a new attribute.
    if (tall.matches && !words[0]!.hasAttribute("style")) words[0]!.setAttribute("style", "opacity: 1")
    // On a small phone, a long text and a message above it may leave no room for the mini.
    scene.classList.toggle("full", tall.matches && all - top.offsetHeight - words[0]!.offsetHeight < 2 * GAP + 40 && at() < 0.5)
    for (const [i, w] of words.entries()) {
      if (!tall.matches) { w.removeAttribute("style"); continue }
      const b = steps[i]!.getBoundingClientRect(), high = w.offsetHeight + GAP
      const come = i ? within((all - b.top) / high) : 1, go = i < steps.length - 1 ? within((1.3 * all - b.bottom) / (0.4 * all)) : 0
      w.style.top = `${all - high}px`
      w.style.pointerEvents = go > 0.3 ? "none" : ""
      w.style.opacity = String(Math.min(1, come * 2, (1 - go) * 1.8))
      w.style.transform = still.matches || (come === 1 && !go) ? ""
        : `perspective(700px) translate3d(0, ${-0.3 * all * go}px, ${-1300 * go ** 1.4}px) rotateX(${go ? 78 * Math.sqrt(go) : 65 * (1 - come)}deg)`
    }
  }
  const draw = () => {
    const { clientWidth: w, clientHeight: h } = scene, r = Math.min(devicePixelRatio, 2), c = drawing.getContext("2d")!, at = room(0), size = Math.min(at.w, at.h)
    drawing.width = w * r
    drawing.height = h * r
    c.scale(r, r)
    // As large and in the same place as the film starts
    const cell = size * FLAT.cell
    flat(c, d, at.x + (at.w - d.w * cell) / 2, at.y + at.h / 2 - d.h * cell / 2 + size * FLAT.down, cell)
  }
  const sizes = new ResizeObserver(() => { walk(); draw() })
  for (const e of [scene, top, ...words]) sizes.observe(e)
  addEventListener("scroll", walk, { passive: true })
  // Three.js is by far the largest part of this page, and nobody needs it before they scroll.
  let asked = false
  const more = () => {
    if (asked || !scrollY) return
    asked = true
    removeEventListener("scroll", more)
    void import("./film.ts").then((film) => {
      film.play(d, solid, at, room, () => still.matches)
      scene.classList.add("on")
    }).catch(() => {}) // no WebGL or no connection: the drawing stays
  }
  addEventListener("scroll", more, { passive: true })
  more()
}

export function openHome(app: HTMLElement) {
  // Whoever took too long at GitHub comes back here instead of to the mini they want to keep.
  const how = new URLSearchParams(location.search).get("signin"), wanted = intent.take()
  if (wanted && how && how !== "ok") return location.replace(`/m/${wanted}?signin=${how}`)
  const find = <T extends HTMLElement>(what: string) => app.querySelector<T>(what)!
  const status = find(".status"), account = find(".account"), keeping = find(".keeping")
  if (location.search === "?missing") sayNow(status, t("home.missing"))
  sayNow(status, cameBack())
  find(".notice button").addEventListener("click", () => (status.textContent = ""))

  // ---- starting ----
  let offline = false
  const start = async (button: HTMLButtonElement, path: string, body: () => Promise<unknown>) => {
    if (button.ariaDisabled) return
    if (offline) return void (status.textContent = t("home.needsNet"))
    button.ariaDisabled = "true"
    status.textContent = ""
    try { return goTo(await ask<Started>("POST", path, await body())) } catch (e) {
      // The server says what is wrong and what to do.
      status.textContent = wordsOf(e)
    }
    button.ariaDisabled = null
  }
  for (const b of app.querySelectorAll<HTMLButtonElement>("[data-start]")) b.addEventListener("click", () => start(b, "/api/minis", async () => ({ start: b.dataset.start, lang: spoken() })))
  // Back from the drawing, some browsers show this page as it was left.
  addEventListener("pageshow", (e) => { if (e.persisted) for (const b of app.querySelectorAll<HTMLButtonElement>("button")) b.ariaDisabled = null })
  const open = find<HTMLButtonElement>("#open-file"), chooser = el("input", { type: "file", accept: ".png,.json,image/png,application/json", hidden: true, onchange: () => {
    const file = chooser.files?.[0]
    chooser.value = "" // so the same file can be chosen again
    if (file) void start(open, "/api/minis/from-file", () => readFile(file))
  } })
  open.after(chooser)
  open.addEventListener("click", () => (offline ? (status.textContent = t("home.needsNet")) : chooser.click()))
  account.addEventListener("click", (e) => { if (offline) { e.preventDefault(); status.textContent = t("home.needsNet") } })
  film(app, STARTERS.axolotl!)
  together(find(".together"))
  offerInstall(find(".install"), status)

  // ---- recent minis ----
  const past = recent.list().map((r) => ({ ...r, fate: el("span", { className: "fate" }) }))
  if (past.length) {
    const box = find("#past")
    box.append(el("h2", { id: "past-title" }, t("home.recent")), el("ul", {}, ...past.map((r) => el("li", {}, el("a", { href: pathOf(r.id) }, r.name), " ",
      pathOf(r.id).startsWith("/v/") && el("span", { className: "badge" }, t("home.viewOnly")), " ", el("span", {}, format(spoken(), "short", r.at)), " ", r.fate))))
    box.hidden = false
    find(".ways-in").prepend(el("a", { href: "#past" }, t("home.toRecent")))
  }
  const showFates = (text: (r: (typeof past)[number]) => string, gone: (r: (typeof past)[number]) => boolean = () => false) => {
    for (const r of past) { r.fate.textContent = text(r); r.fate.closest("li")!.classList.toggle("gone", gone(r)) }
  }

  // ---- what the server knows ----
  const showSite = (s: Site) => {
    if (s.accounts === "off") return
    if (s.accounts === "down") return void (keeping.textContent = t("home.down"))
    if (s.account) account.replaceChildren(el("a", { href: "/gallery" }, t("link.gallery")), el("a", { href: "/account" }, t("link.account")))
    else account.replaceChildren(el("a", { href: signInLink(startPage()) }, t("sign.in")))
    const n = s.terms.anonymousHours, full = !!s.account && !s.account.unlimited && s.account.minis >= s.terms.minis
    keeping.textContent = s.account && full ? t("home.full", { minis: s.account.minis, most: s.terms.minis, n })
      : s.account ? t("home.intoGallery") : t("home.noAccount", { n })
    if (full && sells(s)) keeping.append(" ", ...plansHint())
    // Whoever has no limits need not read what more would cost.
    if (s.account?.unlimited) find(".storage")?.remove()
  }
  const askServer = async () => {
    void site().then((s) => s && showSite(s))
    const found = await checkRecent()
    if (found && !offline) showFates((r) => fateText(found[r.id]), (r) => found[r.id] === null || "gone" in (found[r.id] ?? {}))
  }
  void askServer()
  const bar = offlineBar(find(".top"))
  watchNet((now) => {
    offline = now
    if (!now) { bar(); status.textContent = ""; return void askServer() }
    bar(...((past.some((r) => copies.of(r.id)) ? ["home.offline"] : ["home.offlineNone"]) as Said))
    showFates((r) => t(copies.of(r.id) ? "fate.copy" : "fate.noCopy"))
  })
}
