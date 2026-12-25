// The mails about paid plans. Plain text, one function each. Whatever somebody typed goes only to an address that belongs to the contract.
import { euro, every, isYearly, planName, REMIND_DAYS, WITHDRAW_DAYS, type Plan } from "../shared/plans.ts"
import { asText, LIFETIME, NO_VAT, terms } from "../shared/terms.ts"
import type { Agreement, Paper, Receipt } from "./papers.ts"
import { siteTerms, TERMS, type Operator } from "./settings.ts"
import { PROVIDERS, type Provider } from "./till.ts"

export type Letter = { subject: string; body: string }
/** Who writes, and from which site */
export type From = { url: string; operator?: Operator }
export type Deal = { id: string; provider: Provider; plan: Plan; price: number; credit: number }
/** Why the minis of somebody stay although a plan ends: the owner lifted the limits, or lifetime goes on */
export type Stays = "granted" | "lifetime" | undefined

const DAY = 86_400_000
// What counts for receipts and deadlines is the day where the seller is, and the shop is made for sellers in Germany.
const day = { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Berlin" } as const
const DATE = new Intl.DateTimeFormat("en-GB", day), TIME = new Intl.DateTimeFormat("en-GB", { ...day, hour: "2-digit", minute: "2-digit", timeZoneName: "short" })
export const date = (at: number) => DATE.format(at)
export const time = (at: number) => TIME.format(at)
export const euros = (cents: number) => `€${(cents / 100).toFixed(2)}`
const letter = (f: From, subject: string, ...parts: (string | false | undefined | null)[]): Letter => ({
  subject: `Gridlings: ${subject}`,
  body: ["Hello,", ...parts.filter(Boolean), f.operator ? `${f.operator.name}\n${f.operator.address}\n${f.operator.contact}` : null].filter(Boolean).join("\n\n") + "\n",
})
const manage = (f: From) => `Your plan, your receipts and everything else about it: ${f.url}/account`
const stop = (f: From) => `Cancel at any time: ${f.url}/cancel`

export type Paid = { receipt: string; at: number; amount: number; tx: string | null; from: number | null; until: number | null }
export function receipt(f: From, d: Deal, p: Paid, back: { amount: number; at: number }[] = [], onItsWay = 0): Receipt {
  return {
    kind: "receipt", number: p.receipt, what: `your receipt for ${euros(p.amount)}`, file: `gridlings-receipt-${p.receipt}.pdf`,
    seller: f.operator ? `${f.operator.name}\n${f.operator.address}\n${f.operator.contact}`.split("\n") : [],
    rows: [
      ["Issued on", date(p.at)], ["Paid on", date(p.at)], ["Contract number", d.id], ["For", `Gridlings, ${planName(d.plan).toLowerCase()}`],
      ...(p.from && p.until ? [["Period", `${date(p.from)} to ${date(p.until)}`] as [string, string]] : []),
      ...(p.tx ? [["Paid with", PROVIDERS[d.provider]], ["Transaction", p.tx]] as [string, string][] : []),
      ...(d.credit ? [["Price", euros(d.price)], ["Unused time of your subscription", `-${euros(d.credit)}`]] as [string, string][] : []),
    ],
    total: ["Total paid", euros(p.amount)],
    back: [...back.map((r) => [`Refunded on ${date(r.at)}`, euros(r.amount)]), ...(onItsWay ? [["Being refunded", euros(onItsWay)]] : [])] as [string, string][],
    notes: [NO_VAT],
  }
}
/** Stands in a mail until it goes out. Only then is it known which PDFs could be made. */
const FILES = "{{files}}", LINE = "----------", LEGAL = "TERMS, WITHDRAWAL NOTICE AND FORM"
type Named = Pick<Paper, "what">
const both = (all: Named[]) => all.map((p) => p.what).join(" and ")
export const withFiles = (body: string, site: string, made: Named[], missing: Named[]) => body.replace(`${FILES}\n\n`, () =>
  `${made.length ? `Attached as PDF: ${both(made)}.\n\n` : ""}${missing.length ? `You can download ${both(missing)} on your account page: ${site}/account\n\n` : ""}`)

/** What was agreed is kept as the text of the mail that confirmed it, so later terms and prices change nothing. This takes that text apart again, also from
 * the time when the receipt was part of it. */
export function agreement(id: string, confirmation: string): Agreement {
  const parts = confirmation.trim().split(`\n\n${LINE}\n\n`), order = parts[0]!.split("\n\n").filter((t) => t !== FILES), facts = order.findIndex((t) => t.startsWith("Contract number:"))
  const legal = parts.length > 1 ? parts.at(-1)! : "", text = legal.startsWith(LEGAL) ? legal.slice(LEGAL.length).trim() : legal
  const sections = text.split("\n\n\n").filter(Boolean).map((s) => { const [title = "", ...body] = s.split("\n\n"); return { title: `${title[0] ?? ""}${title.slice(1).toLowerCase()}`.replace("gridlings", "Gridlings"), body } })
  // Who sells comes first. At the end the same lines only sign the mail.
  const seller = sections[0]?.body.join("\n\n") ?? "", last = sections.at(-1)
  if (last && last !== sections[0] && seller && last.body.join("\n\n").endsWith(`\n\n${seller}`)) last.body = last.body.join("\n\n").slice(0, -seller.length - 2).split("\n\n")
  return {
    kind: "contract", number: id, what: "your contract", file: `gridlings-contract-${id}.pdf`, seller: seller.split("\n"),
    rows: (order[facts] ?? "").split("\n").filter(Boolean).map((l): [string, string] => { const i = l.indexOf(":"); return [l.slice(0, i), l.slice(i + 1).trim()] }),
    // Before the facts are only the greetings of the mail.
    notes: order.slice(facts + 1), heading: "Terms, withdrawal notice and form", sections,
  }
}

/** agreement() reads this again for the contract as PDF: the blank lines, the facts from "Contract number:" on, and the terms after the last line.
 * Whoever changes that changes both. What is kept from before must stay readable. */
export function confirmed(f: From, d: Deal, p: Paid, email: string, lifetime = false): Letter {
  const renews = d.plan === "lifetime" ? `It is paid once and does not renew. ${LIFETIME}`
    : `It renews for ${euro(d.price)}${every(d.plan)} until you cancel. The next charge is on ${date(p.until!)}. You can cancel at any time; the plan then runs until the end of the paid period.${isYearly(d.plan) ? ` We remind you ${REMIND_DAYS} days before it renews. From the second year on you can also end it at once, and get back the price of the days that are left.` : ""}`
  return letter(f, `your order ${d.id}`,
    "Thank you! Your payment has arrived and your plan is active. All your minis now stay for as long as it runs, and you can keep as many as you like.",
    [`Contract number: ${d.id}`, `Plan:            ${planName(d.plan)}, ${euro(d.price)}${every(d.plan)}`, `Ordered on:      ${date(p.at)}`, `Email address:   ${email}`].join("\n"),
    d.credit > 0 && `${euros(d.credit)} were taken off for the unused time of your subscription, so you paid ${euros(p.amount)}.`,
    d.plan === "commercial" && "While it runs, you may sell what you make with Gridlings and use it in your business. The terms below say more under “Commercial use”.",
    lifetime && "Your lifetime plan waits meanwhile. It goes on by itself when this one ends.",
    renews, NO_VAT, manage(f), d.plan !== "lifetime" && stop(f), `Withdraw within ${WITHDRAW_DAYS} days and get everything back: ${f.url}/withdraw`,
    FILES, LINE, LEGAL, asText(terms({ operator: f.operator, terms: siteTerms() })))
}
export const renewed = (f: From, d: Deal, p: Paid, ends: boolean) => letter(f, `receipt for ${d.id}`,
  `Your ${planName(d.plan).toLowerCase()} was renewed until ${date(p.until!)}.`, ends && "As you asked, it ends then and does not renew again.", !ends && `The next charge of ${euro(d.price)} is on ${date(p.until!)}.`,
  !ends && stop(f), isYearly(d.plan) && `You can also end it at once, and get back the price of the days that are left: ${f.url}/account`, FILES)
export const reminder = (f: From, d: Deal, until: number) => letter(f, "your yearly subscription renews soon",
  `Your yearly subscription ${d.id} renews on ${date(until)}. We then charge ${euro(d.price)} to your card for another year.`, "If you want that, you do not have to do anything.", `If not, cancel before then: ${f.url}/cancel`, manage(f))
export const declined = (f: From, d: Deal, again: number) => letter(f, "your payment did not go through",
  `We could not charge ${euro(d.price)} for your ${planName(d.plan).toLowerCase()} ${d.id}.`,
  `Your plan goes on for now. We try again on ${date(again)}. If the card has expired or was blocked, you can use another one: ${f.url}/account`,
  "If the last try fails too, the subscription ends. You then owe us nothing.", `If you do not want to go on, cancel here: ${f.url}/cancel`)

const STAY = { granted: "Your minis stay for as long as you want anyway, because the owner of this site lifted the limits for your account.", lifetime: "Your lifetime plan goes on, so all your minis stay. It is for private use." }
/** What becomes of the minis. `fresh`: they start over with their free time. */
function after(f: From, now: number, fresh: boolean, stays: Stays): string {
  if (stays) return STAY[stays]
  const save = `To have them for longer, save them as files. “Save all as ZIP” in your gallery does it for all at once: ${f.url}/gallery`
  return fresh ? `All your minis can be changed until ${date(now + TERMS.free)}. Then they are read-only until ${date(now + TERMS.free + TERMS.locked)}, and after that they are deleted.\n\n${save}`
    : `The usual free limits apply again: a mini can be changed for ${TERMS.free / DAY} days from the day you kept it. Those that are over this time are read-only now. None of them is deleted before ${date(now + TERMS.locked)}.\n\n${save}`
}
const afterwards = () => `After that, all your minis can be changed for another ${TERMS.free / DAY} days. They are then read-only for ${TERMS.locked / DAY} days, and are then deleted. You can save them as files at any time.`
export const cancelled = (f: From, d: Deal, at: number, ends: number, now: boolean, stays: Stays, own = "") => letter(f, `your cancellation of ${d.id}`,
  `We received your cancellation on ${time(at)}.${own}`, `Your ${planName(d.plan).toLowerCase()} ${ends > at ? `ends on ${time(ends)}. Until then everything stays as it is.` : "ends now, because the period you have paid for is over. You owe us nothing."} Nothing is charged any more, and your saved card is being removed at ${PROVIDERS[d.provider]}.`,
  !stays ? afterwards() : stays === "lifetime" && "Your lifetime plan then goes on, so all your minis stay. It is for private use.", now && `If you do not want to wait: you can also end it at once, and get back the price of the days that are left. Do it on your account page, or cancel again with “At once”: ${f.url}/cancel`, manage(f))
export const cancelledFor = (f: From, d: Deal, at: number, wanted: number, until: number, own = "") => letter(f, `your cancellation of ${d.id}`,
  `We received your cancellation for ${date(wanted)} on ${time(at)}.${own}`,
  `You asked for a day after the end of the period you have paid, ${date(until)}. So your subscription renews for ${euro(d.price)}${every(d.plan)} until that day is reached, and ends at the end of that period.`,
  `If you want it to end earlier, cancel again for the earliest day: ${f.url}/cancel`)
export const over = (f: From, d: Deal, now: number, why: "cancelled" | "unpaid" | "now", refund: number, stays: Stays, own = "") => letter(f, `your subscription ${d.id} has ended`,
  why === "now" && `We received your cancellation on ${time(now)}.${own}`, why === "unpaid" ? "We could not charge your card, also not in the last try. So your subscription has ended. You owe us nothing."
    : `Your ${planName(d.plan).toLowerCase()} has ended${why === "now" ? ", as you asked" : ""}. Nothing is charged any more.`,
  refund > 0 && `We are giving back ${euros(refund)} for the days that were left, to the means of payment you used. This can take a few days.`,
  after(f, now, true, stays), `Your receipts stay on your account page: ${f.url}/account`)
export const withdrawn = (f: From, d: Deal, at: number, refund: number, restored: number | null, stays: Stays, own = "") => letter(f, `your withdrawal from ${d.id}`,
  `We received your withdrawal from contract ${d.id} on ${time(at)}.${own}`, `The contract has ended. We are giving back everything you paid for it, ${euros(refund)}, to the means of payment you used. This can take a few days.`,
  restored ? `Your subscription goes on until ${date(restored)}, for the days that were left when you changed to the other plan. It does not renew.` : after(f, at, false, stays))
export const chargedBack = (f: From, d: Deal, now: number, stays: Stays) => letter(f, `your plan ${d.id} has ended`,
  "The payment for your plan was charged back by your bank, so the plan has ended.", after(f, now, false, stays), "If this was a mistake, please write to us.")
export const accountDeleted = (f: From, d: Deal, at: number, refund: number) => letter(f, `your plan ${d.id} has ended`,
  `You deleted your account on ${time(at)}, and your plan ${d.id} ended with it. Nothing is charged any more.`, refund > 0 && `We are giving back ${euros(refund)} to the means of payment you used. This can take a few days.`)
export const paidTwice = (f: From, d: Deal, refund: number) => letter(f, "you get a payment back",
  `We received a payment of ${euros(refund)} for ${d.id} that does not count, because you had a plan already, or because the order was closed. We are giving all of it back to the means of payment you used. This can take a few days.`)
export const cardChanged = (f: From, d: Deal, due: boolean) => letter(f, "your new card", `From now on we charge your new card for ${d.id}.${due ? ` That includes the ${euro(d.price)} that did not go through before: we charge it now.` : ""} The old one is being removed at ${PROVIDERS[d.provider]}.`, "If this was not you, please write to us.")
export const newAddress = (f: From, d: Deal) => letter(f, "your email address was changed", `Mail about your plan ${d.id} goes to another address from now on. If this was not you, please write to us.`)

/** To whoever filled in a public form, whether or not there is such a contract. Nothing they typed is repeated. */
export const received = (f: From, what: "cancellation" | "withdrawal", at: number) => letter(f, `we received your ${what}`,
  `We received a ${what} with this email address on ${time(at)}.`, "The details do not lead to a contract that we can end automatically. Somebody looks at it and writes to you.", "If it was not you who sent it, you can ignore this mail.")
/** It is their contract, but nothing that can be done without looking at it. */
export const receivedFor = (f: From, d: Deal, what: "cancellation" | "withdrawal", at: number, about: string, own = "") => letter(f, `we received your ${what} of ${d.id}`,
  `We received your ${what} of contract ${d.id} on ${time(at)}.${own}`, about, manage(f))
