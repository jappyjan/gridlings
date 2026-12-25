// Cancelling and withdrawing without signing in. The page never learns whether there is such a contract: that is only
// said by mail, to the address that belongs to it.
import { WITHDRAW_DAYS, type PlanInfo } from "../shared/plans.ts"
import { el } from "./dom.ts"
import { afterwards, allRight, closed, emailField, exactly, field, press } from "./shop.ts"
import { download } from "./file.ts"
import { ask, onDate, page, site } from "./site.ts"

type Answer = { at: number; contract: string; email: string }

/** Whoever is signed in need not look for the number. */
async function start(app: HTMLElement, title: string) {
  page(app, title, el("p", {}, "Loading…"))
  const s = await site()
  if (closed(app, title, s)) return null
  const own = s!.account ? (await ask<PlanInfo>("GET", "/api/plan").catch(() => null))?.contract : undefined
  const number = el("input", { type: "text", name: "contract", required: true, maxLength: 100, value: own?.id ?? "", autocomplete: "off", autocapitalize: "characters", spellcheck: false })
  return {
    own, terms: s!.terms, contact: s!.operator?.contact ?? "",
    contract: field("Contract number", number, () => (number.value.trim() ? "" : "Enter the contract number."), "It starts with GL- and is in the mail that confirmed your order, and on every receipt."),
    email: emailField(own?.email, "The one our mails about your plan go to. If you changed it on your account page, enter the new one."),
  }
}

function done(app: HTMLElement, title: string, facts: [string, string][], ...after: (Node | string)[]) {
  const text = `${title}\n\n${facts.map(([k, v]) => `${k}: ${v}`).join("\n")}\n`
  page(app, title, el("div", { className: "paper" },
    el("dl", { className: "facts" }, ...facts.map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v)))), ...after,
    el("div", { className: "tools-row" }, el("button", { type: "button", className: "secondary", onclick: () => download(text, "gridlings-confirmation.txt", "text/plain") }, "Save as text"), el("button", { type: "button", className: "secondary", onclick: () => print() }, "Print"))))
  app.querySelector("h1")!.focus()
  scrollTo(0, 0)
}

export async function openCancel(app: HTMLElement) {
  const title = "Cancel a contract", s = await start(app, title)
  if (!s) return
  const radio = (name: string, value: string, text: string, checked: boolean) => el("label", { className: "radio" }, el("input", { type: "radio", name, value, checked, onchange: () => show() }), text)
  const reason = el("textarea", { name: "reason", maxLength: 4000 }), until = el("input", { type: "date", name: "until", min: new Date().toISOString().slice(0, 10) })
  const why = field("Reason", reason, () => (cause() && !reason.value.trim() ? "Enter the reason why you cancel for good cause." : ""))
  const day = field("End on", until, () => (later() && !until.value ? "Choose a day." : ""), "If this day is after the period you have paid for, your subscription renews and you pay for one more month or year. It then ends when that period is over, not on this day.")
  const status = el("p", { role: "status", className: "status" }), button = el("button", { type: "submit", className: "primary order" }, "Cancel now")
  const form = el("form", { className: "paper", noValidate: true, "aria-label": title },
    el("fieldset", { className: "entry" }, el("legend", {}, "How do you want to cancel?"), radio("type", "ordinary", "Ordinary cancellation, no reason needed", true), radio("type", "cause", "For good cause", false)),
    why.box, s.contract.box, s.email.box,
    el("fieldset", { className: "entry" }, el("legend", {}, "When should it end?"), radio("when", "soon", "As early as possible", true), radio("when", "now", "At once, from the second year of a yearly subscription on. You get back the price of the days that are left", false), radio("when", "day", "On a later day", false)),
    day.box, status, button)
  const value = (name: string) => new FormData(form).get(name), cause = () => value("type") === "cause", later = () => value("when") === "day", atOnce = () => value("when") === "now"
  const show = () => { why.box.hidden = !cause(); day.box.hidden = !later() }
  show()
  form.addEventListener("submit", press(button, status, async () => {
    if (!allRight([why, s.contract, s.email, day])) return
    const sent = { type: cause() ? "cause" : "ordinary", reason: cause() ? reason.value : "", contract: s.contract.input.value, email: s.email.input.value, until: later() ? until.value : "", now: atOnce() }
    const a = await ask<Answer>("POST", "/api/cancel", sent)
    // Only for one's own contract, which one may see anyway
    const now = s.own && (await ask<PlanInfo>("GET", "/api/plan").catch(() => null))?.contract
    done(app, "We received your cancellation", [
      ["Received", exactly(a.at)], ["Type", cause() ? "For good cause" : "Ordinary cancellation"], ...(cause() ? [["Reason", reason.value.trim()] as [string, string]] : []), ["Contract number", a.contract], ["Email address", a.email],
      ["Should end", later() ? `${onDate(Date.parse(`${until.value}T12:00:00Z`))}, or at the end of the period that is paid then` : atOnce() ? "At once if that is possible, otherwise as early as possible" : "As early as possible"], ...(now?.endsAt && now.id === s.own!.id ? [["Ends on", exactly(now.endsAt)] as [string, string]] : []),
    ], cause() ? el("p", {}, "Somebody looks at whether your contract has to end earlier because of your reason, and writes to you.") : "", el("p", {}, "We are sending a confirmation to this address. If the contract number and the address belong together, it says when the contract ends. If it does not arrive within an hour, or says nothing about the end, check the number and the address, or write to us: ", s.contact))
  }))
  page(app, title, el("p", {}, "Here you can cancel a paid plan. You do not have to sign in. A subscription then ends when the period you have paid for is over, and nothing more is charged. ", afterwards(s.terms)), form,
    el("p", {}, `Bought less than ${WITHDRAW_DAYS} days ago? Then you can `, el("a", { href: "/withdraw" }, "withdraw from the contract"), " and get everything back."))
}

export async function openWithdraw(app: HTMLElement) {
  const title = "Withdraw from a contract", s = await start(app, title)
  if (!s) return
  const input = el("input", { type: "text", name: "name", autocomplete: "name", required: true, maxLength: 200 }), name = field("Your name", input, () => (input.value.trim() ? "" : "Enter your name."))
  const status = el("p", { role: "status", className: "status" }), button = el("button", { type: "submit", className: "primary order" }, "Confirm withdrawal")
  const form = el("form", { className: "paper", noValidate: true, "aria-label": title }, name.box, s.contract.box, s.email.box, status, button)
  form.addEventListener("submit", press(button, status, async () => {
    if (!allRight([name, s.contract, s.email])) return
    const a = await ask<Answer>("POST", "/api/withdraw", { name: input.value, contract: s.contract.input.value, email: s.email.input.value })
    done(app, "We received your withdrawal", [["Received", exactly(a.at)], ["Statement", "I withdraw from this contract."], ["Name", input.value.trim()], ["Contract number", a.contract], ["Email address", a.email]],
      el("p", {}, "We are sending a confirmation to this address. If the contract number and the address belong together, it says what happens next. If it does not arrive within an hour, or says nothing about your contract, check the number and the address, or write to us: ", s.contact))
  }))
  page(app, title, el("p", {}, `You can withdraw from a contract within ${WITHDRAW_DAYS} days after you bought a plan, without giving a reason. You get back everything you paid, to the means of payment you used, and the plan ends at once. You do not have to sign in. `, el("a", { href: "/terms#withdrawal" }, "Your right of withdrawal")), form,
    el("p", {}, "Bought it earlier? Then you can ", el("a", { href: "/cancel" }, "cancel a subscription"), " at any time."))
}
