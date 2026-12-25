// What the pages about paid plans share.
import "./shop.css"
import { euro, every, planName, type Plan } from "../shared/plans.ts"
import type { Site } from "../shared/protocol.ts"
import { el } from "./dom.ts"
import { page } from "./site.ts"

const FULL = new Intl.DateTimeFormat("en", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short", hourCycle: "h23" })
/** With the time zone: this may have to prove something. */
export const exactly = (at: number) => FULL.format(at)
export const priced = (plan: Plan, amount: number) => `${planName(plan)}, ${euro(amount)}${every(plan)}`

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
/** A field with its label above and what is wrong with it below. That is said once somebody leaves the field or sends the form. */
export function field(label: string, input: Field, wrong: () => string, hint = "") {
  const id = input.name, says = el("p", { id: `${id}-wrong`, className: "wrong" }), about = hint && el("p", { id: `${id}-hint`, className: "about" }, hint)
  input.id = id
  input.setAttribute("aria-describedby", [hint && `${id}-hint`, `${id}-wrong`].filter(Boolean).join(" "))
  const check = () => {
    const text = wrong()
    says.textContent = text
    if (text) input.setAttribute("aria-invalid", "true")
    else input.removeAttribute("aria-invalid")
    return !text
  }
  input.addEventListener("change", check)
  input.addEventListener("input", () => { if (input.ariaInvalid) check() })
  return { box: el("div", { className: "entry" }, el("label", { htmlFor: id }, label), about, input, says), input, check }
}
/** All of them are checked, and the first wrong one gets the focus. */
export function allRight(fields: { input: Field; check(): boolean }[]): boolean {
  const bad = fields.filter((f) => !f.check())
  bad[0]?.input.focus()
  return !bad.length
}
/** The server decides. This only catches typing errors early. */
export const emailField = (value = "", hint = "") => {
  const input = el("input", { type: "email", name: "email", autocomplete: "email", required: true, maxLength: 254, value, autocapitalize: "none", spellcheck: false })
  return field("Email address", input, () => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.value.trim()) ? "" : "Enter an email address like name@example.com."), hint)
}

/** Runs once at a time, and the button says so to everybody. */
export function press(button: HTMLButtonElement, status: HTMLElement, f: () => Promise<void>) {
  return async (e?: Event) => {
    e?.preventDefault()
    if (button.ariaDisabled) return
    button.ariaDisabled = "true"
    status.textContent = ""
    try { await f() } catch (e) { status.textContent = (e as Error).message; status.scrollIntoView({ block: "nearest" }) }
    button.ariaDisabled = null
  }
}
/** What becomes of the minis once a subscription is over */
export const afterwards = (t: Site["terms"]) => `After that, all your minis can be changed for another ${t.freeDays} days. They are then read-only for ${t.lockedDays} days, and are then deleted. You can save them as files at any time.`
/** Instead of a page that needs something on sale. False if all is well. */
export function closed(app: HTMLElement, title: string, s: Site | null): boolean {
  if (s?.shop) return false
  page(app, title, el("p", { role: "alert" }, s ? "Nothing is sold on this site. Everything here is free." : "The server could not be reached. Check your connection and reload the page."))
  return true
}
