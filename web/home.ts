import { STARTERS } from "../shared/starters.ts"
import { fromFile, LARGEST_FILE } from "../shared/doc.ts"
import { el, pathOf, recent } from "./dom.ts"
import type { Life } from "../shared/protocol.ts"
import { portraits } from "./preview.ts"
import { ask, cameBack, foot, goTo, intent, plansHint, sayNow, sells, signInLink, site, when, type Started } from "./site.ts"

async function start(button: HTMLButtonElement, status: HTMLElement, path: string, body: () => Promise<unknown>) {
  button.ariaDisabled = "true"
  status.textContent = ""
  try { return goTo(await ask<Started>("POST", path, await body())) } catch (e) {
    // The server says what is wrong and what to do.
    status.textContent = (e as Error).message
  }
  button.ariaDisabled = null
  // On a phone the button may be far below it.
  status.scrollIntoView({ block: "nearest" })
}

async function readFile(file: File): Promise<string> {
  if (file.size > LARGEST_FILE) throw new Error("This file is too large to be a mini. Choose one that was saved with “Save as file”.")
  const text = await file.text().catch(() => { throw new Error("The file could not be read. Try again.") })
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

export function openHome(app: HTMLElement) {
  // Whoever took too long at GitHub comes back here instead of to the mini they want to keep.
  const how = new URLSearchParams(location.search).get("signin"), wanted = intent.take()
  if (wanted && how && how !== "ok") return location.replace(`/m/${wanted}?signin=${how}`)
  document.body.className = "home"
  const names = Object.keys(STARTERS).filter((k) => k !== "empty")
  const status = el("p", { role: "status", className: "status" })
  if (location.search === "?missing") status.textContent = "This link opens no mini. Check it, ask for a new link, or start a new mini here."
  sayNow(status, cameBack())
  const create = (b: HTMLButtonElement, k: string) => start(b, status, "/api/minis", async () => ({ start: k }))
  const cards = names.map((k) => {
    const d = STARTERS[k]!
    const img = el("img", { alt: "", width: 440, height: 440 })
    const b: HTMLButtonElement = el("button", { type: "button", className: "starter", onclick: () => create(b, k) },
      img, el("span", { className: "starter-name" }, d.name),
      el("span", { className: "starter-size" }, `${d.w} × ${d.h} px, ${new Set(d.palette.map((s) => s.hex)).size} filaments`))
    return { b, img }
  })
  const blank: HTMLButtonElement = el("button", { type: "button", className: "primary", onclick: () => create(blank, "empty") }, "Start with an empty canvas")
  const chooser = el("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: () => {
    const file = chooser.files?.[0]
    chooser.value = "" // so the same file can be chosen again
    if (file) void start(open, status, "/api/minis/from-file", () => readFile(file))
  } })
  const open: HTMLButtonElement = el("button", { type: "button", className: "secondary", onclick: () => chooser.click() }, "Open a file")
  const past = recent.list().map((r) => ({ ...r, fate: el("span", { className: "fate" }) }))
  const account = el("nav", { className: "account", "aria-label": "Account" })
  const keeping = el("p", { className: "keeping" })

  app.replaceChildren(
    el("header", { className: "home-head" },
      el("div", { className: "top" }, el("p", { className: "wordmark" }, "Gridlings"), account),
      el("h1", {}, "Draw it in pixels. Print it in colour."),
      el("p", { className: "lead" }, "Every colour becomes its own height, so a flat drawing turns into a small relief figure that prints lying down, without supports, and plugs into a base. Draw alone, with friends, or with an AI agent on the same canvas."),
      el("div", { className: "tools-row" }, blank, open, chooser), status, keeping),
    el("section", { className: "shelf", "aria-labelledby": "shelf-title" },
      el("h2", { id: "shelf-title" }, "Or start from one of these"),
      el("div", { className: "starters" }, ...cards.map((c) => c.b))),
    ...(past.length ? [el("section", { className: "past", "aria-labelledby": "past-title" },
      el("h2", { id: "past-title" }, "Your recent minis"),
      el("ul", {}, ...past.map((r) => el("li", {}, el("a", { href: pathOf(r.id) }, r.name), " ", pathOf(r.id).startsWith("/v/") && el("span", { className: "badge" }, "View only"), " ", el("span", {}, new Date(r.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })), " ", r.fate))))] : []),
    foot(),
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
    if (!past.length) return
    const found = await ask<Record<string, Parameters<typeof fate>[0]>>("GET", `/api/minis?ids=${past.map((r) => r.id).join(",")}`).catch(() => null)
    for (const r of past) {
      const f = fate(found?.[r.id])
      r.fate.textContent = f.text && `(${f.text})`
      r.fate.closest("li")!.classList.toggle("gone", !!f.gone)
    }
  }
  requestAnimationFrame(() => {
    try { portraits(names.map((k) => STARTERS[k]!), 440, 440).forEach((src, i) => (cards[i]!.img.src = src)) }
    catch { for (const c of cards) c.img.remove() } // no WebGL: the names still work
  })
}
