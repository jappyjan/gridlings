// What the pages about paid plans share.
import "./shop.css"
import { cleanEmail, euro, type Plan } from "../shared/plans.ts"
import type { Site } from "../shared/protocol.ts"
import { first, spoken, t } from "../shared/say.ts"
import { el } from "./dom.ts"
import { leaving } from "./language.ts"
import { days, page, wordsOf } from "./site.ts"

const full = () => new Intl.DateTimeFormat(spoken(), { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short", hourCycle: "h23" })
/** With the time zone: this may have to prove something. */
export const exactly = (at: number) => first(spoken(), full().format(at))
/** As people write it in the language of this page */
export const money = (cents: number) => euro(cents, spoken())
export const planName = (plan: Plan) => t(`plan.${plan}`)
/** a month */
export const per = (plan: Plan) => t(`per.${plan}`)
/** €10 a year */
export const priceOf = (plan: Plan, amount: number) => `${money(amount)} ${per(plan)}`
export const priced = (plan: Plan, amount: number) => t("plan.priced", { plan: planName(plan), price: money(amount), per: per(plan) })
/** "Then you can [withdraw] and …": the words in brackets lead somewhere */
export function linked(text: string, href: string): (Node | string)[] {
  const [before = "", words = "", after = ""] = text.split(/\[|\]/)
  return [before, el("a", { href }, words), after]
}

const DRAFT = "gridlings.draft"
/** Whoever changes the language in the middle of a form finds everything there again. Nothing is stored otherwise, and only for this tab. */
export const draft = {
  keep: (f: () => object) => { leaving.keeps = () => { try { sessionStorage.setItem(DRAFT, JSON.stringify([location.pathname, f()])) } catch { /* private mode */ } } },
  drop: () => { leaving.keeps = undefined },
  take<T extends object>(): T | null {
    try {
      const [path, kept] = JSON.parse(sessionStorage.getItem(DRAFT) ?? "[]")
      sessionStorage.removeItem(DRAFT)
      return path === location.pathname && kept && typeof kept === "object" ? kept : null
    } catch { return null }
  },
}
/** Everything in a form by its name, and back into it */
export const values = (f: HTMLFormElement) => Object.fromEntries([...new FormData(f)].filter((e): e is [string, string] => typeof e[1] === "string"))
export function fillIn(f: HTMLFormElement, kept: Record<string, string> | null) {
  for (const e of f.elements) if (kept && (e instanceof HTMLInputElement || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement) && typeof kept[e.name] === "string") {
    if (e instanceof HTMLInputElement && e.type === "radio") e.checked = e.value === kept[e.name]
    else e.value = kept[e.name]!
  }
}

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
/** The server checks the same. */
export const emailField = (value = "", hint = "") => {
  const input = el("input", { type: "email", name: "email", autocomplete: "email", required: true, maxLength: 254, value, autocapitalize: "none", spellcheck: false })
  return field(t("shop.email"), input, () => (cleanEmail(input.value) ? "" : t("wrong.email")), hint)
}

/** Runs once at a time, and the button says so to everybody. */
export function press(button: HTMLElement, status: HTMLElement, f: () => Promise<void>) {
  return async (e?: Event) => {
    e?.preventDefault()
    if (button.ariaDisabled) return
    button.ariaDisabled = "true"
    status.textContent = ""
    try { await f() } catch (e) { status.textContent = wordsOf(e); status.scrollIntoView({ block: "nearest" }) }
    button.ariaDisabled = null
  }
}
/** What becomes of the minis once a subscription is over */
export const afterwards = (terms: Site["terms"]) => t("plan.after", { free: days(terms.freeDays), locked: days(terms.lockedDays) })
/** Instead of a page that needs something on sale. False if all is well. */
export function closed(app: HTMLElement, title: string, s: Site | null): boolean {
  if (s?.shop) return false
  page(app, title, el("p", { role: "alert" }, t(s ? "shop.nothing" : "shop.unreached")))
  return true
}
