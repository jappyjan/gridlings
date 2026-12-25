// Buying a plan, or saving another card. The only page that loads the form of the payment provider: it comes from
// their server, into its own box, and card details never reach ours. What was paid is only ever told by our server.
import { EU, isPlan, isYearly, REMIND_DAYS, WITHDRAW_DAYS, type Order, type Plan, type PlanInfo } from "../shared/plans.ts"
import { spoken, t } from "../shared/say.ts"
import { el } from "./dom.ts"
import { notIn } from "./gallery.ts"
import { allRight, closed, draft, emailField, field, money, planName, press, priceOf } from "./shop.ts"
import { ask, cameBack, days, onDate, page, sayNow, site } from "./site.ts"

type Widget = { mount(o: Record<string, unknown>): { unmount?(): void } }
declare global { interface Window { SumUpCard?: Widget } }
/** What the form of the provider calls our languages */
const LOCALES = { en: "en-GB", de: "de-DE", fr: "fr-FR", es: "es-ES" }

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
  const q = new URLSearchParams(location.search), told = cameBack(), changes = q.has("card"), title = changes ? t("card.title") : t("order.title")
  page(app, title, el("p", {}, t("shop.loading")))
  const s = await site()
  if (closed(app, title, s)) return
  const status = el("p", { role: "status", className: "status" }), order = q.get("order"), plan = q.get("plan")
  sayNow(status, told)
  const instead = notIn(s, changes ? "/checkout?card" : order ? `/checkout?order=${order}` : isPlan(plan) ? `/checkout?plan=${plan}` : "/pricing", t("order.signIn"))
  if (instead) return page(app, title, status, ...instead)
  const problem = (e: unknown) => page(app, title, el("p", { role: "alert" }, (e as Error).message), el("div", { className: "tools-row" }, el("button", { type: "button", className: "primary", onclick: () => location.reload() }, t("shop.again")), el("a", { href: "/account" }, t("link.account"))))
  try {
    if (changes) return await anotherCard(app, title, q.has("checkout_id"))
    if (order) return follow(app, await ask<Order>("POST", `/api/orders/${encodeURIComponent(order)}/check`))
    const info = await ask<PlanInfo>("GET", "/api/plan")
    if (!isPlan(plan) || !s!.shop!.prices[plan]) return location.replace("/pricing")
    form(app, s!.shop!.prices[plan]!, plan, info, status)
  } catch (e) { problem(e) }
}

/** What somebody typed, for another try on the same page */
const typed = { country: "", email: "", ...draft.take<{ country: string; email: string }>() }
// From the start, and also while somebody pays: they may come back to the form.
draft.keep(() => typed)

function form(app: HTMLElement, price: number, plan: Plan, info: PlanInfo, status: HTMLElement) {
  const title = t("order.title"), other = el("p", {}, el("a", { href: "/pricing" }, t("order.other")))
  // The two that somebody can also buy in place of a subscription, or besides lifetime
  const has = info.contract, business = plan === "commercial", offer = plan === "lifetime" || business ? info[plan] : undefined
  const no = has?.plan === "commercial" ? (business ? t("shopNo.same") : has.endsAt ? t("order.commercialEnds", { date: onDate(has.endsAt) }) : t("shopNo.commercial"))
    : business ? (offer ? "" : has?.plan === "lifetime" && has.withdrawUntil ? t("shopNo.withdrawFirst", { date: onDate(has.withdrawUntil + 86_400_000) }) : t("order.notNow"))
    : info.granted ? t("shop.unlimited") : has?.plan === "lifetime" ? t("shopNo.lifetime")
    : has?.endsAt && plan !== "lifetime" ? t("order.cancelled", { date: onDate(has.endsAt) }) + (info.lifetime ? ` ${t("plan.lifetimeAnytime")}` : "")
    : has && plan !== "lifetime" ? t("shopNo.subscription") : plan === "lifetime" && !offer ? t("order.notNow") : ""
  if (no) return page(app, title, status, el("p", {}, no), el("a", { className: "primary", href: "/account" }, t("link.account")))
  const { amount, credit } = offer ?? { amount: price, credit: 0 }

  const names = new Intl.DisplayNames([spoken()], { type: "region" }), countries = EU.map((c) => [c, names.of(c)!] as const).sort((a, b) => a[1].localeCompare(b[1], spoken()))
  const select = el("select", { name: "country", autocomplete: "country", required: true }, el("option", { value: "" }, t("order.choose")), ...countries.map(([value, text]) => el("option", { value }, text)), el("option", { value: "other" }, t("order.unlisted")))
  select.value = typed.country
  const country = field(t(business ? "order.countryBusiness" : "order.country"), select, () => (select.value ? "" : t("wrong.country")))
  const email = emailField(typed.email || has?.email, t("order.emailHint"))
  const mail = el("dd", {}), abroad = el("p", { className: "heed", role: "status" }), button = el("button", { type: "submit", className: "primary order" }, t("order.button"))
  const rows: [string, string | HTMLElement][] = [[t("shop.plan"), planName(plan)], [t("order.get"), `${business ? `${t("plan.maySell")} ` : ""}${t("order.many")}`], [t("order.billing"), t(plan === "lifetime" ? "order.billOnce" : isYearly(plan) ? "order.billYear" : "order.billMonth")]]
  const ends = !has ? [] : [t(has.plan === "lifetime" ? "order.waits" : "order.replaces")]
  const rules = plan === "lifetime" ? [t("plan.lifetimeMeans"), ...ends]
    : [...ends, credit ? t("order.renewsFor", { price: money(price), days: days(REMIND_DAYS) }) : isYearly(plan) ? t("order.renewsYear", { days: days(REMIND_DAYS) }) : t("order.renewsMonth"), t("order.cancelAny"), t("order.cardSaved")]
  const sum = el("section", { className: "sum", "aria-labelledby": "sum" }, el("h2", { id: "sum" }, t("order.sum")),
    el("p", { className: "total" }, credit && business ? t("order.nowThen", { price: money(amount), later: priceOf(plan, price) }) : priceOf(plan, amount)),
    el("dl", { className: "facts" }, ...rows.map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v))), ...(credit ? [el("div", {}, el("dt", {}, t("order.off")), el("dd", {}, t("order.offOf", { credit: money(credit), price: money(price) })))] : []), el("div", {}, el("dt", {}, t("shop.email")), mail)),
    el("ul", {}, ...rules.map((r) => el("li", {}, r)), el("li", {}, t("order.withdraw", { days: days(WITHDRAW_DAYS) })), el("li", {}, t("order.total", { noVat: t("plan.noVat") }))),
    el("p", {}, link("/terms", t("link.terms")), " · ", business && link("/terms#commercial", t("order.meaning")), business && " · ", link("/terms#withdrawal", t("order.notice"))), button)
  const show = () => {
    const out = select.value === "other"
    abroad.textContent = out ? t("order.abroad") : ""
    abroad.hidden = !out
    email.box.hidden = sum.hidden = out
    mail.textContent = email.input.value.trim() || t("order.noEmail")
    Object.assign(typed, { country: select.value, email: email.input.value })
  }
  const f = el("form", { className: "paper", noValidate: true, "aria-label": title, oninput: () => { status.textContent = ""; show() }, onchange: show }, country.box, abroad, email.box, sum, status)
  f.addEventListener("submit", press(button, status, async () => {
    if (select.value === "other" || !allRight([country, email])) return
    const made = await ask<Order>("POST", "/api/orders", { plan, country: select.value, email: email.input.value.trim(), amount, lang: spoken() })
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
  const failed = (title: string, text: string) => [title, el("p", {}, text), el("button", { type: "button", className: "primary", onclick: () => void again() }, t("shop.again"))] as const
  run(app, first, focus, () => ask<Order>("POST", `/api/orders/${first.id}/check`), (o) => {
    switch (o.state) {
      case "active": return [t("paid.title"), el("p", {}, o.email ? t("paid.textTo", { email: o.email }) : t("paid.text")), ...(o.plan === "commercial" ? [el("p", {}, t("paid.maySell"))] : []),
        el("dl", { className: "facts" }, ...[[t("shop.number"), o.id], [t("shop.plan"), planName(o.plan)], [t("paid.amount"), money(o.amount)]].map(([k, v]) => el("div", {}, el("dt", {}, k!), el("dd", {}, v!)))),
        el("div", { className: "tools-row" }, el("a", { className: "primary", href: "/gallery" }, t("link.gallery")), el("a", { className: "secondary", href: "/account" }, t("link.account")))]
      case "unsaved": return failed(t("unsaved.title"), t("unsaved.text"))
      case "failed": return failed(t("failed.title"), t("failed.text"))
      case "over": return failed(t("closed.title"), t("closed.text"))
      case "ended": return [t("ended.title"), el("p", {}, t("ended.text")), el("a", { className: "primary", href: "/account" }, t("link.account")), el("a", { href: "/pricing" }, t("plans.see"))]
      case "refunded": return [t("twice.title"), el("p", {}, t("twice.text")), el("a", { className: "primary", href: "/account" }, t("link.account"))]
      default: return null
    }
  })
}

async function anotherCard(app: HTMLElement, title: string, returned: boolean) {
  const { contract } = await ask<PlanInfo>("GET", "/api/plan"), due = contract?.next?.failed ? money(contract.next.amount) : ""
  const check = () => ask<Order>("POST", "/api/plan/card/check"), go = (first: Order, focus = false) => run(app, first, focus, check, (o) => {
    if (o.state === "active") return [t("card.saved"), el("p", {}, due ? t("card.savedDue", { price: due }) : t("card.savedText")), el("a", { className: "primary", href: "/account" }, t("link.account"))]
    if (o.state === "unsaved" || o.state === "over") return [t("card.unsaved"), el("p", {}, t("card.unsavedText")), el("a", { className: "primary", href: "/checkout?card" }, t("shop.again")), el("a", { href: "/account" }, t("link.account"))]
    return null
  }, due ? t("card.due", { price: due }) : t("card.nothing"))
  if (returned) return go(await check())
  if (!contract?.next) return page(app, title, el("p", {}, t("card.none")), el("a", { className: "primary", href: "/account" }, t("link.account")))
  const status = el("p", { role: "status", className: "status" }), button: HTMLButtonElement = el("button", { type: "button", className: "primary" }, t("card.enter"))
  button.onclick = press(button, status, async () => {
    const first = await ask<Order>("POST", "/api/plan/card")
    // So that the page goes on with this card if it is loaded again, also in another language.
    if (first.form) history.replaceState(null, "", `/checkout?card&checkout_id=${encodeURIComponent(first.form.checkout)}`)
    go(first, true)
  })
  page(app, title, el("p", {}, due ? t("card.whyDue", { price: due }) : t("card.why")), status, el("div", { className: "tools-row" }, button, el("a", { href: "/account" }, t("link.account"))))
}

type Ending = readonly [string, ...HTMLElement[]] | null
function run(app: HTMLElement, first: Order, focus: boolean, check: () => Promise<Order>, ending: (o: Order) => Ending, about?: string) {
  const UNSURE = t("pay.unsure"), began = Date.now(), said = el("p", { role: "status", className: "status" })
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
      return show(t("pay.bank"), focused, el("p", {}, t("pay.bankWhy")),
        el("form", { action: url, method }, ...Object.entries(fields).map(([name, value]) => el("input", { type: "hidden", name, value })), el("button", { type: "submit", className: "primary" }, t("pay.toBank"))), said)
    }
    show(t("pay.checking"), focused, el("p", { role: "status" }, t("pay.checkingWhy")), said)
  }
  async function pay(o: Order, focused: boolean) {
    const saves = o.state === "save", box = el("div", { id: "sumup-card" })
    show(t(saves ? "pay.save" : "pay.title"), focused,
      saves ? el("p", { className: "heed" }, t("pay.mustSave")) : false,
      saves ? el("p", {}, about ?? t("pay.saveFirst", { price: money(o.amount) })) : el("p", {}, t("pay.once", { price: money(o.amount) })),
      said, box, el("p", { className: "about" }, t("pay.form")))
    try {
      await load(o.form!.script)
      if (!box.isConnected) return
      widget = window.SumUpCard!.mount({ id: "sumup-card", checkoutId: o.form!.checkout, locale: LOCALES[spoken()], onResponse: (type: string) => {
        // Only our own server knows what came of it. This just tells when to ask.
        if (type === "invalid") return
        if (type === "auth-screen") { sent = true; said.textContent = t("pay.confirm") }
        else if (type === "sent") { sent = true; said.textContent = t("pay.asking") }
        else if (type === "success") { sent = true; said.textContent = t("pay.asking"); void look() }
        else { said.textContent = t("pay.wrong"); void look() }
      } })
    } catch {
      box.hidden = true
      // Whoever has paid already must not hear that nothing was charged.
      said.replaceChildren(`${t(o.unsure ? "pay.unsureForm" : "pay.blocked")} `, el("button", { type: "button", className: "secondary", onclick: () => location.reload() }, t("shop.again")))
    }
  }
  async function look() {
    if (asking || over || !app.querySelector(".pay")) return
    clearTimeout(timer)
    asking = true
    try {
      const o = await check()
      if (trouble) { trouble = false; said.textContent = sent && o.form ? t("pay.asking") : "" }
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
