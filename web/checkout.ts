// Buying a plan, or saving another card. The only page that loads the form of the payment provider: it comes from
// their server, into its own box, and card details never reach ours. What was paid is only ever told by our server.
import { EU, euro, every, isPlan, isYearly, planName, REMIND_DAYS, WITHDRAW_DAYS, type Order, type Plan, type PlanInfo } from "../shared/plans.ts"
import { LIFETIME, NO_VAT } from "../shared/terms.ts"
import { el } from "./dom.ts"
import { notIn } from "./gallery.ts"
import { allRight, closed, emailField, field, press } from "./shop.ts"
import { ask, cameBack, onDate, page, sayNow, site } from "./site.ts"

type Widget = { mount(o: Record<string, unknown>): { unmount?(): void } }
declare global { interface Window { SumUpCard?: Widget } }

const loaded = new Map<string, Promise<void>>()
/** Once per page, and again if it did not work. */
function load(src: string) {
  const had = loaded.get(src)
  if (had) return had
  const p = new Promise<void>((ok, fail) => document.head.append(el("script", { src, onload: () => ok(), onerror: () => fail(new Error()) })))
  loaded.set(src, p)
  p.catch(() => loaded.delete(src))
  return p
}
const link = (href: string, text: string) => el("a", { href, target: "_blank" }, text)

export async function openCheckout(app: HTMLElement) {
  const q = new URLSearchParams(location.search), told = cameBack(), changes = q.has("card"), title = changes ? "Use another card" : "Order a plan"
  page(app, title, el("p", {}, "Loading…"))
  const s = await site()
  if (closed(app, title, s)) return
  const status = el("p", { role: "status", className: "status" }), order = q.get("order"), plan = q.get("plan")
  sayNow(status, told)
  const instead = notIn(s, changes ? "/checkout?card" : order ? `/checkout?order=${order}` : isPlan(plan) ? `/checkout?plan=${plan}` : "/pricing", "Sign in to go on.")
  if (instead) return page(app, title, status, ...instead)
  const problem = (e: unknown) => page(app, title, el("p", { role: "alert" }, (e as Error).message), el("div", { className: "tools-row" }, el("button", { type: "button", className: "primary", onclick: () => location.reload() }, "Try again"), el("a", { href: "/account" }, "Your account")))
  try {
    if (changes) return await anotherCard(app, title, q.has("checkout_id"))
    if (order) return follow(app, await ask<Order>("POST", `/api/orders/${encodeURIComponent(order)}/check`))
    const info = await ask<PlanInfo>("GET", "/api/plan")
    if (!isPlan(plan) || !s!.shop!.prices[plan]) return location.replace("/pricing")
    form(app, s!.shop!.prices[plan]!, plan, info, status)
  } catch (e) { problem(e) }
}

/** What somebody typed, for another try on the same page */
const typed = { country: "", email: "" }

function form(app: HTMLElement, price: number, plan: Plan, info: PlanInfo, status: HTMLElement) {
  const title = "Order a plan", other = el("p", {}, el("a", { href: "/pricing" }, "Choose another plan"))
  // The two that somebody can also buy in place of a subscription, or besides lifetime
  const has = info.contract, business = plan === "commercial", offer = plan === "lifetime" || business ? info[plan] : undefined
  const no = has?.plan === "commercial" ? (business ? "You have this plan already." : `Your subscription for commercial use includes what the other plans give. ${has.endsAt ? `It is cancelled and ends on ${onDate(has.endsAt)}. You can buy another plan after that.` : "To change, cancel it and buy again when it has ended."}`)
    : business ? (offer ? "" : has?.plan === "lifetime" && has.withdrawUntil ? `You can still withdraw from lifetime. You can add commercial use after ${onDate(has.withdrawUntil + 86_400_000)}.` : "This plan cannot be bought right now. Write to the owner of this site.")
    : info.granted ? "Your account is unlimited already. You do not need a plan." : has?.plan === "lifetime" ? "You have lifetime already."
    : has?.endsAt && plan !== "lifetime" ? `Your subscription is cancelled and ends on ${onDate(has.endsAt)}. You can buy a plan again after that, or lifetime at any time.`
    : has && plan !== "lifetime" ? "You have a subscription already. To change to the other one, cancel it and buy again when it has ended." : plan === "lifetime" && !offer ? "Lifetime cannot be bought right now. Write to the owner of this site." : ""
  if (no) return page(app, title, status, el("p", {}, no), el("a", { className: "primary", href: "/account" }, "Your account"))
  const { amount, credit } = offer ?? { amount: price, credit: 0 }, unit = isYearly(plan) ? "year" : "month"

  const names = new Intl.DisplayNames(["en"], { type: "region" }), countries = EU.map((c) => [c, names.of(c)!] as const).sort((a, b) => a[1].localeCompare(b[1], "en"))
  const select = el("select", { name: "country", autocomplete: "country", required: true }, el("option", { value: "" }, "Choose your country"), ...countries.map(([value, text]) => el("option", { value }, text)), el("option", { value: "other" }, "My country is not listed"))
  select.value = typed.country
  const country = field(business ? "Country where you live, or where your business is" : "Country where you live", select, () => (select.value ? "" : "Choose your country."))
  const email = emailField(typed.email || has?.email, "The confirmation, receipts and everything about your plan go there. Nothing else.")
  const mail = el("dd", {}), abroad = el("p", { className: "heed", role: "status" }), button = el("button", { type: "submit", className: "primary order" }, "Order with obligation to pay")
  const rows: [string, string | HTMLElement][] = [["Plan", planName(plan)], ["You get", `${business ? "You may sell what you make here, and use it in your business. " : ""}As many minis in your gallery as you want`], ["Billing", plan === "lifetime" ? "Once, nothing renews" : `Now, and then every ${unit} until you cancel`]]
  const ends = !has ? [] : has.plan === "lifetime" ? ["Your lifetime plan waits while this subscription runs, and goes on when it ends."] : ["Your subscription so far ends once this is paid. Nothing is charged for it any more."]
  const rules = plan === "lifetime" ? [LIFETIME, ...ends]
    : [...ends, `It renews for another ${unit} ${credit ? `for ${euro(price)}` : "at the same price"} until you cancel.${isYearly(plan) ? ` We remind you by email ${REMIND_DAYS} days ahead.` : ""}`, "You can cancel at any time. It then ends when the paid period is over.", "Your card is saved at SumUp for the renewals."]
  const sum = el("section", { className: "sum", "aria-labelledby": "sum" }, el("h2", { id: "sum" }, "Your order"),
    el("p", { className: "total" }, credit && plan !== "lifetime" ? `${euro(amount)} now, then ${euro(price)}${every(plan)}` : `${euro(amount)}${every(plan)}`),
    el("dl", { className: "facts" }, ...rows.map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v))), ...(credit ? [el("div", {}, el("dt", {}, "Taken off"), el("dd", {}, `${euro(credit)} of ${euro(price)}, for the days left in your subscription`))] : []), el("div", {}, el("dt", {}, "Email address"), mail)),
    el("ul", {}, ...rules.map((r) => el("li", {}, r)), el("li", {}, `You can withdraw within ${WITHDRAW_DAYS} days and get everything back.`), el("li", {}, `Total price. ${NO_VAT}`)),
    el("p", {}, link("/terms", "Terms"), " · ", business && link("/terms#commercial", "What commercial use means"), business && " · ", link("/terms#withdrawal", "Withdrawal notice")), button)
  const show = () => {
    const out = select.value === "other"
    abroad.textContent = out ? "Paid plans are not available in your country yet. You can go on using Gridlings for free, nothing changes for you." : ""
    abroad.hidden = !out
    email.box.hidden = sum.hidden = out
    mail.textContent = email.input.value.trim() || "Not entered yet"
    Object.assign(typed, { country: select.value, email: email.input.value })
  }
  const f = el("form", { className: "paper", noValidate: true, "aria-label": title, oninput: show, onchange: show }, country.box, abroad, email.box, sum, status)
  f.addEventListener("submit", press(button, status, async () => {
    if (select.value === "other" || !allRight([country, email])) return
    const made = await ask<Order>("POST", "/api/orders", { plan, country: select.value, email: email.input.value.trim(), amount })
    // So that reloading the page, or coming back from the bank, goes on with this order.
    history.replaceState(null, "", `/checkout?order=${made.id}`)
    follow(app, made, true)
  }))
  show()
  page(app, title, f, other)
}

/** Shows how an order stands, and keeps asking until that is certain. */
function follow(app: HTMLElement, first: Order, focus = false) {
  const retry = `/checkout?plan=${first.plan}`, again = async () => {
    // Without loading the page again, so what was typed is still there. The one form can only be used once.
    history.replaceState(null, "", retry)
    typed.email ||= first.email
    try {
      const [s, info] = await Promise.all([site(), ask<PlanInfo>("GET", "/api/plan")]), price = s!.shop!.prices[first.plan]
      if (!price) throw new Error("not on sale any more")
      form(app, price, first.plan, info, el("p", { role: "status", className: "status" }))
      app.querySelector("h1")!.focus()
    } catch { location.href = retry }
  }
  const failed = (title: string, text: string) => [title, el("p", {}, text), el("button", { type: "button", className: "primary", onclick: () => void again() }, "Try again")] as const
  run(app, first, focus, () => ask<Order>("POST", `/api/orders/${first.id}/check`), (o) => {
    switch (o.state) {
      case "active": return ["Your plan is active", el("p", {}, `Thank you. ${o.plan === "commercial" ? "You may now sell what you make here, and use it in your business. " : ""}All your minis are unlimited now, for as long as your plan runs. We are sending the confirmation${o.email ? ` to ${o.email}` : ""}.`),
        el("dl", { className: "facts" }, ...[["Contract number", o.id], ["Plan", planName(o.plan)], ["Paid", euro(o.amount)]].map(([k, v]) => el("div", {}, el("dt", {}, k!), el("dd", {}, v!)))),
        el("div", { className: "tools-row" }, el("a", { className: "primary", href: "/gallery" }, "Your gallery"), el("a", { className: "secondary", href: "/account" }, "Your account"))]
      case "unsaved": return failed("Your card was not saved", "Nothing was charged. A subscription needs a saved card: “Save for future payments” must be on in the form.")
      case "failed": return failed("The payment did not go through", "Nothing was charged. Your bank declined it, or it was cancelled. Try again, maybe with another card.")
      case "over": return failed("This order is closed", "It was not finished in time, or you started another one. Nothing was charged.")
      case "ended": return ["This plan has ended", el("p", {}, "Your receipts and what was paid back are on your account page."), el("a", { className: "primary", href: "/account" }, "Your account"), el("a", { href: "/pricing" }, "See the plans")]
      case "refunded": return ["You get this payment back", el("p", {}, "It does not count, because you had a plan already when it arrived, or because the order was closed. We are giving back all of it, to the means of payment you used. This can take a few days."), el("a", { className: "primary", href: "/account" }, "Your account")]
      default: return null
    }
  })
}

async function anotherCard(app: HTMLElement, title: string, returned: boolean) {
  const { contract } = await ask<PlanInfo>("GET", "/api/plan"), due = contract?.next?.failed ? euro(contract.next.amount) : ""
  const check = () => ask<Order>("POST", "/api/plan/card/check"), go = (first: Order, focus = false) => run(app, first, focus, check, (o) => {
    if (o.state === "active") return ["Your new card is saved", el("p", {}, `${due ? `We are charging the ${due} that is due to this card now.` : "From now on we charge this one."} The old one is being removed at SumUp.`), el("a", { className: "primary", href: "/account" }, "Your account")]
    if (o.state === "unsaved" || o.state === "over") return ["The card was not saved", el("p", {}, "Your card so far stays. “Save for future payments” must be on in the form."), el("a", { className: "primary", href: "/checkout?card" }, "Try again"), el("a", { href: "/account" }, "Your account")]
    return null
  }, due ? `Saving the card charges nothing. Right after it, we charge the ${due} that is due.` : "Nothing is charged now.")
  if (returned) return go(await check())
  if (!contract?.next) return page(app, title, el("p", {}, "You have no subscription that renews, so you need no other card."), el("a", { className: "primary", href: "/account" }, "Your account"))
  const status = el("p", { role: "status", className: "status" }), button: HTMLButtonElement = el("button", { type: "button", className: "primary" }, "Enter another card")
  button.onclick = press(button, status, async () => go(await ask<Order>("POST", "/api/plan/card"), true))
  page(app, title, el("p", {}, "Your subscription is charged to the card that is saved at SumUp. You can save another one instead. ", due ? `Your last payment did not go through. As soon as the new card is saved, we charge the ${due} that is due to it.` : "Nothing is charged for this."), status, el("div", { className: "tools-row" }, button, el("a", { href: "/account" }, "Your account")))
}

const UNSURE = "We cannot ask SumUp right now whether you have paid already. If you have, wait here: this page goes on by itself."
type Ending = readonly [string, ...HTMLElement[]] | null
function run(app: HTMLElement, first: Order, focus: boolean, check: () => Promise<Order>, ending: (o: Order) => Ending, about?: string) {
  const began = Date.now(), said = el("p", { role: "status", className: "status" })
  let shown = "", widget: ReturnType<Widget["mount"]> | undefined, timer = 0, asking = false, sent = false, over = false, trouble = false

  const show = (title: string, focused: boolean, ...kids: (Node | string | false)[]) => {
    try { widget?.unmount?.() } catch { /* it is gone with the page anyway */ }
    widget = undefined
    page(app, title, el("div", { className: "paper pay" }, ...kids))
    if (focused) { app.querySelector("h1")!.focus(); scrollTo(0, 0) }
  }
  const doubt = (o: Order) => {
    if (o.unsure) said.textContent ||= UNSURE
    else if (said.textContent === UNSURE) said.textContent = ""
  }
  const draw = (o: Order, focused: boolean) => {
    // The form must not start again while somebody types in it.
    const what = `${o.state} ${o.form?.checkout ?? o.step?.url ?? ""}`
    if (what === shown) return doubt(o)
    shown = what
    const end = ending(o)
    if (end) { over = true; clearTimeout(timer); const [title, ...kids] = end; return show(title, focused, ...kids) }
    said.textContent = ""
    if (o.form) { doubt(o); return void pay(o, focused) }
    if (o.step) {
      const { url, method, fields } = o.step
      return show("One more step at your bank", focused, el("p", {}, "Your card is saved. Your bank wants you to confirm the first payment. You come back here afterwards."),
        el("form", { action: url, method }, ...Object.entries(fields).map(([name, value]) => el("input", { type: "hidden", name, value })), el("button", { type: "submit", className: "primary" }, "Continue to your bank")), said)
    }
    show("Your payment is still being checked", focused, el("p", { role: "status" }, "This usually takes a few seconds. This page updates itself. You can also close it: your plan starts as soon as the payment has arrived, and we write to you then. If it does not arrive, nothing is charged."), said)
  }
  async function pay(o: Order, focused: boolean) {
    const saves = o.state === "save", box = el("div", { id: "sumup-card" })
    show(saves ? "Save your card" : "Pay", focused,
      saves ? el("p", { className: "heed" }, "“Save for future payments” must be on in this form. Without a saved card there can be no subscription.") : false,
      saves ? el("p", {}, about ?? `Saving the card charges nothing. Right after it, we charge the first ${euro(o.amount)}. Your bank may ask you twice to confirm.`) : el("p", {}, `You pay ${euro(o.amount)}, once.`),
      said, box, el("p", { className: "about" }, "This form is from SumUp, who handles the payment. Your card details go straight there."))
    try {
      await load(o.form!.script)
      if (!box.isConnected) return
      widget = window.SumUpCard!.mount({ id: "sumup-card", checkoutId: o.form!.checkout, locale: "en-GB", onResponse: (type: string) => {
        // Only our own server knows what came of it. This just tells when to ask.
        if (type === "invalid") return
        if (type === "auth-screen") { sent = true; said.textContent = "Confirm it with your bank." }
        else if (type === "sent") { sent = true; said.textContent = "Checking…" }
        else if (type === "success") { sent = true; said.textContent = "Checking…"; void look() }
        else { said.textContent = "That did not work. Check what you entered, or use another card. We are checking that nothing was charged."; void look() }
      } })
    } catch {
      box.hidden = true
      // Whoever has paid already must not hear that nothing was charged.
      said.replaceChildren(o.unsure ? "We cannot reach SumUp right now. If you have paid already, do not pay again. Wait here: this page goes on by itself. " : "The payment form could not be loaded. Your browser or an extension may block it. ", el("button", { type: "button", className: "secondary", onclick: () => location.reload() }, "Try again"))
    }
  }
  async function look() {
    if (asking || over || !app.querySelector(".pay")) return
    clearTimeout(timer)
    asking = true
    try {
      const o = await check()
      if (trouble) { trouble = false; said.textContent = sent && o.form ? "Checking…" : "" }
      draw(o, true)
    } catch (e) { if (shown.startsWith("checking") || sent) { trouble = true; said.textContent = (e as Error).message } }
    asking = false
    later()
  }
  const later = () => {
    clearTimeout(timer)
    // Often while something is on its way, and less and less often after that.
    if (!over) timer = window.setTimeout(look, (shown.startsWith("checking") || sent ? 2000 : 10_000) + Math.min(28_000, (Date.now() - began) / 20))
  }
  draw(first, focus)
  later()
}
