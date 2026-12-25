// Cancelling and withdrawing without signing in. The page never learns whether there is such a contract: that is only
// said by mail, to the address that belongs to it.
import { cleanNumber, sameEmail, WITHDRAW_DAYS, type PlanInfo } from "../shared/plans.ts"
import { spoken, t } from "../shared/say.ts"
import { el } from "./dom.ts"
import { afterwards, allRight, closed, draft, emailField, exactly, field, fillIn, linked, press, values } from "./shop.ts"
import { download } from "./file.ts"
import { ask, onDate, page, site } from "./site.ts"

type Answer = { at: number; contract: string; email: string }
/** What was sent, and what came back. Enough to show it again in another language. */
type Cancelled = Answer & { cause: string; when: string; until: string; endsAt?: number }
type Withdrawn = Answer & { name: string }
/** `typed`: in the form. `sent`: it is done. */
type Draft<Sent> = { typed?: Record<string, string>; sent?: Sent }

/** Whoever is signed in need not look for the number. */
async function start(app: HTMLElement, title: string) {
  page(app, title, el("p", {}, t("shop.loading")))
  const s = await site()
  if (closed(app, title, s)) return null
  const own = s!.account ? (await ask<PlanInfo>("GET", "/api/plan").catch(() => null))?.contract : undefined
  const number = el("input", { type: "text", name: "contract", required: true, maxLength: 100, value: own?.id ?? "", autocomplete: "off", autocapitalize: "characters", spellcheck: false })
  return {
    own, terms: s!.terms, contact: s!.operator?.contact ?? "",
    contract: field(t("shop.number"), number, () => (number.value.trim() ? "" : t("wrong.number")), t("form.numberHint")),
    email: emailField(own?.email, t("form.emailHint")),
  }
}

/** `anew`: it was there before, in another language. The focus then stays at the choice of the language. */
function done(app: HTMLElement, anew: boolean, title: string, facts: [string, string][], ...after: (Node | string)[]) {
  const text = `${title}\n\n${facts.map(([k, v]) => `${k}: ${v}`).join("\n")}\n`
  page(app, title, el("div", { className: "paper" },
    el("dl", { className: "facts" }, ...facts.map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v)))), ...after,
    el("div", { className: "tools-row" }, el("button", { type: "button", className: "secondary", onclick: () => download(text, "gridlings-confirmation.txt", "text/plain") }, t("shop.save")), el("button", { type: "button", className: "secondary", onclick: () => print() }, t("shop.print")))))
  if (anew) return
  app.querySelector("h1")!.focus()
  scrollTo(0, 0)
}

function cancelled(app: HTMLElement, a: Cancelled, contact: string, anew = false) {
  draft.keep(() => ({ sent: a }))
  done(app, anew, t("end.done"), [
    [t("form.received"), exactly(a.at)], [t("end.type"), t(a.cause ? "end.cause" : "end.typeOrdinary")], ...(a.cause ? [[t("end.reason"), a.cause] as [string, string]] : []), [t("shop.number"), a.contract], [t("shop.email"), a.email],
    [t("end.should"), a.when === "day" ? t("end.shouldDay", { date: onDate(Date.parse(`${a.until}T12:00:00Z`)) }) : t(a.when === "now" ? "end.shouldNow" : "end.soon")], ...(a.endsAt ? [[t("plan.endsOn"), exactly(a.endsAt)] as [string, string]] : []),
  ], a.cause ? el("p", {}, t("end.causeNext")) : "", el("p", {}, t("end.confirm", { contact })))
}

export async function openCancel(app: HTMLElement) {
  const title = t("end.title"), s = await start(app, title), kept = draft.take<Draft<Cancelled>>()
  if (!s) return
  if (kept?.sent) return cancelled(app, kept.sent, s.contact, true)
  const radio = (name: string, value: string, text: string, checked: boolean) => el("label", { className: "radio" }, el("input", { type: "radio", name, value, checked, onchange: () => show() }), text)
  const reason = el("textarea", { name: "reason", maxLength: 4000 }), until = el("input", { type: "date", name: "until", min: new Date().toISOString().slice(0, 10) })
  const why = field(t("end.reason"), reason, () => (cause() && !reason.value.trim() ? t("wrong.reason") : ""))
  const day = field(t("end.day"), until, () => (when() === "day" && !until.value ? t("wrong.day") : ""), t("end.dayHint"))
  const status = el("p", { role: "status", className: "status" }), button = el("button", { type: "submit", className: "primary order" }, t("end.button"))
  const form = el("form", { className: "paper", noValidate: true, "aria-label": title },
    el("fieldset", { className: "entry" }, el("legend", {}, t("end.how")), radio("type", "ordinary", t("end.ordinary"), true), radio("type", "cause", t("end.cause"), false)),
    why.box, s.contract.box, s.email.box,
    el("fieldset", { className: "entry" }, el("legend", {}, t("end.when")), radio("when", "soon", t("end.soon"), true), radio("when", "now", t("end.now"), false), radio("when", "day", t("end.later"), false)),
    day.box, status, button)
  const value = (name: string) => String(new FormData(form).get(name)), cause = () => value("type") === "cause", when = () => value("when")
  const show = () => { why.box.hidden = !cause(); day.box.hidden = when() !== "day" }
  fillIn(form, kept?.typed ?? null)
  show()
  draft.keep(() => ({ typed: values(form) }))
  form.addEventListener("submit", press(button, status, async () => {
    if (!allRight([why, s.contract, s.email, day])) return
    const sent = { type: cause() ? "cause" : "ordinary", reason: cause() ? reason.value : "", contract: s.contract.input.value, email: s.email.input.value, until: when() === "day" ? until.value : "", now: when() === "now", lang: spoken() }
    const a = await ask<Answer>("POST", "/api/cancel", sent)
    // Only for one's own contract, which one may see anyway
    const own = s.own && cleanNumber(sent.contract) === s.own.id && sameEmail(sent.email.trim(), s.own.email)
    const now = own && (await ask<PlanInfo>("GET", "/api/plan").catch(() => null))?.contract
    cancelled(app, { ...a, cause: cause() ? reason.value.trim() : "", when: when(), until: until.value, endsAt: now && now.id === s.own?.id ? now.endsAt : undefined }, s.contact)
  }))
  page(app, title, el("p", {}, `${t("end.lead")} ${afterwards(s.terms)}`), form, el("p", {}, ...linked(t("end.recent", { n: WITHDRAW_DAYS }), "/withdraw")))
}

function withdrawn(app: HTMLElement, a: Withdrawn, contact: string, anew = false) {
  draft.keep(() => ({ sent: a }))
  done(app, anew, t("back.done"), [[t("form.received"), exactly(a.at)], [t("back.statement"), t("back.says")], [t("back.nameShort"), a.name], [t("shop.number"), a.contract], [t("shop.email"), a.email]], el("p", {}, t("form.confirm", { contact })))
}

export async function openWithdraw(app: HTMLElement) {
  const title = t("back.title"), s = await start(app, title), kept = draft.take<Draft<Withdrawn>>()
  if (!s) return
  if (kept?.sent) return withdrawn(app, kept.sent, s.contact, true)
  const input = el("input", { type: "text", name: "name", autocomplete: "name", required: true, maxLength: 200 }), name = field(t("back.name"), input, () => (input.value.trim() ? "" : t("wrong.name")))
  const status = el("p", { role: "status", className: "status" }), button = el("button", { type: "submit", className: "primary order" }, t("back.button"))
  const form = el("form", { className: "paper", noValidate: true, "aria-label": title }, name.box, s.contract.box, s.email.box, status, button)
  fillIn(form, kept?.typed ?? null)
  draft.keep(() => ({ typed: values(form) }))
  form.addEventListener("submit", press(button, status, async () => {
    if (!allRight([name, s.contract, s.email])) return
    const a = await ask<Answer>("POST", "/api/withdraw", { name: input.value, contract: s.contract.input.value, email: s.email.input.value, lang: spoken() })
    withdrawn(app, { ...a, name: input.value.trim() }, s.contact)
  }))
  page(app, title, el("p", {}, t("back.lead", { n: WITHDRAW_DAYS }), " ", el("a", { href: "/terms#withdrawal" }, t("back.right"))), form, el("p", {}, ...linked(t("back.earlier"), "/cancel")))
}
