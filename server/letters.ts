// The mails about paid plans. Plain text, one function each, with the words in shared/lang/<language>/letters.ts. Whatever
// somebody typed goes only to an address that belongs to the contract. Everything about a contract is in the language it
// was concluded in, which is that of the page it was ordered on: also years later, whatever its owner reads the site in.
import { LETTERS, TERMS_TEXTS } from "../shared/lang/shop.ts"
import type { en } from "../shared/lang/en/letters.ts"
import { euro, REMIND_DAYS, WITHDRAW_DAYS, type Plan } from "../shared/plans.ts"
import { fill, first, isLang, sayIn, type Lang, type Names, type Value } from "../shared/say.ts"
import { asText, terms } from "../shared/terms.ts"
import { siteTerms, TERMS, type Operator } from "./settings.ts"
import { PROVIDERS, type Provider } from "./till.ts"
import "./words.ts" // so that every language is known

export type Letter = { subject: string; body: string }
/** Who writes, and from which site */
export type From = { url: string; operator?: Operator }
export type Deal = { id: string; provider: Provider; plan: Plan; price: number; credit: number; lang: string | null }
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

/** The terms as they are now, for a contract whose own copy is not there */
export const contractTerms = (operator: Operator | undefined, d: Of) => asText(terms({ operator, terms: siteTerms() }, TERMS_TEXTS[langOf(d)], langOf(d)), langOf(d))

export type Paid = { receipt: string; at: number; amount: number; tx: string | null; from: number | null; until: number | null }
export function receipt(f: From, d: Deal, p: Paid, refunded = 0, onItsWay = 0): string {
  const lang = langOf(d), money = (cents: number) => euro(cents, lang, true)
  const name = (k: "paidOn" | "contract" | "for" | "price" | "total" | "refunded" | "onItsWay") => say(d, `receipt.${k}`), row = columns([name("paidOn"), name("contract"), name("for"), name("total"), name("refunded"), name("onItsWay")])
  return [
    say(d, "receipt.title", { number: p.receipt }), "",
    ...(f.operator ? [`${f.operator.name}\n${f.operator.address}\n${f.operator.contact}`, ""] : []),
    row(name("paidOn"), date(p.at, lang)), row(name("contract"), d.id),
    row(name("for"), p.from && p.until ? say(d, "receipt.whatWhen", { plan: named(d), from: date(p.from, lang), until: date(p.until, lang) }) : say(d, "receipt.what", { plan: named(d) })),
    ...(d.credit ? [row(name("price"), money(d.price)), say(d, "receipt.credit", { price: money(d.credit) })] : []),
    row(name("total"), money(p.amount)), ...(refunded > onItsWay ? [row(name("refunded"), money(refunded - onItsWay))] : []), ...(onItsWay ? [row(name("onItsWay"), money(onItsWay))] : []),
    ...(p.tx ? [say(d, "receipt.with", { provider: PROVIDERS[d.provider], number: p.tx })] : []), "", sayIn(lang, ["plan.noVat"]),
  ].join("\n")
}

export function confirmed(f: From, d: Deal, p: Paid, email: string): Letter {
  const lang = langOf(d), names = [say(d, "receipt.contract"), say(d, "order.plan"), say(d, "order.on"), say(d, "order.email")] as const, row = columns([...names])
  const renews = d.plan === "lifetime" ? say(d, "order.once", { lifetime: { say: ["plan.lifetimeMeans"] } })
    : `${say(d, "order.renews", { price: each(d), date: date(p.until!, lang) })}${d.plan === "year" ? ` ${say(d, "order.year", { days: days(REMIND_DAYS) })}` : ""}`
  return letter(f, d, say(d, "order.subject", { id: d.id }),
    say(d, "order.thanks"),
    [row(names[0], d.id), row(names[1], `${sayIn(lang, [`plan.${d.plan}`])}, ${each(d)}`), row(names[2], date(p.at, lang)), row(names[3], email)].join("\n"),
    renews, sayIn(lang, ["plan.noVat"]), manage(f, d), d.plan !== "lifetime" && stop(f, d), say(d, "order.withdraw", { days: days(WITHDRAW_DAYS), url: `${f.url}/withdraw` }),
    "----------", receipt(f, d, p), "----------", say(d, "order.terms"), contractTerms(f.operator, d))
}
export function renewed(f: From, d: Deal, p: Paid, ends: boolean) {
  const until = date(p.until!, langOf(d))
  return letter(f, d, say(d, "renewed.subject", { id: d.id }),
    say(d, "renewed.until", { plan: named(d), date: until }), ends ? say(d, "renewed.ends") : say(d, "renewed.next", { price: euro(d.price, langOf(d)), date: until }),
    !ends && stop(f, d), d.plan === "year" && say(d, "renewed.endNow", { url: `${f.url}/account` }), "----------", receipt(f, d, p))
}
export const reminder = (f: From, d: Deal, until: number) => letter(f, d, say(d, "remind.subject"),
  say(d, "remind.when", { id: d.id, date: date(until, langOf(d)), price: euro(d.price, langOf(d)) }), say(d, "remind.fine"), say(d, "remind.stop", { url: `${f.url}/cancel` }), manage(f, d))
export const declined = (f: From, d: Deal, again: number) => letter(f, d, say(d, "declined.subject"),
  say(d, "declined.what", { price: euro(d.price, langOf(d)), plan: named(d), id: d.id }), say(d, "declined.next", { date: date(again, langOf(d)), url: `${f.url}/account` }),
  say(d, "declined.last"), say(d, "declined.stop", { url: `${f.url}/cancel` }))

/** What becomes of the minis. `fresh`: they start over with their free time. */
function after(f: From, d: Deal, now: number, fresh: boolean, granted: boolean): string {
  if (granted) return say(d, "after.granted")
  const lang = langOf(d), save = say(d, "after.save", { zip: { say: ["gallery.zip"] }, url: `${f.url}/gallery` })
  return `${fresh ? say(d, "after.fresh", { date: date(now + TERMS.free, lang), end: date(now + TERMS.free + TERMS.locked, lang) })
    : say(d, "after.limits", { free: days(TERMS.free / DAY), date: date(now + TERMS.locked, lang) })}\n\n${save}`
}
export const cancelled = (f: From, d: Deal, at: number, ends: number, now: boolean, granted: boolean, own = "") => letter(f, d, say(d, "cancelled.subject", { id: d.id }),
  say(d, "cancelled.received", { time: time(at, langOf(d)) }) + own,
  `${ends > at ? say(d, "cancelled.ends", { plan: named(d), time: time(ends, langOf(d)) }) : say(d, "cancelled.now", { plan: named(d) })} ${say(d, "cancelled.card", { provider: PROVIDERS[d.provider] })}`,
  !granted && sayIn(langOf(d), ["plan.after", { free: days(TERMS.free / DAY), locked: days(TERMS.locked / DAY) }]), now && say(d, "cancelled.sooner", { url: `${f.url}/cancel` }), manage(f, d))
export const cancelledFor = (f: From, d: Deal, at: number, wanted: number, until: number, own = "") => letter(f, d, say(d, "cancelled.subject", { id: d.id }),
  say(d, "later.received", { date: date(wanted, langOf(d)), time: time(at, langOf(d)) }) + own, say(d, "later.why", { date: date(until, langOf(d)), price: each(d) }), say(d, "later.sooner", { url: `${f.url}/cancel` }))
export const over = (f: From, d: Deal, now: number, why: "cancelled" | "unpaid" | "now", refund: number, granted: boolean, own = "") => letter(f, d, say(d, "over.subject", { id: d.id }),
  why === "now" && say(d, "cancelled.received", { time: time(now, langOf(d)) }) + own,
  why === "unpaid" ? say(d, "over.unpaid") : `${say(d, why === "now" ? "over.asked" : "over.ended", { plan: named(d) })} ${say(d, "nothingMore")}`,
  refund > 0 && say(d, "refund", { price: euro(refund, langOf(d), true) }), after(f, d, now, true, granted), say(d, "over.receipts", { url: `${f.url}/account` }))
export const withdrawn = (f: From, d: Deal, at: number, refund: number, restored: number | null, granted: boolean, own = "") => letter(f, d, say(d, "withdrawn.subject", { id: d.id }),
  say(d, "withdrawn.received", { id: d.id, time: time(at, langOf(d)) }) + own, say(d, "withdrawn.refund", { price: euro(refund, langOf(d), true) }),
  restored ? say(d, "withdrawn.restored", { date: date(restored, langOf(d)) }) : after(f, d, at, false, granted))
export const chargedBack = (f: From, d: Deal, now: number, granted: boolean) => letter(f, d, say(d, "ended.subject", { id: d.id }),
  say(d, "chargeback.what"), after(f, d, now, false, granted), say(d, "chargeback.mistake"))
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
