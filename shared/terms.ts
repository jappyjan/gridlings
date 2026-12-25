// Puts the terms of paid plans together. Their texts are in shared/lang/<language>/terms.ts: drafts, for the owner of the
// site to have checked. The same text is on /terms and in the mail that confirms an order.
import type { TermsTexts } from "./lang/en/terms.ts"
import { REMIND_DAYS, RETRY_DAYS, WITHDRAW_DAYS } from "./plans.ts"
import type { Site } from "./protocol.ts"
import { fill, sayIn, type Lang, type Value } from "./say.ts"

/** `id`: links lead to it */
export type Section = { title: string; id?: string; body: string[] }
type Facts = { operator?: Site["operator"]; terms: Pick<Site["terms"], "minis" | "freeDays" | "lockedDays"> }

/** `lang` must have learned the texts about plans. */
export function terms(f: Facts, x: TermsTexts, lang: Lang): Section[] {
  const days = (n: number): Value => ({ say: ["days", { n }] })
  const values: Record<string, Value> = {
    seller: f.operator ? `${f.operator.name}\n${f.operator.address}\n${f.operator.contact}` : x.noSeller,
    minis: f.terms.minis, free: days(f.terms.freeDays), locked: days(f.terms.lockedDays), noVat: sayIn(lang, ["plan.noVat"]), lifetime: sayIn(lang, ["plan.lifetimeMeans"]),
    withdraw: WITHDRAW_DAYS, remind: days(REMIND_DAYS), retry: RETRY_DAYS.slice(0, -1).join(", "), last: RETRY_DAYS.at(-1)!,
  }
  const filled = ({ title, id, body }: { title: string; id?: string; body: readonly string[] }): Section => ({ title, ...(id && { id }), body: body.map((text) => fill(text, values, lang)) })
  const [first, ...rest] = x.withdrawal.map(filled)
  return [...x.sections.map(filled), { ...first!, id: "withdrawal" }, ...rest]
}

/** server/letters.ts takes this apart again for the contract as PDF. */
export const asText = (sections: Section[], lang: Lang) => sections.map((s) => `${s.title.toLocaleUpperCase(lang)}\n\n${s.body.join("\n\n")}`).join("\n\n\n")
