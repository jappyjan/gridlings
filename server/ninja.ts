// Everything about Invoice Ninja: a copy of each payment and refund for the owner's bookkeeping. Buyers never see it, and nothing waits for it.
// Written for its version 5. The API is at https://api-docs.invoicing.co; what it does not say was read in the source of v5.13.
import { planName, type Plan } from "../shared/plans.ts"
import { NO_VAT } from "../shared/terms.ts"
import type { Accounts } from "./accounts.ts"
import type { Contracts, Q } from "./contracts.ts"
import { date } from "./letters.ts"
import { complain } from "./limits.ts"
import { PROVIDERS, Refused, Unsure, type Provider } from "./till.ts"

export type NinjaSettings = { url: string; token: string }
/** One invoice that is paid. A refund is one with a negative amount. `number` is ours and unique for ever. Amounts are in cents. */
export type Entry = { number: string; at: number; lines: { text: string; amount: number }[]; notes: string[]; reference: string }

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
/** All entries belong to this one customer. It has no address, so nothing can be sent to anybody. */
const BUYERS = { number: "GRIDLINGS", name: "Gridlings buyers" }
const DRAFT = "1", SENT = "2", PARTIAL = "3"
const cents = (v: unknown) => Math.round(Number(v) * 100)
const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }) // 2026-12-25

export class InvoiceNinja {
  #s: NinjaSettings
  #buyers: typeof BUYERS
  #customer?: string
  constructor(s: NinjaSettings, buyers = BUYERS) { this.#s = s; this.#buyers = buyers }

  /** Error texts name neither the address nor anything that was sent. */
  async #ask(path: string, body?: object): Promise<any> {
    let r: Response, text: string
    try {
      r = await fetch(`${this.#s.url}/api/v1/${path}`, {
        method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(30_000), body: body && JSON.stringify(body),
        headers: { "x-api-token": this.#s.token, "x-requested-with": "XMLHttpRequest", accept: "application/json", ...(body && { "content-type": "application/json" }) },
      })
      text = await r.text()
    } catch (e) { throw new Unsure(`Invoice Ninja did not answer (${(e as Error)?.name})`) }
    const answer = (() => { try { return JSON.parse(text) } catch { return null } })()
    if (r.ok && answer?.data) return answer.data
    // Which fields it did not like. Its own words could repeat what we sent.
    const fields = Object.keys(answer?.errors ?? {}).filter((k) => /^[\w.]{1,40}$/.test(k)).slice(0, 5).join(", "), why = `Invoice Ninja answered ${r.status}${fields ? ` (${fields})` : ""}`
    // A wrong token, or too many requests, has nothing to do with this one entry.
    throw r.ok || r.status >= 500 || [401, 403, 404, 408, 425, 429].includes(r.status) ? new Unsure(why) : new Refused(why)
  }
  /** Also what is archived there */
  async #find(what: "clients" | "invoices" | "payments", number: string): Promise<any> {
    const all = await this.#ask(`${what}?number=${encodeURIComponent(number)}`)
    if (!Array.isArray(all)) throw new Unsure("Invoice Ninja did not say what it has")
    return all.find((x) => x?.number === number)
  }
  async #buyer(): Promise<string> {
    if (this.#customer) return this.#customer
    const { number, name } = this.#buyers, there = (await this.#find("clients", number)) ?? (await this.#ask("clients", { number, name, currency_code: "EUR", contacts: [] }))
    // Every entry needs it, so this is not about one of them.
    if (there.is_deleted) throw new Unsure(`The customer ${number} was deleted in Invoice Ninja. Restore it there`)
    return (this.#customer = String(there.id))
  }

  /**
   * Can be repeated after a crash or a lost answer at any point. The payment is the last step, so once it is there, all of it is.
   * Until then the invoice is a draft, for which nobody is reminded. Its own way to refund would open the invoice again, as if it were not paid.
   */
  async record(e: Entry): Promise<void> {
    const { number } = e, total = e.lines.reduce((n, l) => n + l.amount, 0), paid = await this.#find("payments", number)
    if (paid) {
      if (!paid.is_deleted && cents(paid.applied) !== total) throw new Refused(`The payment ${number} is not complete in Invoice Ninja. Look at it there`)
      return
    }
    let invoice = await this.#find("invoices", number)
    if (!invoice) {
      const client_id = await this.#buyer()
      try {
        invoice = await this.#ask("invoices", {
          client_id, number, date: day.format(e.at), tax_name1: "", tax_rate1: 0, discount: 0, public_notes: e.notes.join("\n"),
          // Without a product key, or it would add one to the owner's products.
          line_items: e.lines.map((l) => ({ product_key: "", notes: l.text, quantity: 1, cost: l.amount / 100, tax_name1: "", tax_rate1: 0 })),
        })
      } catch (e) { this.#customer = undefined; throw e } // it may be gone
    }
    const status = String(invoice.status_id)
    // Paid, cancelled or deleted there by hand: that is the owner's decision.
    if (invoice.is_deleted || ![DRAFT, SENT, PARTIAL].includes(status)) return
    if (status !== DRAFT || cents(invoice.amount) !== total) throw new Refused(`The invoice ${number} was changed in Invoice Ninja before it was paid there. Look at it there`)
    await this.#ask("payments", {
      client_id: invoice.client_id, number, idempotency_key: number, date: day.format(e.at), amount: total / 100, transaction_reference: e.reference, email_receipt: false,
      invoices: [{ invoice_id: invoice.id, amount: total / 100 }],
    })
  }
}

/** What waits, one after the other. `n`: which refund of its payment it is */
type Waiting = { id: number; contract: string; plan: Plan; price: number; credit: number; country: string; provider: Provider; kind: string; state: string; reference: string; tx: string | null
  at: number; amount: number; covers_from: number | null; covers_until: number | null; n: number; tries: number }
const FAILING = "copies_failing_since", TOLD = "copies_told", TELL_MS = 3 * DAY, AGAIN_MS = 30 * DAY
const later = (tries: number) => Date.now() + Math.min(6 * HOUR, 5 * MINUTE * 2 ** tries)

export class Copies {
  #accounts: Accounts
  #contracts: Contracts
  #ninja: InvoiceNinja
  /** How often in a row nothing worked at all */
  #down = 0
  constructor(accounts: Accounts, contracts: Contracts, ninja: InvoiceNinja) { this.#accounts = accounts; this.#contracts = contracts; this.#ninja = ninja }

  #next(q: Q): { of: "payments" | "refunds"; w: Waiting } | undefined {
    const fields = "c.plan, c.price, c.credit, p.contract, p.country, p.provider, p.kind, p.state, p.reference, p.tx, p.covers_from, p.covers_until", now = Date.now()
    const w = q(`SELECT p.id, ${fields}, p.paid_at AS at, p.amount, 0 AS n, p.copy_tries AS tries FROM payments p JOIN contracts c ON c.id = p.contract
      WHERE p.copied_at IS NULL AND p.amount > 0 AND p.state IN ('paid', 'extra') AND p.copy_at <= ? ORDER BY p.copy_tries, p.copy_at, p.id LIMIT 1`).get(now) as Waiting | undefined
    // A refund follows its payment.
    const r = q(`SELECT r.id, ${fields}, r.done_at AS at, r.amount, (SELECT count(*) FROM refunds o WHERE o.payment = r.payment AND o.id <= r.id) AS n, r.copy_tries AS tries FROM refunds r JOIN payments p ON p.id = r.payment JOIN contracts c ON c.id = p.contract
      WHERE r.copied_at IS NULL AND r.state = 'done' AND r.copy_at <= ? AND p.copied_at IS NOT NULL ORDER BY r.copy_tries, r.copy_at, r.id LIMIT 1`).get(now) as Waiting | undefined
    // Whatever was tried least goes first. An entry that never works must not keep the others from their turn.
    return r && (!w || r.tries < w.tries) ? { of: "refunds", w: r } : w && { of: "payments", w }
  }
  #entry(w: Waiting): Entry {
    const plan = `Gridlings, ${planName(w.plan).toLowerCase()}, contract ${w.contract}${w.covers_from && w.covers_until ? `, ${date(w.covers_from)} to ${date(w.covers_until)}` : ""}`
    const common = { at: w.at, reference: w.tx ?? "", notes: [NO_VAT, `Buyer's country: ${w.country}`, `Paid with ${PROVIDERS[w.provider]}`] }
    if (w.n) return { ...common, number: `${w.reference}-R${w.n}`, lines: [{ text: `Refund for ${w.reference}: ${plan}`, amount: -w.amount }] }
    const off = w.kind === "first" ? w.credit : 0
    return { ...common, number: w.reference, lines: [{ text: `${plan}${w.state === "extra" ? ". Paid twice, so it goes back" : ""}`, amount: w.amount + off }, ...(off ? [{ text: "Unused time of the subscription before", amount: -off }] : [])] }
  }

  async run() {
    const accounts = this.#accounts
    while (accounts.latest) {
      const next = accounts.books((q) => this.#next(q))
      if (!next) break
      const { of, w } = next
      try {
        await this.#ninja.record(this.#entry(w))
        this.#down = 0
        accounts.books((q) => q(`UPDATE ${of} SET copied_at = ? WHERE id = ?`).run(Date.now(), w.id))
      } catch (e) {
        if (!(e instanceof Refused || e instanceof Unsure)) throw e
        complain(e.message, `${e.message}. ${this.#entry(w).number} is not copied yet, and is tried again.`)
        accounts.books((q) => {
          q(`UPDATE ${of} SET copy_tries = copy_tries + 1 WHERE id = ?`).run(w.id)
          // Maybe nothing works at the moment, so the others wait as well.
          if (e instanceof Unsure) for (const all of ["payments", "refunds"]) q(`UPDATE ${all} SET copy_at = max(copy_at, ?) WHERE copied_at IS NULL`).run(later(this.#down))
          q(`UPDATE ${of} SET copy_at = ? WHERE id = ?`).run(later(e instanceof Unsure ? Math.max(w.tries, this.#down) : w.tries), w.id)
          this.#failing(q, e.message, this.#entry(w).number)
        })
        if (e instanceof Unsure) { this.#down++; return }
      }
    }
    accounts.books((q) => { if (!["payments", "refunds"].some((t) => q(`SELECT 1 FROM ${t} WHERE copied_at IS NULL AND copy_tries > 0`).get())) q("DELETE FROM meta WHERE key IN (?, ?)").run(FAILING, TOLD) })
  }
  /** One mail for all of it, and another each month while it lasts: one entry that waits for the owner must not hide that later nothing works at all.
   * `number`: what could not be copied just now */
  #failing(q: Q, why: string, number: string) {
    const now = Date.now()
    q("INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)").run(FAILING, now)
    const at = (key: string) => q("SELECT value FROM meta WHERE key = ?").get(key)?.value as number | undefined, since = at(FAILING)!, told = at(TOLD)
    if (now - since < TELL_MS || (told && now - told < AGAIN_MS)) return
    q("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(TOLD, now)
    this.#contracts.tellOwner(q, "payments are not copied to Invoice Ninja", `Since ${date(since)} some payments or refunds could not be copied to Invoice Ninja. Buyers do not notice, nothing is lost, and it is tried again. While it lasts, you get a mail about it once a month.`, `The last one was ${number}: ${why}.`,
      "Please look in Invoice Ninja and in the log of the server. If nothing is copied at all, check INVOICE_NINJA_URL and INVOICE_NINJA_TOKEN.")
  }
}
