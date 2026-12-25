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
import { ask, cameBack, goTo, intent, sayNow, signInLink, site, startPage, when, wordsOf, type Started } from "./site.ts"
import { together } from "./together.ts"

async function readFile(file: File): Promise<string> {
  if (file.size > LARGEST_FILE) throw new Error(t("file.large"))
  const text = await file.text().catch(() => { throw new Error(t("file.unread")) })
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
/** Text that scrolls past a mini, which is made meanwhile */
function film(app: HTMLElement, d: Doc) {
  const still = matchMedia("(prefers-reduced-motion: reduce)"), wide = matchMedia("(min-width: 861px)"), steps = [...app.querySelectorAll<HTMLElement>(".step")]
  const scene = app.querySelector<HTMLElement>(".scene3d")!, [drawing, solid] = scene.querySelectorAll("canvas") as unknown as [HTMLCanvasElement, HTMLCanvasElement]
  const left = () => (wide.matches ? scene.clientWidth * 0.46 : 0)
  const at = () => {
    const middle = innerHeight * (wide.matches ? 0.5 : 0.72), y = steps.map((s) => { const b = s.getBoundingClientRect(); return b.top + b.height / 2 - middle })
    const next = y.findIndex((v) => v > 0)
    if (next < 1) return next ? steps.length - 1 : 0
    const part = -y[next - 1]! / (y[next]! - y[next - 1]!), p = Math.min(1, Math.max(0, (part - 0.1) / 0.8)) // rests at every step
    return next - 1 + (still.matches ? Math.round(part) : p * p * p * (p * (p * 6 - 15) + 10))
  }
  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = scene, r = Math.min(devicePixelRatio, 2), c = drawing.getContext("2d")!, room = Math.min(w - left(), h)
    drawing.width = w * r
    drawing.height = h * r
    c.scale(r, r)
    // As large and in the same place as the film starts
    const cell = room * FLAT.cell
    flat(c, d, left() + (w - left() - d.w * cell) / 2, h / 2 - d.h * cell / 2 + room * FLAT.down, cell)
  }).observe(scene)
  // Three.js is by far the largest part of this page, and nobody needs it before they scroll.
  let asked = false
  const more = () => {
    if (asked || !scrollY) return
    asked = true
    removeEventListener("scroll", more)
    void import("./film.ts").then((film) => {
      film.play(d, solid, at, left, () => still.matches)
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
  const open = find<HTMLButtonElement>("#open-file"), chooser = el("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: () => {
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
    const n = s.terms.anonymousHours
    keeping.textContent = s.account && !s.account.unlimited && s.account.minis >= s.terms.minis ? t("home.full", { minis: s.account.minis, most: s.terms.minis, n })
      : s.account ? t("home.intoGallery") : t("home.noAccount", { n })
  }
  const askServer = async () => {
    void site().then((s) => s && showSite(s))
    const found = await checkRecent()
    if (found && !offline) showFates((r) => fateText(found[r.id]), (r) => found[r.id] === null || "gone" in (found[r.id] ?? {}))
  }
  void askServer()
  const bar = offlineBar(app)
  watchNet((now) => {
    offline = now
    if (!now) { bar(); status.textContent = ""; return void askServer() }
    bar(...((past.length ? ["home.offline"] : ["home.offlineNone"]) as Said))
    showFates((r) => t(copies.of(r.id) ? "fate.copy" : "fate.noCopy"))
  })
}
