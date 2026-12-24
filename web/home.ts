import { STARTERS } from "../shared/starters.ts"
import { el, recent } from "./dom.ts"
import { portraits } from "./preview.ts"

async function start(which: string, button: HTMLButtonElement, status: HTMLElement) {
  button.ariaDisabled = "true"
  status.textContent = ""
  const r = await fetch("/api/minis", { method: "POST", body: JSON.stringify({ start: which }) }).catch(() => null)
  const answer = await r?.json().catch(() => null)
  if (r?.ok && answer?.id) return void (location.href = `/m/${answer.id}`)
  button.ariaDisabled = null
  // The server says what is wrong and what to do. Without an answer from it, it may be something in between.
  status.textContent = !r ? "The mini could not be created. Check your connection and try again."
    : !r.ok && typeof answer?.error === "string" ? answer.error
    : "The server has a problem. Try again in a few minutes."
  // On a phone the button may be far below it.
  status.scrollIntoView({ block: "nearest" })
}

export function openHome(app: HTMLElement) {
  document.body.className = "home"
  const names = Object.keys(STARTERS).filter((k) => k !== "empty")
  const status = el("p", { role: "status", className: "status" })
  if (location.search === "?missing") status.textContent = "That mini does not exist. Check the link, or start a new one here."
  const cards = names.map((k) => {
    const d = STARTERS[k]!
    const img = el("img", { alt: "", width: 440, height: 440 })
    const b: HTMLButtonElement = el("button", { type: "button", className: "starter", onclick: () => start(k, b, status) },
      img, el("span", { className: "starter-name" }, d.name),
      el("span", { className: "starter-size" }, `${d.w} × ${d.h} px, ${new Set(d.palette.map((s) => s.hex)).size} filaments`))
    return { b, img }
  })
  const blank: HTMLButtonElement = el("button", { type: "button", className: "primary", onclick: () => start("empty", blank, status) }, "Start with an empty canvas")
  const past = recent.list()

  app.replaceChildren(
    el("header", { className: "home-head" },
      el("p", { className: "wordmark" }, "Gridlings"),
      el("h1", {}, "Draw it in pixels. Print it in colour."),
      el("p", { className: "lead" }, "Every colour becomes its own height, so a flat drawing turns into a small relief figure that prints lying down, without supports, and plugs into a base. Draw alone, with friends, or with an AI agent on the same canvas."),
      blank, status),
    el("section", { className: "shelf", "aria-labelledby": "shelf-title" },
      el("h2", { id: "shelf-title" }, "Or start from one of these"),
      el("div", { className: "starters" }, ...cards.map((c) => c.b))),
    ...(past.length ? [el("section", { className: "past", "aria-labelledby": "past-title" },
      el("h2", { id: "past-title" }, "Your recent minis"),
      el("ul", {}, ...past.map((r) => el("li", {}, el("a", { href: `/m/${r.id}` }, r.name), " ", el("span", {}, new Date(r.at).toLocaleDateString(undefined, { day: "numeric", month: "short" }))))))] : []),
  )
  requestAnimationFrame(() => {
    try { portraits(names.map((k) => STARTERS[k]!), 440, 440).forEach((src, i) => (cards[i]!.img.src = src)) }
    catch { for (const c of cards) c.img.remove() } // no WebGL: the names still work
  })
}
