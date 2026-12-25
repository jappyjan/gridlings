// What billing.ts needs from whoever takes the payments. Only sumup.ts knows how SumUp does it.
import { EU, type Form, type Order, type Prices } from "../shared/plans.ts"

export type Provider = "sumup"
/** As buyers know it */
export const PROVIDERS: Record<Provider, string> = { sumup: "SumUp" }

/** Which plans are on sale in a country, and who takes the payment. The one place that decides it. */
export function offers(country: unknown, prices: Prices): { provider: Provider; prices: Prices } | null {
  return typeof country === "string" && EU.includes(country) ? { provider: "sumup", prices } : null
}

/** Nobody knows whether it happened: no answer, or the provider has a problem. Never a decline. */
export class Unsure extends Error {}
/** The provider understood and said no. */
export class Refused extends Error {}

/** One payment as the provider knows it. This, asked by the server itself, is the only proof that something was paid. */
export type Look = {
  /** failed: the latest try was declined. expired: it can never be paid any more. */
  state: "open" | "paid" | "failed" | "expired"
  reference: string; amount: number; currency: string
  /** It is a payment to us. */
  ours: boolean
  transaction?: string
  /** The saved card */
  card?: string
}

export interface Till {
  /** `reference` is unique for ever: asking again with the same one leads to the same payment, never to a second one. */
  prepare(p: { reference: string; amount: number; about: string; customer?: string; save?: boolean; until: number; back?: string; notify?: string }): Promise<string>
  /** The payment with this reference, if it was ever made. Makes none. */
  find(reference: string): Promise<string | null>
  look(checkout: string): Promise<Look>
  /** After this it can no longer be paid, unless the answer says that it already was. */
  close(checkout: string): Promise<Look>
  form(checkout: string): Form
  customer(id: string): Promise<void>
  /** Charges a saved card. What came of it is only known from look(). `present`: the buyer is there and can answer their bank. */
  charge(checkout: string, customer: string, card: string, present: boolean): Promise<Order["step"] | undefined>
  /** `amount` null: all of it */
  refund(transaction: string, amount: number | null): Promise<void>
  /** How much was given back so far */
  refunded(transaction: string): Promise<number>
  forgetCard(customer: string, card: string): Promise<void>
}
