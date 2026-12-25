// The mails about paid plans. Plain text, one function each, with the words in shared/lang/<language>/letters.ts. Whatever
// somebody typed goes only to an address that belongs to the contract. Everything about a contract is in the language it
// was concluded in, which is that of the page it was ordered on: also years later, whatever its owner reads the site in.
import { LETTERS, TERMS_TEXTS } from "../shared/lang/shop.ts"
import type { en } from "../shared/lang/en/letters.ts"
import { euro, isYearly, REMIND_DAYS, WITHDRAW_DAYS, type Plan } from "../shared/plans.ts"
import { fill, first, isLang, sayIn, type Lang, type Names, type Value } from "../shared/say.ts"
import { asText, terms } from "../shared/terms.ts"
import type { Agreement, Paper, Receipt } from "./papers.ts"
import { siteTerms, TERMS, type Operator } from "./settings.ts"
import { PROVIDERS, type Provider } from "./till.ts"
import "./words.ts" // so that every language is known

export type Letter = { subject: string; body: string }
/** Who writes, and from which site */
export type From = { url: string; operator?: Operator }
export type Deal = { id: string; provider: Provider; plan: Plan; price: number; credit: number; lang: string | null }
/** Why the minis of somebody stay although a plan ends: the owner lifted the limits, or lifetime goes on */
export type Stays = "granted" | "lifetime" | undefined
type Of = Lang | { lang: string | null } | undefined
type What = "cancellation" | "withdrawal"

const DAY = 86_400_000
// What counts for receipts and deadlines is the day where the seller is, and the shop is made for sellers in Germany.
const day = { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Berlin" } as const, clock = { ...day, hour: "2-digit", minute: "2-digit", timeZoneName: "short" } as const
const local = (lang: Lang) => (lang === "en" ? "en-GB" : lang)
export const date = (at: number, lang: Lang) => first(lang, new Intl.DateTimeFormat(local(lang), day).format(at))
export const time = (at: number, lang: Lang) => first(lang, new Intl.DateTimeFormat(local(lang), clock).format(at))
/** Contracts from before there was a choice are in English. */
export const langOf = (of: Of): Lang => { const lang = typeof of === "string" ? of : of?.lang; return isLang(lang) ? lang : "en" }

type Texts = typeof en
export const say = <K extends keyof Texts>(of: Of, key: K, ...[values]: [Names<Texts[K]>] extends [never] ? [] : [{ readonly [N in Names<Texts[K]>]: Value }]) =>
  fill(LETTERS[langOf(of)][key], (values ?? {}) as Record<string, Value>, langOf(of))
const days = (n: number): Value => ({ say: ["days", { n }] })
const named = (d: Deal): Value => ({ say: [`plan.in.${d.plan}`] })
/** €10 a month */
const each = (d: Deal) => `${euro(d.price, langOf(d))} ${sayIn(langOf(d), [`per.${d.plan}`])}`

const letter = (f: From, of: Of, subject: string, ...parts: (string | false | undefined | null)[]): Letter => ({
  subject: `Gridlings: ${subject}`,
  body: [say(of, "hello"), ...parts.filter(Boolean), f.operator ? `${f.operator.name}\n${f.operator.address}\n${f.operator.contact}` : null].filter(Boolean).join("\n\n") + "\n",
})
const manage = (f: From, d: Deal) => say(d, "manage", { url: `${f.url}/account` })
const stop = (f: From, d: Deal) => say(d, "stop", { url: `${f.url}/cancel` })
/** Names of things and what they are, in two columns */
const columns = (names: string[]) => { const wide = Math.max(...names.map((n) => n.length)); return (name: string, value: string) => `${name.padEnd(wide)} ${value}` }

/** The terms as they are now. The mail that confirms an order keeps them for its contract. */
const termsNow = (operator: Operator | undefined, d: Deal) => asText(terms({ operator, terms: siteTerms() }, TERMS_TEXTS[langOf(d)], langOf(d)))

export type Paid = { receipt: string; at: number; amount: number; tx: string | null; from: number | null; until: number | null }
export function receipt(f: From, d: Deal, p: Paid, back: { amount: number; at: number }[] = [], onItsWay = 0): Receipt {
  const lang = langOf(d), money = (cents: number) => euro(cents, lang, true)
  return {
    kind: "receipt", lang, title: say(d, "receipt.title"), page: LETTERS[lang]["papers.page"], number: p.receipt, what: say(d, "papers.receipt", { price: money(p.amount) }), file: `gridlings-receipt-${p.receipt}.pdf`,
    seller: f.operator ? `${f.operator.name}\n${f.operator.address}\n${f.operator.contact}`.split("\n") : [],
    rows: [
      [say(d, "receipt.issued"), date(p.at, lang)], [say(d, "receipt.paidOn"), date(p.at, lang)], [say(d, "receipt.contract"), d.id], [say(d, "receipt.for"), say(d, "receipt.what", { plan: named(d) })],
      ...(p.from && p.until ? [[say(d, "receipt.period"), say(d, "receipt.fromTo", { from: date(p.from, lang), until: date(p.until, lang) })] as [string, string]] : []),
      ...(p.tx ? [[say(d, "receipt.with"), PROVIDERS[d.provider]], [say(d, "receipt.number"), p.tx]] as [string, string][] : []),
      ...(d.credit ? [[say(d, "receipt.price"), money(d.price)], [say(d, "receipt.credit"), `-${money(d.credit)}`]] as [string, string][] : []),
    ],
    total: [say(d, "receipt.total"), money(p.amount)],
    back: [...back.map((r) => [say(d, "receipt.refunded", { date: date(r.at, lang) }), money(r.amount)]), ...(onItsWay ? [[say(d, "receipt.onItsWay"), money(onItsWay)]] : [])] as [string, string][],
    notes: [sayIn(lang, ["plan.noVat"])],
  }
}
/** Stands in a mail until it goes out, as a paragraph of its own. Only then is it known which PDFs could be made. It names the language of the mail
 * unless that is English: the version before there was a choice knows only `{{files}}`, and may have to send what waits. */
const FILES = /\{\{files(?::(\w\w))?\}\}/, ONLY = new RegExp(`^${FILES.source}$`), LINE = "----------"
type Named = Pick<Paper, "what">
/** `made` are attached, `missing` can only be downloaded. `lost`: it is not even known what there is. */
export const withFiles = (body: string, site: string, made: Named[], missing: Named[], lost = false) => body.replace(new RegExp(`(?<=\n\n)${FILES.source}\n\n`), (_, of?: string) => {
  const lang = langOf(of as Lang), all = (papers: Named[]) => new Intl.ListFormat(local(lang)).format(papers.map((p) => p.what)), away = lost ? [...missing, { what: say(lang, "papers.some") }] : missing
  return `${made.length ? `${say(lang, "papers.attached", { papers: all(made) })}\n\n` : ""}${away.length ? `${say(lang, "papers.missing", { papers: all(away), url: `${site}/account` })}\n\n` : ""}`
})

/** Before there was a choice of language, the mails had the titles of the terms in capitals. */
const asWritten = (title: string) => title !== title.toUpperCase() ? title
  : [...TERMS_TEXTS.en.sections, ...TERMS_TEXTS.en.withdrawal].find((s) => s.title.toUpperCase() === title)?.title ?? `${title[0] ?? ""}${title.slice(1).toLowerCase()}`.replace("gridlings", "Gridlings")

/** What was agreed is kept as the text of the mail that confirmed it, so later terms and prices change nothing. This takes that text apart again, also from
 * the time when the receipt was part of it. It goes by where things stand and not by their words, which differ between languages and may change. */
export function agreement(id: string, confirmation: string, lang: Lang = "en"): Agreement {
  const parts = confirmation.trim().split(`\n\n${LINE}\n\n`), order = parts[0]!.split("\n\n").filter((t) => !ONLY.test(t)), facts = order.findIndex((t) => t.split("\n")[0]!.endsWith(` ${id}`) && t.includes("\n"))
  // Before the terms is a heading for all of them.
  const legal = parts.length > 1 ? parts.at(-1)! : "", text = legal.slice(legal.indexOf("\n\n") + 2)
  const sections = text.split("\n\n\n").filter(Boolean).map((s) => { const [title = "", ...body] = s.split("\n\n"); return { title: asWritten(title), body } })
  // Who sells comes first. At the end the same lines only sign the mail.
  const seller = sections[0]?.body.join("\n\n") ?? "", last = sections.at(-1)
  if (last && last !== sections[0] && seller && last.body.join("\n\n").endsWith(`\n\n${seller}`)) last.body = last.body.join("\n\n").slice(0, -seller.length - 2).split("\n\n")
  return {
    kind: "contract", lang, title: say(lang, "contract.title"), page: LETTERS[lang]["papers.page"], number: id, what: say(lang, "papers.contract"), file: `gridlings-contract-${id}.pdf`, seller: seller.split("\n"),
    rows: (order[facts] ?? "").split("\n").filter(Boolean).map((l): [string, string] => { const i = l.indexOf(":"); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] }),
    // Before the facts are only the greetings of the mail.
    notes: order.slice(facts + 1), heading: say(lang, "contract.heading"), sections,
  }
}

const files = (d: Deal) => (langOf(d) === "en" ? "{{files}}" : `{{files:${langOf(d)}}}`)
/** agreement() reads this again for the contract as PDF: the blank lines, the facts, which begin with the contract number, and after the last line a heading
 * and the terms. Whoever changes that changes both. What is kept from before must stay readable. */
export function confirmed(f: From, d: Deal, p: Paid, email: string, lifetime = false): Letter {
  const lang = langOf(d), names = [say(d, "order.number"), say(d, "order.plan"), say(d, "order.on"), say(d, "order.email")] as const, row = columns([...names])
  const renews = d.plan === "lifetime" ? say(d, "order.once", { lifetime: { say: ["plan.lifetimeMeans"] } })
    : `${say(d, "order.renews", { price: each(d), date: date(p.until!, lang) })}${isYearly(d.plan) ? ` ${say(d, "order.year", { days: days(REMIND_DAYS) })}` : ""}`
  return letter(f, d, say(d, "order.subject", { id: d.id }),
    say(d, "order.thanks"),
    [row(names[0], d.id), row(names[1], `${sayIn(lang, [`plan.${d.plan}`])}, ${each(d)}`), row(names[2], date(p.at, lang)), row(names[3], email)].join("\n"),
    d.credit > 0 && say(d, "order.credit", { credit: euro(d.credit, lang, true), price: euro(p.amount, lang, true) }),
    d.plan === "commercial" && say(d, "order.commercial"), lifetime && say(d, "order.waits"),
    renews, sayIn(lang, ["plan.noVat"]), manage(f, d), d.plan !== "lifetime" && stop(f, d), say(d, "order.withdraw", { days: days(WITHDRAW_DAYS), url: `${f.url}/withdraw` }),
    files(d), LINE, say(d, "order.terms"), termsNow(f.operator, d))
}
export function renewed(f: From, d: Deal, p: Paid, ends: boolean) {
  const until = date(p.until!, langOf(d))
  return letter(f, d, say(d, "renewed.subject", { id: d.id }),
    say(d, "renewed.until", { plan: named(d), date: until }), ends ? say(d, "renewed.ends") : say(d, "renewed.next", { price: euro(d.price, langOf(d)), date: until }),
    !ends && stop(f, d), isYearly(d.plan) && say(d, "renewed.endNow", { url: `${f.url}/account` }), files(d))
}
export const reminder = (f: From, d: Deal, until: number) => letter(f, d, say(d, "remind.subject"),
  say(d, "remind.when", { id: d.id, date: date(until, langOf(d)), price: euro(d.price, langOf(d)) }), say(d, "remind.fine"), say(d, "remind.stop", { url: `${f.url}/cancel` }), manage(f, d))
export const declined = (f: From, d: Deal, again: number) => letter(f, d, say(d, "declined.subject"),
  say(d, "declined.what", { price: euro(d.price, langOf(d)), plan: named(d), id: d.id }), say(d, "declined.next", { date: date(again, langOf(d)), url: `${f.url}/account` }),
  say(d, "declined.last"), say(d, "declined.stop", { url: `${f.url}/cancel` }))

/** What becomes of the minis. `fresh`: they start over with their free time. */
function after(f: From, d: Deal, now: number, fresh: boolean, stays: Stays): string {
  if (stays) return say(d, `after.${stays}`)
  const lang = langOf(d), save = say(d, "after.save", { zip: { say: ["gallery.zip"] }, url: `${f.url}/gallery` })
  return `${fresh ? say(d, "after.fresh", { date: date(now + TERMS.free, lang), end: date(now + TERMS.free + TERMS.locked, lang) })
    : say(d, "after.limits", { free: days(TERMS.free / DAY), date: date(now + TERMS.locked, lang) })}\n\n${save}`
}
export const cancelled = (f: From, d: Deal, at: number, ends: number, now: boolean, stays: Stays, own = "") => letter(f, d, say(d, "cancelled.subject", { id: d.id }),
  say(d, "cancelled.received", { time: time(at, langOf(d)) }) + own,
  `${ends > at ? say(d, "cancelled.ends", { plan: named(d), time: time(ends, langOf(d)) }) : say(d, "cancelled.now", { plan: named(d) })} ${say(d, "cancelled.card", { provider: PROVIDERS[d.provider] })}`,
  !stays ? sayIn(langOf(d), ["plan.after", { free: days(TERMS.free / DAY), locked: days(TERMS.locked / DAY) }]) : stays === "lifetime" && sayIn(langOf(d), ["plan.afterLifetime"]), now && say(d, "cancelled.sooner", { url: `${f.url}/cancel` }), manage(f, d))
export const cancelledFor = (f: From, d: Deal, at: number, wanted: number, until: number, own = "") => letter(f, d, say(d, "cancelled.subject", { id: d.id }),
  say(d, "later.received", { date: date(wanted, langOf(d)), time: time(at, langOf(d)) }) + own, say(d, "later.why", { date: date(until, langOf(d)), price: each(d) }), say(d, "later.sooner", { url: `${f.url}/cancel` }))
export const over = (f: From, d: Deal, now: number, why: "cancelled" | "unpaid" | "now", refund: number, stays: Stays, own = "") => letter(f, d, say(d, "over.subject", { id: d.id }),
  why === "now" && say(d, "cancelled.received", { time: time(now, langOf(d)) }) + own,
  why === "unpaid" ? say(d, "over.unpaid") : `${say(d, why === "now" ? "over.asked" : "over.ended", { plan: named(d) })} ${say(d, "nothingMore")}`,
  refund > 0 && say(d, "refund", { price: euro(refund, langOf(d), true) }), after(f, d, now, true, stays), say(d, "over.receipts", { url: `${f.url}/account` }))
export const withdrawn = (f: From, d: Deal, at: number, refund: number, restored: number | null, stays: Stays, own = "") => letter(f, d, say(d, "withdrawn.subject", { id: d.id }),
  say(d, "withdrawn.received", { id: d.id, time: time(at, langOf(d)) }) + own, say(d, "withdrawn.refund", { price: euro(refund, langOf(d), true) }),
  restored ? say(d, "withdrawn.restored", { date: date(restored, langOf(d)) }) : after(f, d, at, false, stays))
export const chargedBack = (f: From, d: Deal, now: number, stays: Stays) => letter(f, d, say(d, "ended.subject", { id: d.id }),
  say(d, "chargeback.what"), after(f, d, now, false, stays), say(d, "chargeback.mistake"))
export const accountDeleted = (f: From, d: Deal, at: number, refund: number) => letter(f, d, say(d, "ended.subject", { id: d.id }),
  say(d, "deleted.what", { time: time(at, langOf(d)), id: d.id }), refund > 0 && say(d, "deleted.refund", { price: euro(refund, langOf(d), true) }))
export const paidTwice = (f: From, d: Deal, refund: number) => letter(f, d, say(d, "twice.subject"), say(d, "twice.what", { price: euro(refund, langOf(d), true), id: d.id }))
export const cardChanged = (f: From, d: Deal, due: boolean) => letter(f, d, say(d, "card.subject"),
  [say(d, "card.what", { id: d.id }), due && say(d, "card.due", { price: euro(d.price, langOf(d)) }), say(d, "card.old", { provider: PROVIDERS[d.provider] })].filter(Boolean).join(" "), say(d, "card.notYou"))
export const newAddress = (f: From, d: Deal) => letter(f, d, say(d, "address.subject"), say(d, "address.what", { id: d.id }))

/** What somebody wrote into a public form, for the mail about their own contract */
export const typed = (d: Of, n: { name?: string; cause?: string }) => (n.name ? `\n\n${say(d, "own.name", { name: n.name })}` : "") + (n.cause ? `\n\n${say(d, "own.cause", { cause: n.cause })}` : "")
/** To whoever filled in a public form, whether or not there is such a contract, in the language of the form. Nothing they typed is repeated. */
export const received = (f: From, what: What, at: number, lang: Lang) => letter(f, lang, say(lang, `got.${what}`),
  say(lang, `stranger.${what}`, { time: time(at, lang) }), say(lang, "stranger.look"), say(lang, "stranger.ignore"))
/** It is their contract, but nothing that can be done without looking at it. */
export const receivedFor = (f: From, d: Deal, what: What, at: number, about: string, own = "") => letter(f, d, say(d, `got.${what}Of`, { id: d.id }),
  say(d, `form.${what}`, { id: d.id, time: time(at, langOf(d)) }) + own, about, manage(f, d))
