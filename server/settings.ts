// What the owner of the site decides about accounts and how long minis are kept.
import type { Plan, Prices } from "../shared/plans.ts"
import { setting } from "./limits.ts"
import type { NinjaSettings } from "./ninja.ts"
import type { SumUpSettings } from "./sumup.ts"

const HOUR = 3_600_000, DAY = 24 * HOUR

export type Operator = { name: string; address: string; contact: string }
export type SignIn = { id: string; secret: string; url: string; operator: Operator; github: string; api: string }

export const TERMS = {
  /** A mini without an owner is removed so long after its last change. */
  anonymous: setting("ANONYMOUS_HOURS", 24) * HOUR,
  /** Minis per account */
  most: setting("FREE_MINIS", 20),
  /** An owned mini can be changed for so long after it was kept, */
  free: setting("FREE_DAYS", 90) * DAY,
  /** then only be looked at and exported for so long. After that it is deleted. */
  locked: setting("LOCKED_DAYS", 30) * DAY,
  /** How long the backups made elsewhere are kept, for the privacy notice */
  backupDays: setting("BACKUP_DAYS", 14),
}

/** The same for the pages, in the units they name */
export const siteTerms = () => ({ anonymousHours: TERMS.anonymous / HOUR, minis: TERMS.most, freeDays: TERMS.free / DAY, lockedDays: TERMS.locked / DAY, backupDays: TERMS.backupDays })

const local = (u: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
/** Null unless it is https, or http on this computer. */
function site(text: string | undefined): URL | null {
  const u = URL.parse(text ?? "")
  return u && (u.protocol === "https:" || (u.protocol === "http:" && local(u))) ? u : null
}

/** All of it, or what is missing. Without any one of these nobody could keep a mini, or nobody would answer for the data. */
export function signIn(env: Record<string, string | undefined>): SignIn | { missing: string[]; operator?: Operator } {
  const has = (k: string) => env[k]?.trim() ?? "", missing = ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "OPERATOR_NAME", "OPERATOR_ADDRESS", "OPERATOR_CONTACT"].filter((k) => !has(k))
  const url = site(env.PUBLIC_URL)
  if (!url) missing.push(env.PUBLIC_URL ? "PUBLIC_URL (it must start with https://)" : "PUBLIC_URL")
  // Without empty lines: those separate the parts of a mail, and of the contract that is made from it.
  const lines = (text: string) => text.replace(/\s*\n\s*/g, "\n")
  const operator = { name: lines(has("OPERATOR_NAME")), address: lines(has("OPERATOR_ADDRESS").replaceAll("\\n", "\n")), contact: lines(has("OPERATOR_CONTACT")) }
  if (missing.length) return { missing, ...(operator.name && operator.address && operator.contact && { operator }) }
  return {
    id: has("GITHUB_CLIENT_ID"), secret: has("GITHUB_CLIENT_SECRET"), url: url!.origin, operator,
    // Only the tests change these: they bring their own stand-in for GitHub.
    github: site(env.GITHUB_URL)?.origin ?? "https://github.com", api: site(env.GITHUB_API_URL)?.origin ?? "https://api.github.com",
  }
}

/** `prices`: what is on sale, empty if nothing is. The rest also serves those who bought something earlier, whether or not anything is on sale. */
export type Shop = { prices: Prices; sumup?: SumUpSettings; smtp?: string; from?: string; owner?: string; missing: string[]
  /** Where payments are copied to for bookkeeping, or what is missing for it if only a part is set */
  ninja?: NinjaSettings; ninjaMissing?: string[] }

/** Selling needs all of it. `accounts`: whether people can sign in. */
export function shop(env: Record<string, string | undefined>, accounts: boolean): Shop {
  const has = (k: string) => env[k]?.trim() ?? "", missing: string[] = [], smtp = URL.parse(has("SMTP_URL"))
  const on = (k: string) => { const v = has(k); if (v && v !== "0" && v !== "1") missing.push(`${k} (it must be 1 or 0)`); return v === "1" }
  const wanted = on("PAYMENTS"), subscriptions = on("SUBSCRIPTIONS"), mail = !!smtp && ["smtp:", "smtps:"].includes(smtp.protocol) && !!smtp.hostname
  const price = (k: string, or: string): number | undefined => {
    const text = env[k] === undefined ? or : has(k)
    if (!text) return undefined // not on sale
    if (/^\d{1,5}([.,]\d{1,2})?$/.test(text) && Number(text.replace(",", ".")) >= 1) return Math.round(Number(text.replace(",", ".")) * 100)
    missing.push(`${k} (it must be an amount in euros of at least 1, such as 10 or 2.50)`)
  }
  const year = price("PRICE_YEAR", "10")
  const all: Record<Plan, number | undefined> = { month: price("PRICE_MONTH", "1"), year, lifetime: price("PRICE_LIFETIME", "25"), commercial: price("PRICE_COMMERCIAL", String((2 * (year ?? 1000)) / 100)) }
  if (!subscriptions) all.month = all.year = all.commercial = undefined
  const prices = Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)) as Prices
  if (!accounts) missing.push("the settings for accounts")
  for (const k of ["SUMUP_API_KEY", "SUMUP_MERCHANT_CODE", "SMTP_URL", "MAIL_FROM"]) if (!has(k)) missing.push(k)
  if (has("SMTP_URL") && !mail) missing.push("SMTP_URL (it must start with smtp:// or smtps://)")
  if (!Object.keys(prices).length && !missing.some((m) => m.startsWith("PRICE"))) missing.push("a price for something that is on sale (PRICE_LIFETIME, or PRICE_MONTH, PRICE_YEAR and PRICE_COMMERCIAL with SUBSCRIPTIONS=1)")
  const ninja = site(has("INVOICE_NINJA_URL")), token = has("INVOICE_NINJA_TOKEN"), asked = has("INVOICE_NINJA_URL")
  // Only the tests change this: they bring their own stand-in for SumUp.
  const own = site(env.SUMUP_URL)?.origin, owner = has("OPERATOR_EMAIL") || has("MAIL_FROM")
  return {
    prices: wanted && !missing.length ? prices : {}, missing: ["", "0"].includes(has("PAYMENTS")) ? [] : missing,
    ...(has("SUMUP_API_KEY") && has("SUMUP_MERCHANT_CODE") && { sumup: { key: has("SUMUP_API_KEY"), merchant: has("SUMUP_MERCHANT_CODE"), api: own ?? "https://api.sumup.com", script: `${own ?? "https://gateway.sumup.com"}/gateway/ecom/card/v2/sdk.js` } }),
    ...(mail && has("MAIL_FROM") && { smtp: has("SMTP_URL"), from: has("MAIL_FROM") }), ...(owner && { owner }),
    // With /api/v1 at the end it is the same place.
    ...(ninja && token ? { ninja: { url: (ninja.origin + ninja.pathname).replace(/\/+(api\/v1\/*)?$/, ""), token } }
      : (asked || token) && { ninjaMissing: [...(!asked ? ["INVOICE_NINJA_URL"] : !ninja ? ["INVOICE_NINJA_URL (it must start with https://)"] : []), ...(token ? [] : ["INVOICE_NINJA_TOKEN"])] }),
  }
}
