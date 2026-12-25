// Everything that is particular to SumUp. Fields: https://developer.sumup.com/api
// It has no subscriptions of its own: it saves a card, and billing.ts decides when to charge it.
import * as http from "node:http"
import * as https from "node:https"
import type { Till, Look } from "./till.ts"
import { Refused, Unsure } from "./till.ts"

export type SumUpSettings = {
  key: string; merchant: string; api: string
  /** Where its payment form comes from */
  script: string
}
/** What only the page with the payment form may load */
export const sources = (s: Pick<SumUpSettings, "script">) => {
  const own = new URL(s.script).origin
  return own === "https://gateway.sumup.com" ? "https://gateway.sumup.com https://*.sumup.com https://static.sumup.com" : own // the tests' stand-in
}
/** The body of its notifications: which payment to look at. Nothing in it is believed. */
export const notified = (body: any): string | null => (body?.event_type === "CHECKOUT_STATUS_CHANGED" && typeof body.id === "string" ? body.id.slice(0, 100) : null)

const cents = (v: unknown) => Math.round(Number(v) * 100)
const part = encodeURIComponent

/**
 * Over HTTP/1.1, and each request on a connection of its own. fetch shares one HTTP/2 connection, which SumUp sometimes
 * closes ("enhance your calm") while a card is being charged. The answer is lost then, and with it the way to the bank.
 */
const send = (url: URL, method: string, headers: Record<string, string>, body?: string) => new Promise<{ status: number; text: string }>((ok, fail) => {
  const r = (url.protocol === "http:" ? http : https).request(url, {
    method, agent: false, signal: AbortSignal.timeout(20_000), headers: { ...headers, "user-agent": "node", ...(body !== undefined && { "content-length": String(Buffer.byteLength(body)) }) },
  }, (answer) => {
    const parts: Buffer[] = []
    answer.on("data", (d: Buffer) => parts.push(d)).on("error", fail).on("end", () => ok({ status: answer.statusCode!, text: Buffer.concat(parts).toString() }))
  })
  r.on("error", fail).end(body)
})

export class SumUp implements Till {
  #s: SumUpSettings
  constructor(s: SumUpSettings) { this.#s = s }

  /** Error texts name neither the address nor the content: both can hold tokens. */
  async #ask(method: string, path: string, body?: unknown, fine: number[] = []): Promise<{ status: number; body: any }> {
    const r = await send(new URL(this.#s.api + path), method, {
      authorization: `Bearer ${this.#s.key}`, accept: "application/json", ...(body !== undefined && { "content-type": "application/json" }),
    }, body === undefined ? undefined : JSON.stringify(body)).catch((e) => { throw new Unsure(`SumUp did not answer (${e?.code ?? e?.name})`) })
    // Nobody follows it, so nothing is known.
    if (r.status >= 300 && r.status < 400) throw new Unsure(`SumUp answered ${r.status}`)
    const answer = (() => { try { return JSON.parse(r.text) } catch { return null } })()
    if (r.status < 300 || fine.includes(r.status)) return { status: r.status, body: answer }
    const code = /^[\w-]{1,60}$/.exec(String(answer?.error_code ?? ""))?.[0], why = `SumUp answered ${r.status}${code ? ` ${code}` : ""}`
    // A wrong key or too many requests is our problem, not one of the card.
    throw r.status >= 500 || [401, 403, 408, 425, 429].includes(r.status) ? new Unsure(why) : new Refused(why)
  }

  async customer(id: string) { await this.#ask("POST", "/v0.1/customers", { customer_id: id }, [409]) }

  async prepare(p: Parameters<Till["prepare"]>[0]) {
    const { status, body } = await this.#ask("POST", "/v0.1/checkouts", {
      checkout_reference: p.reference, amount: p.amount / 100, currency: "EUR", merchant_code: this.#s.merchant, description: p.about,
      valid_until: new Date(p.until).toISOString(), ...(p.customer && { customer_id: p.customer }), ...(p.save && { purpose: "SETUP_RECURRING_PAYMENT" }),
      ...(p.back && { redirect_url: p.back }), ...(p.notify && { return_url: p.notify }),
    }, [409])
    if (status !== 409) {
      if (typeof body?.id !== "string") throw new Unsure("SumUp gave a payment no ID")
      return body.id as string
    }
    // It is there already: the answer to an earlier request was lost, or the database is older than it.
    const same = await this.find(p.reference)
    if (!same) throw new Unsure("SumUp knows a payment but does not show it")
    return same
  }
  async find(reference: string) {
    const { body: list } = await this.#ask("GET", `/v0.1/checkouts?checkout_reference=${part(reference)}`)
    if (!Array.isArray(list)) throw new Unsure("SumUp did not say whether it knows a payment")
    const same = list.find((c) => c?.checkout_reference === reference)
    return typeof same?.id === "string" ? (same.id as string) : null
  }

  #read(c: any): Look {
    const state = ({ PAID: "paid", FAILED: "failed", EXPIRED: "expired", PENDING: "open" } as const)[c?.status as "PAID"]
    if (!state) throw new Unsure("SumUp did not say how a payment stands")
    const done = Array.isArray(c.transactions) ? c.transactions.find((t: any) => t?.status === "SUCCESSFUL") : null
    const transaction = c.transaction_id ?? done?.id, card = c.payment_instrument?.token, mandate = c.mandate?.status
    return {
      state, reference: String(c.checkout_reference), amount: cents(c.amount), currency: String(c.currency), ours: c.merchant_code === this.#s.merchant,
      ...(typeof transaction === "string" && { transaction }), ...(typeof card === "string" && card && (mandate === undefined || mandate === "active") && { card }),
    }
  }
  async look(checkout: string) { return this.#read((await this.#ask("GET", `/v0.1/checkouts/${part(checkout)}`)).body) }
  async close(checkout: string) {
    // Refused means that it was paid, declined or closed already. Then only looking tells which.
    await this.#ask("DELETE", `/v0.1/checkouts/${part(checkout)}`).catch((e) => { if (!(e instanceof Refused)) throw e })
    return this.look(checkout)
  }
  form(checkout: string) { return { script: this.#s.script, checkout } }

  async charge(checkout: string, customer: string, card: string, present: boolean) {
    const { body } = await this.#ask("PUT", `/v0.1/checkouts/${part(checkout)}`, {
      payment_type: "card", token: card, customer_id: customer, credentials_on_file: { initiator: present ? "customer" : "merchant", usage: "recurring" },
    })
    const next = body?.next_step, url = URL.parse(String(next?.url ?? "")), local = this.#s.api.startsWith("http:")
    if (!next) return
    if (!url || !(url.protocol === "https:" || (local && url.protocol === "http:"))) throw new Unsure("SumUp asked for a step that cannot be done here")
    const fields = Object.fromEntries(Object.entries(next.payload ?? {}).map(([k, v]) => [k, String(v)]))
    return { url: url.href, method: next.method === "GET" ? "GET" : "POST", fields }
  }

  /** Mind the units: this one wants cents, everything else euros. */
  async refund(transaction: string, amount: number | null) {
    await this.#ask("POST", `/v1.0/merchants/${part(this.#s.merchant)}/payments/${part(transaction)}/refunds`, amount === null ? {} : { amount })
  }
  /** The status of the transaction stays SUCCESSFUL after a refund. Only its events tell. */
  async refunded(transaction: string) {
    const { body } = await this.#ask("GET", `/v2.1/merchants/${part(this.#s.merchant)}/transactions?id=${part(transaction)}`)
    // The same events, once short and once in detail
    const lists = [body?.events, body?.transaction_events].filter(Array.isArray)
    // Without them we cannot know. Then nothing may be refunded a second time.
    if (!lists.length) throw new Unsure("SumUp did not show the events of a payment")
    return Math.max(...lists.map((l) => l.filter((e) => (e?.type ?? e?.event_type) === "REFUND" && e.status !== "FAILED").reduce((n, e) => n + Math.abs(cents(e.amount)), 0)))
  }
  async forgetCard(customer: string, card: string) {
    // 404: it is gone already.
    await this.#ask("DELETE", `/v0.1/customers/${part(customer)}/payment-instruments/${part(card)}`, undefined, [404])
  }
}
