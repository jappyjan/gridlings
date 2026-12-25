// The mails about paid plans. Plain text, one function each. Whatever somebody typed goes only to an address that belongs to the contract.
import { euro, every, planName, REMIND_DAYS, type Plan } from "../shared/plans.ts"
import { asText, LIFETIME, NO_VAT, terms } from "../shared/terms.ts"
import { TERMS, type Operator } from "./settings.ts"

export type Letter = { subject: string; body: string }
/** Who writes, and from which site */
export type From = { url: string; operator?: Operator }
export type Deal = { id: string; plan: Plan; price: number; credit: number }

const DAY = 86_400_000
const DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }), TIME = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" })
export const date = (at: number) => DATE.format(at)
export const time = (at: number) => `${TIME.format(at)} (UTC)`
export const euros = (cents: number) => `€${(cents / 100).toFixed(2)}`
const facts = (f: From) => ({ operator: f.operator, terms: { minis: TERMS.most, freeDays: TERMS.free / DAY, lockedDays: TERMS.locked / DAY } })
const letter = (f: From, subject: string, ...parts: (string | false | undefined | null)[]): Letter => ({
  subject: `Gridlings: ${subject}`,
  body: ["Hello,", ...parts.filter(Boolean), f.operator ? `${f.operator.name}\n${f.operator.address}\n${f.operator.contact}` : null].filter(Boolean).join("\n\n") + "\n",
})
const manage = (f: From) => `Your plan, your receipts and everything else about it: ${f.url}/account`
const stop = (f: From) => `Cancel at any time: ${f.url}/cancel`

export type Paid = { receipt: string; at: number; amount: number; tx: string | null; from: number | null; until: number | null }
export function receipt(f: From, d: Deal, p: Paid, refunded = 0): string {
  return [
    `RECEIPT ${p.receipt}`, "",
    ...(f.operator ? [`${f.operator.name}\n${f.operator.address}\n${f.operator.contact}`, ""] : []),
    `Paid on:         ${date(p.at)}`, `Contract number: ${d.id}`,
    `For:             Gridlings, ${planName(d.plan).toLowerCase()}${p.from && p.until ? `, ${date(p.from)} to ${date(p.until)}` : ""}`,
    ...(d.credit ? [`Price:           ${euros(d.price)}`, `Unused time of your subscription: -${euros(d.credit)}`] : []),
    `Total paid:      ${euros(p.amount)}`, ...(refunded ? [`Refunded:        ${euros(refunded)}`] : []),
    ...(p.tx ? [`Paid with SumUp, transaction ${p.tx}`] : []), "", NO_VAT,
  ].join("\n")
}

export function confirmed(f: From, d: Deal, p: Paid, email: string): Letter {
  const renews = d.plan === "lifetime" ? `It is paid once and does not renew. ${LIFETIME}`
    : `It renews for ${euro(d.price)}${every(d.plan)} until you cancel. The next charge is on ${date(p.until!)}. You can cancel at any time; the plan then runs until the end of the paid period.${d.plan === "year" ? ` We remind you ${REMIND_DAYS} days before it renews. From the second year on you can also end it at once, and get back the price of the days that are left.` : ""}`
  return letter(f, `your order ${d.id}`,
    "Thank you! Your payment has arrived and your plan is active. All your minis now stay for as long as it runs, and you can keep as many as you like.",
    [`Contract number: ${d.id}`, `Plan:            ${planName(d.plan)}, ${euro(d.price)}${every(d.plan)}`, `Ordered on:      ${date(p.at)}`, `Email address:   ${email}`].join("\n"),
    renews, NO_VAT, manage(f), d.plan !== "lifetime" && stop(f), `Withdraw within 14 days and get everything back: ${f.url}/withdraw`,
    "----------", receipt(f, d, p), "----------", "TERMS, WITHDRAWAL NOTICE AND FORM", asText(terms(facts(f))))
}
export const renewed = (f: From, d: Deal, p: Paid, ends: boolean) => letter(f, `receipt for ${d.id}`,
  `Your ${planName(d.plan).toLowerCase()} was renewed until ${date(p.until!)}.`, ends && "As you asked, it ends then and does not renew again.", !ends && `The next charge of ${euro(d.price)} is on ${date(p.until!)}.`,
  !ends && stop(f), d.plan === "year" && `You can also end it at once, and get back the price of the days that are left: ${f.url}/account`, "----------", receipt(f, d, p))
export const reminder = (f: From, d: Deal, until: number) => letter(f, "your yearly subscription renews soon",
  `Your yearly subscription ${d.id} renews on ${date(until)}. We then charge ${euro(d.price)} to your card for another year.`, "If you want that, you do not have to do anything.", `If not, cancel before then: ${f.url}/cancel`, manage(f))
export const declined = (f: From, d: Deal, again: number) => letter(f, "your payment did not go through",
  `We could not charge ${euro(d.price)} for your ${planName(d.plan).toLowerCase()} ${d.id}.`,
  `Your plan goes on for now. We try again on ${date(again)}. If the card has expired or was blocked, you can use another one: ${f.url}/account`,
  "If the last try fails too, the subscription ends. You then owe us nothing.", `If you do not want to go on, cancel here: ${f.url}/cancel`)

/** What becomes of the minis. `fresh`: they start over with their free time. */
function after(f: From, now: number, fresh: boolean, granted: boolean): string {
  if (granted) return "Your minis stay for as long as you want anyway, because the owner of this site lifted the limits for your account."
  const save = `To have them for longer, save them as files. “Save all as ZIP” in your gallery does it for all at once: ${f.url}/gallery`
  return fresh ? `All your minis can be changed until ${date(now + TERMS.free)}. Then they are read-only until ${date(now + TERMS.free + TERMS.locked)}, and after that they are deleted.\n\n${save}`
    : `The usual free limits apply again: a mini can be changed for ${TERMS.free / DAY} days from the day you kept it. Those that are over this time are read-only now. None of them is deleted before ${date(now + TERMS.locked)}.\n\n${save}`
}
export const cancelled = (f: From, d: Deal, at: number, ends: number, own = "") => letter(f, `your cancellation of ${d.id}`,
  `We received your cancellation on ${time(at)}.${own}`, `Your ${planName(d.plan).toLowerCase()} ends on ${time(ends)}. Until then everything stays as it is. Nothing is charged any more, and your saved card is being removed at SumUp.`, manage(f))
export const cancelledFor = (f: From, d: Deal, at: number, wanted: number, until: number, own = "") => letter(f, `your cancellation of ${d.id}`,
  `We received your cancellation for ${date(wanted)} on ${time(at)}.${own}`,
  `You asked for a day after the end of the period you have paid, ${date(until)}. So your subscription renews for ${euro(d.price)}${every(d.plan)} until that day is reached, and ends at the end of that period.`,
  `If you want it to end earlier, cancel again for the earliest day: ${f.url}/cancel`)
export const over = (f: From, d: Deal, now: number, why: "cancelled" | "unpaid" | "now", refund: number, granted: boolean) => letter(f, `your subscription ${d.id} has ended`,
  why === "unpaid" ? "We could not charge your card, also not in the last try. So your subscription has ended. You owe us nothing."
    : `Your ${planName(d.plan).toLowerCase()} has ended${why === "now" ? ", as you asked" : ""}. Nothing is charged any more.`,
  refund > 0 && `We are giving back ${euros(refund)} for the days that were left, to the card you paid with. This can take a few days.`,
  after(f, now, true, granted), `Your receipts stay on your account page: ${f.url}/account`)
export const withdrawn = (f: From, d: Deal, at: number, refund: number, restored: number | null, granted: boolean, own = "") => letter(f, `your withdrawal from ${d.id}`,
  `We received your withdrawal from contract ${d.id} on ${time(at)}.${own}`, `The contract has ended. We are giving back everything you paid for it, ${euros(refund)}, to the means of payment you used. This can take a few days.`,
  restored ? `Your subscription goes on until ${date(restored)}, for the days that were left when you bought lifetime. It does not renew.` : after(f, at, false, granted))
export const chargedBack = (f: From, d: Deal, now: number, granted: boolean) => letter(f, `your plan ${d.id} has ended`,
  "The payment for your plan was charged back by your bank, so the plan has ended.", after(f, now, false, granted), "If this was a mistake, please write to us.")
export const accountDeleted = (f: From, d: Deal, at: number, refund: number) => letter(f, `your plan ${d.id} has ended`,
  `You deleted your account on ${time(at)}, and your plan ${d.id} ended with it. Nothing is charged any more.`, refund > 0 && `We are giving back ${euros(refund)} to the means of payment you used. This can take a few days.`)
export const paidTwice = (f: From, d: Deal, refund: number) => letter(f, "you get a payment back",
  `We received a payment of ${euros(refund)} for ${d.id} that was not needed, for example because you had a plan already. We are giving all of it back to the means of payment you used. This can take a few days.`)
export const cardChanged = (f: From, d: Deal) => letter(f, "your new card", `From now on we charge your new card for ${d.id}. The old one is being removed at SumUp.`, "If this was not you, please write to us.")
export const newAddress = (f: From, d: Deal) => letter(f, "your email address was changed", `Mail about your plan ${d.id} goes to another address from now on. If this was not you, please write to us.`)

/** To whoever filled in a public form, whether or not there is such a contract. Nothing they typed is repeated. */
export const received = (f: From, what: "cancellation" | "withdrawal", at: number) => letter(f, `we received your ${what}`,
  `We received a ${what} with this email address on ${time(at)}.`, "The details do not lead to a contract that we can end automatically. Somebody looks at it and writes to you.", "If it was not you who sent it, you can ignore this mail.")
/** It is their contract, but nothing that can be done without looking at it. */
export const receivedFor = (f: From, d: Deal, what: "cancellation" | "withdrawal", at: number, about: string, own = "") => letter(f, `we received your ${what} of ${d.id}`,
  `We received your ${what} of contract ${d.id} on ${time(at)}.${own}`, about, manage(f))
