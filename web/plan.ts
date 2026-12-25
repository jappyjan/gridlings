// The part of the account page about the plan somebody bought. Nothing of it is there for anybody else.
import { euro, every, planName, type Contract, type PlanInfo } from "../shared/plans.ts"
import { el } from "./dom.ts"
import type { Site } from "../shared/protocol.ts"
import { afterwards as limits, emailField, press, priced } from "./shop.ts"
import { ask, confirm, download, onDate, TROUBLE } from "./site.ts"

export const loadPlan = () => ask<PlanInfo>("GET", "/api/plan")
/** A link, so that it can also be opened or saved in the browser's own way. Clicked, it says why if there is no file. */
const file = (status: HTMLElement, href: string, text: string, label: string) => {
  const a = el("a", { href, download: "", "aria-label": label }, text)
  const get = press(a, status, async () => {
    const r = await fetch(href).catch(() => null), data = r?.ok ? await r.blob().catch(() => null) : null
    if (data) return download(data, /filename="([^"]+)"/.exec(r!.headers.get("content-disposition") ?? "")?.[1] ?? "gridlings.pdf", "application/pdf")
    if (!r || r.ok) throw new Error("The download failed. Check your connection and try again.")
    const answer = await r.json().catch(() => null)
    throw new Error(typeof answer?.error === "string" ? answer.error : TROUBLE)
  })
  a.onclick = (e) => { if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) void get(e) }
  return a
}

/** Lifetime that goes on once the plan for commercial use has ended */
const waiting = (i: PlanInfo) => i.ended.some((e) => e.waits)
/** What the end of the account means for a plan, for the question before it. */
export const whenDeleted = (i: PlanInfo | null): string => !i?.contract ? "" : `Your paid plan ends at once and cannot be restored.${i.contract.plan === "lifetime" || waiting(i) ? " You lose lifetime." : " Your saved card is removed."} ${
  i.whenDeleted ? (i.contract.withdrawUntil ? `This counts as a withdrawal: you get back ${euro(i.whenDeleted)}.` : `You get back ${euro(i.whenDeleted)} for the days that are left.`) : "Nothing is paid back."} Save your receipts first.`

const history = (status: HTMLElement, c: Contract) => c.payments.length > 0 && el("table", { className: "payments", "aria-label": `Payments for ${c.id}` },
  el("thead", {}, el("tr", {}, ...["Date", "For", "Amount", "Receipt"].map((t) => el("th", { scope: "col" }, t)))),
  el("tbody", {}, ...c.payments.map((p) => el("tr", {}, el("td", {}, onDate(p.at)), el("td", {}, p.twice ? "Paid twice" : `${planName(c.plan)}${p.from && p.until ? `, ${onDate(p.from)} to ${onDate(p.until)}` : ""}`),
    el("td", { className: "amount" }, euro(p.amount), p.refunded > (p.onItsWay ?? 0) && el("div", {}, `${euro(p.refunded - (p.onItsWay ?? 0))} refunded`), !!p.onItsWay && el("div", {}, `${euro(p.onItsWay)} on its way back`)),
    el("td", {}, file(status, `/api/plan/receipt/${p.id}`, "Download PDF", `Download PDF: the receipt of ${onDate(p.at)}, ${euro(p.amount)}`))))))

/** `act` runs what a button does and shows what goes wrong, `again` shows the page anew and says something. */
export function planSection(info: PlanInfo, terms: Site["terms"], status: HTMLElement, again: (text: string) => Promise<void>): HTMLElement | null {
  const c = info.contract, ended = info.ended.filter((e) => e.payments.length)
  if (!c && !ended.length) return null
  const button = (text: string, title: string, yes: string, body: string[], path: string, done: (answer: any) => string, sent: object = {}) => {
    const b: HTMLButtonElement = el("button", { type: "button", className: "secondary" }, text)
    b.onclick = press(b, status, async () => {
      if (await confirm(title, { yes, no: c?.plan === "lifetime" ? "Keep lifetime" : "Keep subscription" }, ...body.map((t) => el("p", {}, t)))) await again(done(await ask("POST", path, sent)))
    })
    return b
  }
  const fact = (k: string, ...v: (Node | string | false)[]) => el("div", {}, el("dt", {}, k), el("dd", {}, ...v))
  const kids: (Node | false | undefined)[] = [], after = info.granted ? "" : waiting(info) ? "Your lifetime plan then goes on, so all your minis stay. It is for private use." : limits(terms), left = after ? [after] : []
  if (c) {
    const renews = !!c.next, change: HTMLButtonElement = el("button", { type: "button", className: "quiet", "aria-expanded": "false" }, "Change")
    const address = emailField(c.email), save = el("button", { type: "submit", className: "secondary" }, "Save address")
    const edit = el("form", { className: "acts", hidden: true, noValidate: true, "aria-label": "Change your email address" }, address.box, save)
    edit.addEventListener("submit", press(save, status, async () => {
      if (!address.check()) return address.input.focus()
      const { email } = await ask<{ email: string }>("POST", "/api/plan/email", { email: address.input.value.trim() })
      await again(`Mail about your plan goes to ${email} now.`)
    }))
    change.style.color = "inherit"
    change.onclick = () => { edit.hidden = !edit.hidden; change.ariaExpanded = String(!edit.hidden); if (!edit.hidden) address.input.focus() }
    kids.push(
      el("dl", { className: "facts" },
        fact("Plan", c.plan === "lifetime" ? "Lifetime" : priced(c.plan, c.price)),
        c.next && fact(c.next.failed ? "Next try" : "Next charge", `${euro(c.next.amount)} on ${onDate(c.next.at)}`),
        !!c.endsAt && fact("Ends on", onDate(c.endsAt)),
        fact("Contract number", el("code", {}, c.id)),
        fact("Email address", c.email, " ", change)),
      edit,
      c.next?.failed && el("p", { className: "urgent" }, "The last charge did not go through. Your plan goes on for now. If your card has changed, save the new one. We then charge it at once."),
      !!c.wanted && el("p", {}, `You cancelled for ${onDate(c.wanted)}. It renews until that day is covered, and ends when that period is over. If you cancel again, it ends when the period you have paid for now is over.`),
      !!c.endsAt && el("p", {}, `Nothing is charged any more. ${after} You can buy ${c.plan === "commercial" ? "a plan again once this one has ended." : "a plan again once this one has ended, or lifetime at any time."}`),
      c.plan === "lifetime" && el("p", {}, "Your minis stay for as long as Gridlings is operated. Nothing renews."),
      c.plan === "commercial" && el("p", {}, "You may sell what you make here, and use it in your business. ", el("a", { href: "/terms#commercial" }, "More about commercial use")),
      el("div", { className: "acts" },
        renews && button("Cancel subscription", "Cancel your subscription?", "Cancel subscription", [c.next!.due ? "The period you have paid for is over, so your subscription ends at once. You owe nothing." : `It ends on ${onDate(c.next!.at)}, when the period you have paid for is over. Until then everything stays as it is.`, "Nothing is charged any more, and your saved card is removed at SumUp.", ...left], "/api/plan/cancel", (a: { endsAt: number }) => `Your subscription is cancelled ${a.endsAt > Date.now() ? `and ends on ${onDate(a.endsAt)}` : "and has ended"}. We are sending a confirmation.`),
        c.endNow !== undefined && c.endNow > 0 && button(`End now and get ${euro(c.endNow)} back`, "End your subscription now?", "End now", [`It ends at once. You get back ${euro(c.endNow)} for the days that are left, to the means of payment you used.`, ...left], "/api/plan/end-now", (a: { refund: number }) => `Your subscription has ended. You get back ${euro(a.refund)}.`),
        !!c.withdrawUntil && button("Withdraw and get everything back", "Withdraw from the contract?", "Confirm withdrawal", [`You can do this until ${onDate(c.withdrawUntil)}. Your plan ends at once, and you get back everything you paid for it, to the means of payment you used.`, ...(info.restores ? [`Your subscription then goes on until ${onDate(info.restores)}, for the days that were left. It does not renew.`]
          : info.granted ? [] : waiting(info) ? [after] : [`The usual free limits apply again. Minis that are over them are read-only, and are deleted ${terms.lockedDays} days later at the earliest.`])], "/api/plan/withdraw", (a: { refund: number }) => `You have withdrawn from the contract and get back ${euro(a.refund)}. We are sending a confirmation.`, { contract: c.id }),
        renews && el("a", { className: "secondary", href: "/checkout?card" }, "Use another card"),
        c.plan !== "lifetime" && info.lifetime && el("a", { className: "secondary", href: "/checkout?plan=lifetime" }, `Buy lifetime for ${euro(info.lifetime.amount)}`),
        info.commercial && el("a", { className: "secondary", href: "/checkout?plan=commercial" }, `Add commercial use for ${euro(info.commercial.amount)}${info.commercial.credit ? "" : every("commercial")}`)),
      el("h3", {}, "Payments"), history(status, c) || el("p", {}, "None yet."),
      el("p", {}, file(status, `/api/plan/contract/${c.id}`, "Download the contract (PDF)", `Download the contract (PDF) ${c.id}, with the terms and the withdrawal notice`), ", with the terms and the withdrawal notice."))
  }
  if (ended.length) kids.push(el("h3", {}, waiting(info) ? "Your other plans" : "Earlier plans"), ...ended.flatMap((e) => [el("p", {}, `${planName(e.plan)}, ${euro(e.price)}${every(e.plan)}, ${e.id}. ${e.waits ? "It waits, and goes on when your subscription for commercial use ends. " : ""}`, file(status, `/api/plan/contract/${e.id}`, "Download the contract (PDF)", `Download the contract (PDF) ${e.id}`)), history(status, e) as HTMLElement]))
  return el("section", { className: "plan", "aria-labelledby": "plan" }, el("h2", { id: "plan" }, "Your plan"), ...kids.filter((k): k is Node => !!k))
}
