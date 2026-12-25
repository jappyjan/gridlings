import "@fontsource-variable/archivo/wdth.css" // the wide headlines, only needed here
import { STARTERS } from "../shared/starters.ts"
import { fromFile, LARGEST_FILE, type Doc } from "../shared/doc.ts"
import { fromPicture, isPng, LARGEST_PICTURE } from "../shared/picture.ts"
import { report } from "../shared/solid.ts"
import { el, pathOf, recent } from "./dom.ts"
import type { Life } from "../shared/protocol.ts"
import { euro, every, PLANS } from "../shared/plans.ts"
import { ask, cameBack, foot, goTo, intent, plansHint, sayNow, sells, signInLink, site, when, type Started } from "./site.ts"
import { together } from "./together.ts"

async function start(button: HTMLButtonElement, status: HTMLElement, path: string, body: () => Promise<unknown>) {
  button.ariaDisabled = "true"
  status.textContent = ""
  try { return goTo(await ask<Started>("POST", path, await body())) } catch (e) {
    // The server says what is wrong and what to do.
    status.textContent = (e as Error).message
  }
  button.ariaDisabled = null
}

/** A picture with the drawing in it, or the drawing alone, as files were until December 2026. */
async function readFile(file: File): Promise<string> {
  const picture = file.type.startsWith("image/")
  if (file.size > (picture ? LARGEST_PICTURE : LARGEST_FILE)) throw new Error("This file is too large to be a mini. Choose one that was saved with “Save as file”.")
  const bytes = new Uint8Array(await file.arrayBuffer().catch(() => { throw new Error("The file could not be read. Try again.") }))
  const text = isPng(bytes) ? fromPicture(bytes) : picture ? null : new TextDecoder().decode(bytes)
  if (text === null) throw new Error("There is no mini in this picture. Choose one that was saved with “Save as file”. Messengers and picture editors often remove the mini from it, so use the original file.")
  let content: unknown
  try { content = JSON.parse(text) } catch { /* fromFile says it */ }
  fromFile(content)
  return JSON.stringify(content)
}

/** What becomes of a mini, in a few words */
function fate(s: { life: Life | null } | { gone: string } | null | undefined): { text: string; gone?: boolean } {
  if (s === undefined) return { text: "" }
  // It may still exist: whoever owns it can have replaced this link.
  if (s === null) return { text: "link no longer works", gone: true }
  if ("gone" in s) return { text: "removed", gone: true }
  if (s.life?.state === "kept") return { text: "kept" }
  if (s.life?.state === "locked") return { text: `read-only, will be deleted ${when(s.life.until)}` }
  if (!s.life?.until) return { text: "" }
  return { text: s.life.until > Date.now() ? `will be removed ${when(s.life.until)}` : "will be removed soon" }
}

/** The drawing itself, without 3D: at once, and for good where there is no WebGL. */
function flat(c: CanvasRenderingContext2D, d: Doc, x0: number, y0: number, cell: number) {
  const hex = Object.fromEntries(d.palette.map((s) => [s.key, s.hex]))
  for (let i = 0; i < d.cells.length; i++) {
    const colour = hex[d.cells[i]!], x = i % d.w, y = Math.floor(i / d.w)
    if (!colour) continue
    // From edge to edge of whole pixels of the screen, or hairlines show between the colours.
    const l = Math.round(x0 + x * cell), t = Math.round(y0 + y * cell)
    c.fillStyle = colour
    c.fillRect(l, t, Math.round(x0 + (x + 1) * cell) - l, Math.round(y0 + (y + 1) * cell) - t)
  }
}
function picture(d: Doc): string {
  const canvas = el("canvas", { width: 440, height: 440 }), cell = 13
  flat(canvas.getContext("2d")!, d, (440 - d.w * cell) / 2, (440 - d.h * cell) / 2, cell)
  return canvas.toDataURL()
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
function film(d: Doc, steps: HTMLElement[], top: HTMLElement) {
  const still = matchMedia("(prefers-reduced-motion: reduce)"), tall = matchMedia(TALL)
  const drawing = el("canvas", {}), solid = el("canvas", { className: "solid" })
  const scene = el("div", { className: "scene3d", role: "img", "aria-label": `The ${d.name.toLowerCase()} on its way from a drawing to a finished figure` }, drawing, solid)
  const words = steps.map((s) => s.firstElementChild as HTMLElement)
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
    for (const [i, w] of words.entries()) {
      if (!tall.matches) { w.style.cssText = ""; continue }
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
  return { scene, at, room, solid, still: () => still.matches }
}
export function openHome(app: HTMLElement) {
  // Whoever took too long at GitHub comes back here instead of to the mini they want to keep.
  const how = new URLSearchParams(location.search).get("signin"), wanted = intent.take()
  if (wanted && how && how !== "ok") return location.replace(`/m/${wanted}?signin=${how}`)
  document.body.className = "start"
  const names = Object.keys(STARTERS).filter((k) => k !== "empty")
  const status = el("p", { role: "status", className: "status" })
  if (location.search === "?missing") status.textContent = "This link opens no mini. Check it, ask for a new link, or start a new mini here."
  sayNow(status, cameBack())
  const create = (b: HTMLButtonElement, k: string) => start(b, status, "/api/minis", async () => ({ start: k }))
  const starting = (k: string, className: string, ...kids: (Node | string)[]) => { const b: HTMLButtonElement = el("button", { type: "button", className, onclick: () => create(b, k) }, ...kids); return b }
  const cards = names.map((k) => {
    const d = STARTERS[k]!
    const img = el("img", { alt: "", width: 440, height: 440, src: picture(d) })
    return { b: starting(k, "starter", img, d.name), img }
  })
  const chooser = el("input", { type: "file", accept: ".png,.json,image/png,application/json", hidden: true, onchange: () => {
    const file = chooser.files?.[0]
    chooser.value = "" // so the same file can be chosen again
    if (file) void start(open, status, "/api/minis/from-file", () => readFile(file))
  } })
  const open: HTMLButtonElement = el("button", { type: "button", className: "link", onclick: () => chooser.click() }, "Open a file")
  const past = recent.list().map((r) => ({ ...r, fate: el("span", { className: "fate" }) }))
  const account = el("nav", { className: "account", "aria-label": "Account" })
  const keeping = el("p", { className: "keeping" }), storage = el("p", { hidden: true })

  const d = STARTERS.axolotl!, facts = report(d)
  const both = () => el("div", { className: "tools-row" }, starting("empty", "primary", "Start drawing"), starting("axolotl", "secondary", "Change this axolotl"))
  const step = (className: string, ...kids: Node[]) => el("div", { className }, el("div", { className: "words" }, ...kids))
  const steps = [
    step("step", el("h1", {}, "Draw it in pixels.", el("br"), " Print it in colour."),
      el("p", {}, "Gridlings turns pixel art into small figures for your 3D printer. It is free and needs no sign-up. Scroll to see how this axolotl is made."), both()),
    step("step", el("h2", {}, "Every colour gets its own height"),
      el("p", {}, "That is all it takes to turn a flat drawing into a relief. Set each height yourself, or leave it as it is."),
      el("ul", { className: "heights" }, ...d.palette.map((s) => {
        const li = el("li", {}, el("span", {}, s.name), el("i", {}), el("b", {}, `${s.height} mm`))
        li.style.setProperty("--c", s.hex)
        li.style.setProperty("--h", String(s.height))
        return li
      })),
      el("p", { className: "to-scale" }, "The picture shows them three times as high as they are printed.")),
    step("step longer", el("h2", {}, "It prints lying down, without supports"),
      el("p", {}, "Download one 3MF and open it in Bambu Studio or OrcaSlicer. The colours are already set."),
      el("dl", { className: "numbers" }, ...([["Layers", facts.layers], ["Filaments", facts.filaments.length], ["Weight", `${Math.round(facts.grams)} g`], ["Filament changes, at least", facts.filament_changes]] as const)
        .map(([what, n]) => el("div", {}, el("dt", {}, what), el("dd", {}, String(n)))))),
    step("step long", el("h2", {}, "The halves snap together"),
      el("p", {}, "Printed spring clips hold the front and the back. Two spring fingers in the base grip the feet. No glue.")),
    step("step", el("h2", {}, `${Math.round(facts.size_mm[1])} millimetres of axolotl`),
      el("p", {}, "Coloured on both sides, standing on its own base. Now draw yours."), both()),
  ]
  const top = el("header", { className: "top" }, el("p", { className: "wordmark" }, "Gridlings"),
    el("div", { className: "ways-in" }, past.length > 0 && el("a", { href: "#past" }, "Recent minis"), open, chooser, account))
  const { scene, at, room, solid, still } = film(d, steps, top)

  app.replaceChildren(
    top,
    el("section", { className: "film" }, scene, el("div", { className: "steps-text" }, ...steps)),
    el("section", { className: "with" },
      el("div", {}, el("h2", {}, "Draw with friends, or with an AI agent"),
        el("p", {}, "Send the link. Everyone draws on the same canvas at the same time, and you see who is where."),
        el("p", {}, "Agents join over MCP. For Claude Code:"),
        el("code", { tabIndex: 0 }, `claude mcp add --transport http gridlings ${location.origin}/mcp`)),
      together()),
    el("section", { className: "shelf", "aria-labelledby": "shelf-title" },
      el("h2", { id: "shelf-title" }, "Or start from one of these"),
      el("div", { className: "starters" }, ...cards.map((c) => c.b), starting("empty", "starter blank", el("span", { className: "sheet" }), "Start with an empty canvas"))),
    ...(past.length ? [el("section", { className: "past", id: "past", "aria-labelledby": "past-title" },
      el("h2", { id: "past-title" }, "Your recent minis"),
      el("ul", {}, ...past.map((r) => el("li", {}, el("a", { href: pathOf(r.id) }, r.name), " ", pathOf(r.id).startsWith("/v/") && el("span", { className: "badge" }, "View only"), " ", el("span", {}, new Date(r.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })), " ", r.fate))))] : []),
    el("section", { className: "for-free", "aria-labelledby": "for-free-title" },
      el("h2", { id: "for-free-title" }, "Free to draw, free to print"),
      el("p", {}, "Drawing, sharing and the files for your printer cost nothing. So does saving a mini as a file: a normal picture with the whole mini in it."),
      keeping, storage),
    el("div", { className: "end" }, foot()),
    el("div", { className: "notice" }, status, el("button", { type: "button", className: "link", onclick: () => (status.textContent = "") }, "Close")),
  )
  void showKeeping()
  async function showKeeping() {
    const s = await site()
    if (!s || s.accounts === "off") return
    if (s.accounts === "down") return void (keeping.textContent = "Accounts are temporarily unavailable. Drawing still works, and no mini is removed meanwhile.")
    account.replaceChildren(...(s.account ? [el("a", { href: "/gallery" }, "Your gallery"), el("a", { href: "/account" }, "Your account")] : [el("a", { href: signInLink("/") }, "Sign in with GitHub")]))
    keeping.textContent = s.account && !s.account.unlimited && s.account.minis >= s.terms.minis ? `Your gallery is full (${s.account.minis} of ${s.terms.minis}). New minis are removed ${s.terms.anonymousHours} hours after their last change, unless you make room and keep them.`
      : s.account ? "New minis go straight into your gallery." : `You need no account. A mini is removed ${s.terms.anonymousHours} hours after its last change, unless you sign in and keep it. You can also save it as a file and open it again later.`
    if (sells(s) && s.account && !s.account.unlimited && s.account.minis >= s.terms.minis) keeping.append(" ", ...plansHint())
    if (sells(s) && !s.account?.unlimited) {
      const { commercial } = s.shop!.prices, [plan, ...others] = PLANS.filter((p) => p !== "commercial" && s.shop!.prices[p])
      storage.replaceChildren(plan ? `${commercial ? "For private use, only" : "Only"} storage costs money, and only if you want more of it. The free gallery holds ${s.terms.minis} minis for ${s.terms.freeDays} days each. More minis, for longer, cost ${others.length ? "from " : ""}${euro(s.shop!.prices[plan]!)}${every(plan)}. ` : "",
        commercial ? `If you want to sell what you make, there is a plan for ${euro(commercial)}${every("commercial")}. ` : "", `Paid plans are available in the EU for now. `, el("a", { href: "/pricing" }, "See the prices"))
      storage.hidden = false
    }
    if (!past.length) return
    const found = await ask<Record<string, Parameters<typeof fate>[0]>>("GET", `/api/minis?ids=${past.map((r) => r.id).join(",")}`).catch(() => null)
    for (const r of past) {
      const f = fate(found?.[r.id])
      r.fate.textContent = f.text && `(${f.text})`
      r.fate.closest("li")!.classList.toggle("gone", !!f.gone)
    }
  }

  // Three.js is by far the largest part of this page, and nobody needs it before they scroll.
  let asked = false
  const more = () => {
    if (asked || !scrollY) return
    asked = true
    removeEventListener("scroll", more)
    void Promise.all([import("./film.ts"), import("./preview.ts")]).then(([film, preview]) => {
      film.play(d, solid, at, room, still)
      scene.classList.add("on")
      setTimeout(() => preview.portraits(names.map((k) => STARTERS[k]!), 440, 440).forEach((src, i) => (cards[i]!.img.src = src)), 300)
    }).catch(() => {}) // no WebGL or no connection: the drawings stay
  }
  addEventListener("scroll", more, { passive: true })
  more()
}
