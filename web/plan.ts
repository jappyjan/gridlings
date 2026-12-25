// The part of the account page about the plan somebody bought. Nothing of it is there for anybody else.
import type { Contract, PlanInfo, Prices } from "../shared/plans.ts"
import { t } from "../shared/say.ts"
import { el } from "./dom.ts"
import type { Site } from "../shared/protocol.ts"
import { download } from "./file.ts"
import { afterwards as limits, draft, emailField, fillIn, money, planName, press, priced, priceOf, values } from "./shop.ts"
import { ask, confirm, days, onDate, serverSays } from "./site.ts"

export const loadPlan = () => ask<PlanInfo>("GET", "/api/plan")
/** A link, so that it can also be opened or saved in the browser's own way. Clicked, it says why if there is no file. */
const file = (status: HTMLElement, href: string, text: string, label: string) => {
  const a = el("a", { href, download: "", "aria-label": label }, text)
  const get = press(a, status, async () => {
    status.textContent = t("get.making")
    const r = await fetch(href).catch(() => null), data = r?.ok ? await r.blob().catch(() => null) : null
    if (data) { status.textContent = ""; return download(data, /filename="([^"]+)"/.exec(r!.headers.get("content-disposition") ?? "")?.[1] ?? "gridlings.pdf", "application/pdf") }
    if (!r || r.ok) throw new Error(t("get.failed"))
    throw new Error(serverSays(await r.json().catch(() => null)) || t("no.trouble"))
  })
  a.onclick = (e) => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) void get(e) }
  return a
}

/** Lifetime that goes on once the plan for commercial use has ended */
const waiting = (i: PlanInfo) => i.ended.some((e) => e.waits)
/** What the end of the account means for a plan, for the question before it. */
export const whenDeleted = (i: PlanInfo | null): string => !i?.contract ? (i?.ended.some((e) => e.payments.length) ? t("plan.lostReceipts") : "") : [t(i.contract.plan === "lifetime" || waiting(i) ? "plan.lostLifetime" : "plan.lostCard"),
  i.whenDeleted ? t(i.contract.withdrawUntil ? "plan.lostAll" : "plan.lostDays", { price: money(i.whenDeleted) }) : t("plan.lostNothing"), t("plan.lostReceipts")].join(" ")

const history = (status: HTMLElement, c: Contract) => c.payments.length > 0 && el("table", { className: "payments", "aria-label": t("plan.paymentsFor", { id: c.id }) },
  el("thead", {}, el("tr", {}, ...(["plan.date", "plan.for", "plan.amount", "plan.receipt"] as const).map((x) => el("th", { scope: "col" }, t(x))))),
  el("tbody", {}, ...c.payments.map((p) => el("tr", {}, el("td", {}, onDate(p.at)), el("td", {}, p.twice ? t("plan.paidTwice") : p.from && p.until ? t("plan.fromTo", { plan: planName(c.plan), from: onDate(p.from), until: onDate(p.until) }) : planName(c.plan)),
    el("td", { className: "amount" }, money(p.amount), p.refunded > (p.onItsWay ?? 0) && el("div", {}, t("plan.refunded", { price: money(p.refunded - (p.onItsWay ?? 0)) })), !!p.onItsWay && el("div", {}, t("plan.onItsWay", { price: money(p.onItsWay!) }))),
    el("td", {}, file(status, `/api/plan/receipt/${p.id}`, t("plan.download"), t("plan.downloadReceipt", { date: onDate(p.at), price: money(p.amount) })))))))

/** `act` runs what a button does and shows what goes wrong, `again` shows the page anew and says something. */
export function planSection(info: PlanInfo, terms: Site["terms"], sold: Prices, status: HTMLElement, again: (text: string) => Promise<void>): HTMLElement | null {
  const c = info.contract, ended = info.ended.filter((e) => e.payments.length)
  if (!c && !ended.length) return null
  const button = (text: string, title: string, yes: string, body: string[], path: string, done: (answer: any) => string, sent: object = {}) => {
    const b: HTMLButtonElement = el("button", { type: "button", className: "secondary" }, text)
    b.onclick = press(b, status, async () => {
      if (await confirm(title, { yes, no: t(c?.plan === "lifetime" ? "plan.keepLifetime" : "plan.keep") }, ...body.map((x) => el("p", {}, x)))) await again(done(await ask("POST", path, sent)))
    })
    return b
  }
  const fact = (k: string, ...v: (Node | string | false)[]) => el("div", {}, el("dt", {}, k), el("dd", {}, ...v))
  const kids: (Node | false | undefined)[] = [], after = info.granted ? "" : waiting(info) ? t("plan.afterLifetime") : limits(terms), left = after ? [after] : []
  if (c) {
    const renews = !!c.next, change: HTMLButtonElement = el("button", { type: "button", className: "quiet", "aria-expanded": "false" }, t("plan.change"))
    const address = emailField(c.email), save = el("button", { type: "submit", className: "secondary" }, t("plan.saveEmail"))
    const edit = el("form", { className: "acts", hidden: true, noValidate: true, "aria-label": t("plan.changeEmail") }, address.box, save)
    edit.addEventListener("submit", press(save, status, async () => {
      if (!address.check()) return address.input.focus()
      const { email } = await ask<{ email: string }>("POST", "/api/plan/email", { email: address.input.value.trim() })
      await again(t("plan.emailSaved", { email }))
    }))
    const typed = draft.take<Record<string, string>>()
    if (typed?.email !== undefined) { fillIn(edit, typed); edit.hidden = false; change.ariaExpanded = "true" }
    draft.keep(() => (edit.hidden ? {} : values(edit)))
    change.style.color = "inherit"
    change.onclick = () => { edit.hidden = !edit.hidden; change.ariaExpanded = String(!edit.hidden); if (!edit.hidden) address.input.focus() }
    kids.push(
      el("dl", { className: "facts" },
        fact(t("shop.plan"), c.plan === "lifetime" ? planName(c.plan) : priced(c.plan, c.price)),
        c.next && fact(t(c.next.failed ? "plan.nextTry" : "plan.nextCharge"), t("plan.on", { price: money(c.next.amount), date: onDate(c.next.at) })),
        !!c.endsAt && fact(t("plan.endsOn"), onDate(c.endsAt)),
        fact(t("shop.number"), el("code", {}, c.id)),
        fact(t("shop.email"), c.email, " ", change)),
      edit,
      c.next?.failed && el("p", { className: "urgent" }, t("plan.declined")),
      !!c.wanted && el("p", {}, t("plan.wanted", { date: onDate(c.wanted!) })),
      !!c.endsAt && el("p", {}, [t("plan.nothingMore", { date: onDate(c.endsAt!) }), ...left, ...(sold.month || sold.year || sold.commercial ? [t("plan.buyAgain")] : []), ...(info.lifetime ? [t("plan.lifetimeAnytime")] : [])].join(" ")),
      c.plan === "lifetime" && el("p", {}, t("plan.lifetimeStays")),
      c.plan === "commercial" && el("p", {}, t("plan.maySell"), " ", el("a", { href: "/terms#commercial" }, t("plan.moreCommercial"))),
      el("div", { className: "acts" },
        renews && button(t("plan.cancel"), t("plan.cancelAsk"), t("plan.cancel"), [c.next!.due ? t("plan.cancelNow") : t("plan.cancelOn", { date: onDate(c.next!.at) }), t("plan.cancelCard"), ...left], "/api/plan/cancel", (a: { endsAt: number }) => a.endsAt > Date.now() ? t("plan.cancelled", { date: onDate(a.endsAt) }) : t("plan.cancelledNow")),
        c.endNow !== undefined && c.endNow > 0 && button(t("plan.end", { price: money(c.endNow) }), t("plan.endAsk"), t("plan.endYes"), [t("plan.endWhy", { price: money(c.endNow) }), ...left], "/api/plan/end-now", (a: { refund: number }) => t("plan.ended", { price: money(a.refund) })),
        !!c.withdrawUntil && button(t("plan.withdraw"), t("plan.withdrawAsk"), t("back.button"), [t("plan.withdrawWhy", { date: onDate(c.withdrawUntil) }), ...(info.restores ? [t("plan.withdrawRestores", { date: onDate(info.restores) })]
          : info.granted ? [] : waiting(info) ? [after] : [t("plan.withdrawLimits", { locked: days(terms.lockedDays) })])], "/api/plan/withdraw", (a: { refund: number }) => t("plan.withdrawn", { price: money(a.refund) }), { contract: c.id }),
        renews && el("a", { className: "secondary", href: "/checkout?card" }, t("card.title")),
        c.plan !== "lifetime" && info.lifetime && el("a", { className: "secondary", href: "/checkout?plan=lifetime" }, t("plan.buyLifetime", { price: money(info.lifetime.amount) })),
        info.commercial && el("a", { className: "secondary", href: "/checkout?plan=commercial" }, t("plan.addCommercial", { price: info.commercial.credit ? money(info.commercial.amount) : priceOf("commercial", info.commercial.amount) }))),
      el("h3", {}, t("plan.payments")), history(status, c) || el("p", {}, t("plan.noPayments")),
      el("p", {}, file(status, `/api/plan/contract/${c.id}`, t("plan.contract"), `${t("plan.contractOf", { id: c.id })}, ${t("plan.contractWith")}`), `, ${t("plan.contractWith")}.`))
  }
  if (ended.length) kids.push(el("h3", {}, t(waiting(info) ? "plan.others" : "plan.earlier")), ...ended.flatMap((e) => [el("p", {}, `${priced(e.plan, e.price)}, ${e.id}. ${e.waits ? `${t("plan.waits")} ` : ""}`, file(status, `/api/plan/contract/${e.id}`, t("plan.contract"), t("plan.contractOf", { id: e.id }))), history(status, e) as HTMLElement]))
  return el("section", { className: "plan", "aria-labelledby": "plan" }, el("h2", { id: "plan" }, t("plan.yours")), ...kids.filter((k): k is Node => !!k))
}
