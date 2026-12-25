// What can be bought, and the arithmetic with money and days that the server and the pages share.
// Money is always in cents.
import type { Lang } from "./say.ts"

/** commercial: a yearly subscription that also allows making money with what people make here. The others are for private use. */
export const PLANS = ["month", "year", "lifetime", "commercial"] as const
export type Plan = (typeof PLANS)[number]
export type Prices = Partial<Record<Plan, number>>
export const isPlan = (v: unknown): v is Plan => PLANS.includes(v as Plan)

/** The member states of the EU. Paid plans are sold only there for now. */
export const EU = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"]

/** €10, €1.50 in English, and 10 €, 1,50 € in the others. `exact`: with the cents in any case */
export function euro(cents: number, lang: Lang, exact = false) {
  const n = cents % 100 || exact ? (cents / 100).toFixed(2) : String(cents / 100)
  return lang === "en" ? `€${n}` : `${n.replace(".", ",")}\u00a0€`
}
/** Runs for a year at a time */
export const isYearly = (plan: Plan) => plan === "year" || plan === "commercial"

const DAY = 86_400_000
/** So many days after buying, everything is refunded without a question. */
export const WITHDRAW_DAYS = 14
/** Days after its due date on which a failed renewal is tried again. After the last one the subscription ends. */
export const RETRY_DAYS = [3, 7, 14]
/** Yearly subscribers are reminded so many days ahead. */
export const REMIND_DAYS = 7

/** Bookkeeping needs a contract for so many full years after the one it ended in. */
export const KEEP_YEARS = 8
/** After these ends of a contract, all minis start over with their free time. Not after getting the money back. */
export const startsOver = (why: unknown) => why === "cancelled" || why === "unpaid"

/** What was paid for the days that are left, rounded in favour of whoever paid. A day that has only begun counts as left. */
export function unused(paid: number, from: number, until: number, now: number): number {
  const days = Math.round((until - from) / DAY), left = Math.min(days, Math.max(0, Math.ceil((until - now) / DAY)))
  return days > 0 ? Math.ceil((paid * left) / days) : 0
}

/** The same day some months later. The 31st becomes the last day of a shorter month, and is the 31st again after it. */
export function addMonths(from: number, months: number): number {
  const d = new Date(from), last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0))
  return Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(d.getUTCDate(), last.getUTCDate()), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds())
}

// ---- what people type ----

/** As people type it: gl abcde fghjk */
export const cleanNumber = (v: unknown) => { const s = typeof v === "string" ? v.slice(0, 100).toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^GL/, "") : ""; return `GL-${s.slice(0, 5)}-${s.slice(5)}` }
/** Null if mail cannot be sent there. */
export function cleanEmail(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim() : ""
  // No dot at an edge or twice in a row, and nothing that cannot be seen: mail servers refuse those.
  return s.length <= 254 && !/^\.|\.\.|\.@|[\p{Cc}\p{Cf}]/u.test(s) && /^[^\s@<>()[\]\\,;:"\u0000-\u001f\u007f]{1,64}@(?:[^\s@<>()[\]\\,;:".\u0000-\u001f\u007f]+\.)+[^\s@<>()[\]\\,;:".\u0000-\u001f\u007f]{2,}$/.test(s) ? s : null
}
export const sameEmail = (a: string | null, b: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

// ---- what the pages are told ----

export type Payment = { id: number; at: number; amount: number; refunded: number; /** Of that, what the provider has not confirmed yet */ onItsWay?: number; from?: number; until?: number; twice?: boolean }
export type Contract = {
  id: string; plan: Plan; price: number; startedAt: number; email: string
  /** The next charge. `failed`: the last try did not work; the plan goes on meanwhile. `due`: what was paid for is over already. */
  next?: { at: number; amount: number; failed?: boolean; due?: boolean }
  /** It was cancelled, and is over then. */
  endsAt?: number
  /** Cancelled for a later day: until then it renews. */
  wanted?: number
  withdrawUntil?: number
  /** Lifetime that somebody has besides the plan for commercial use: it goes on once that has ended. */
  waits?: true
  /** What ending a renewed year right now gives back */
  endNow?: number
  payments: Payment[]
}
/** What a plan costs somebody now, and what was taken off for the days left in their subscription */
export type Offer = { amount: number; credit: number }
/** GET /api/plan. `ended`: for their receipts. `lifetime`, `commercial`: only if this person can buy it now, maybe in place of what they have.
 * `whenDeleted`: what goes back if the account is deleted now. `restores`: until when the subscription from before goes on after a withdrawal. */
export type PlanInfo = { granted: boolean; contract?: Contract; ended: Contract[]; lifetime?: Offer; commercial?: Offer; whenDeleted: number; restores?: number }
/** What a page has to do next for an order. */
export type Order = {
  id: string; plan: Plan; amount: number; email: string
  /**
   * save: SumUp's form saves the card, nothing is charged yet. pay: its form takes the payment. confirm: the bank wants to ask.
   * checking: not known yet. unsaved: the card was not saved. failed: declined. over: too late or given up. refunded: paid twice. ended: it was a plan once.
   */
  state: "save" | "pay" | "confirm" | "checking" | "active" | "unsaved" | "failed" | "over" | "refunded" | "ended"
  form?: Form
  /** The provider could not be asked just now, so somebody who has paid may see the form again. */
  unsure?: boolean
  /** Where the bank asks */
  step?: { url: string; method: string; fields: Record<string, string> }
}
/** What the payment form of the provider needs */
export type Form = { script: string; checkout: string }
