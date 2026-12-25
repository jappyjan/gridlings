// What was bought, and every way it can change. Nothing here waits for anything: each function runs inside one
// transaction of the database, so a contract, its payments, refunds and mails always change together.
import { randomInt } from "node:crypto"
import type { StatementSync } from "node:sqlite"
import { addMonths, isYearly, KEEP_YEARS, REMIND_DAYS, RETRY_DAYS, startsOver, unused, WITHDRAW_DAYS, type Contract, type Plan } from "../shared/plans.ts"
import * as letters from "./letters.ts"
import type { From, Letter, Stays } from "./letters.ts"
import { complain, Refusal } from "./limits.ts"
import type { Paper, Receipt } from "./papers.ts"
import type { Look, Provider } from "./till.ts"

export type Q = (sql: string) => StatementSync
/** One row of `contracts`; database.ts says what everything means. */
export type Row = {
  id: string; account: string | null; provider: Provider; country: string; email: string | null; plan: Plan; price: number; credit: number; replaces: string | null; unused: number | null
  state: "open" | "active" | "ended"; created_at: number; started_at: number | null; ended_at: number | null; why: Why | null
  period: number; paid_from: number | null; paid_until: number | null; anchor: number | null; anchor_period: number | null
  retry_at: number | null; failing_since: number | null; unclear: number; cancelled_at: number | null; wanted: number | null; ends_at: number | null; disputed_at: number | null; reminded: number
  customer: string | null; card: string | null; confirmation: string | null
}
export type Pay = {
  id: number; contract: string; provider: Provider; country: string; kind: "card" | "first" | "renewal"; period: number; reference: string; amount: number; currency: string
  state: "new" | "open" | "paid" | "extra" | "failed" | "dropped"; created_at: number; valid_until: number; sent_at: number | null; paid_at: number | null; look_at: number | null
  covers_from: number | null; covers_until: number | null; checkout: string | null; tx: string | null
}
/** abandoned: never paid. double: paid, but there was a plan already. */
type Why = "abandoned" | "double" | "cancelled" | "unpaid" | "withdrawn" | "upgraded" | "chargeback" | "deleted"

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
/** If a renewal comes later than this, nobody pays for the time that has passed. A bit more than the last regular try, which must not count as late. */
const LATE_MS = (RETRY_DAYS.at(-1)! + 0.5) * DAY
/** After this the owner hears of renewals that nobody could even try. */
const STUCK_MS = 3 * DAY
/** So long may an order for another plan that is not paid yet hold up a renewal. */
const WAIT_MS = 6 * HOUR
/** One that was only just made gets the time to pay it, but not for ever by ordering again and again. */
const FORM_MS = 2 * HOUR, WAIT_MOST_MS = DAY
/** After this nobody waits for a mail any more. */
const MAIL_MS = 30 * DAY
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

/** As people type it: gl abcde fghjk */
export const cleanNumber = (v: unknown) => { const s = typeof v === "string" ? v.slice(0, 100).toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^GL/, "") : ""; return `GL-${s.slice(0, 5)}-${s.slice(5)}` }
/** Null if mail cannot be sent there. */
export function cleanEmail(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim() : ""
  return s.length <= 254 && /^[^\s@<>()[\]\\,;:"\u0000-\u001f\u007f]{1,64}@[^\s@<>()[\]\\,;:"\u0000-\u001f\u007f]+\.[^\s@<>()[\]\\,;:".\u0000-\u001f\u007f]{2,}$/.test(s) ? s : null
}
export const sameEmail = (a: string | null, b: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

export class Contracts {
  #from: From
  #owner?: string
  constructor(from: From, owner?: string) { this.#from = from; this.#owner = owner }

  // ---- reading ----

  get(q: Q, id: string) { return q("SELECT * FROM contracts WHERE id = ?").get(id) as Row | undefined }
  of(q: Q, account: string, state: "open" | "active") { return q("SELECT * FROM contracts WHERE account = ? AND state = ?").get(account, state) as Row | undefined }
  ended(q: Q, account: string) { return q("SELECT * FROM contracts WHERE account = ? AND state = 'ended' AND started_at IS NOT NULL ORDER BY ended_at DESC").all(account) as Row[] }
  payment(q: Q, id: number) { return q("SELECT * FROM payments WHERE id = ?").get(id) as Pay | undefined }
  payments(q: Q, contract: string) { return q("SELECT * FROM payments WHERE contract = ? ORDER BY id").all(contract) as Pay[] }
  granted(q: Q, account: string | null) { return q("SELECT plan FROM accounts WHERE id = ?").get(account)?.plan === "unlimited" }
  /** Lifetime that goes on once this contract has ended: before that it waits, right after it is active again. */
  #lifetime(q: Q, c: Row) { const old = c.replaces ? this.get(q, c.replaces) : undefined; return old?.plan === "lifetime" && old.account && (old.why === "upgraded" || old.state === "active") ? old : undefined }
  /** Why all minis stay although this contract ends */
  #stays(q: Q, c: Row): Stays { return this.granted(q, c.account) ? "granted" : this.#lifetime(q, c) ? "lifetime" : undefined }
  /** Also what is only on its way back */
  refunded(q: Q, payment: number) { return q("SELECT coalesce(sum(amount), 0) n FROM refunds WHERE payment = ?").get(payment)!.n as number }

  #onItsWay(q: Q, payment: number) { return q("SELECT coalesce(sum(amount), 0) n FROM refunds WHERE payment = ? AND state <> 'done'").get(payment)!.n as number }

  /** The first payment, or lifetime. The 14th day counts as a whole. */
  mayWithdraw(c: Row, now: number) { return c.state === "active" && c.period === 1 && now < c.started_at! + (WITHDRAW_DAYS + 1) * DAY }
  /** Whether it may be charged for another period */
  renews(c: Row, now: number) { return c.state === "active" && !c.ends_at && !c.disputed_at && (!c.wanted || c.wanted > now) }
  /** What the days left are worth */
  left(c: Row, now: number) { return c.plan !== "lifetime" && c.state === "active" && c.paid_until! > now ? unused(c.price, c.paid_from!, c.paid_until!, now) : 0 }
  mayEndNow(c: Row, now: number) { return isYearly(c.plan) && c.period > 1 && c.state === "active" && c.paid_until! > now }

  /** As its owner may see it */
  view(q: Q, c: Row, now: number): Contract {
    const running = c.state === "active", renews = running && c.plan !== "lifetime" && !c.ends_at
    return {
      id: c.id, plan: c.plan, price: c.price, startedAt: c.started_at!, email: c.email ?? "",
      ...(renews && { next: { at: c.retry_at ?? c.paid_until!, amount: c.price, ...(c.failing_since && { failed: true }), ...(c.paid_until! <= now && { due: true }) } }),
      ...(running && c.ends_at && { endsAt: c.ends_at }), ...(renews && c.wanted && { wanted: c.wanted }),
      ...(this.mayWithdraw(c, now) && { withdrawUntil: c.started_at! + WITHDRAW_DAYS * DAY }),
      ...(this.mayEndNow(c, now) && { endNow: this.left(c, now) }), ...(c.plan === "lifetime" && c.why === "upgraded" && { waits: true as const }),
      payments: this.payments(q, c.id).filter((p) => p.amount > 0 && (p.state === "paid" || p.state === "extra")).map((p) => ({
        id: p.id, at: p.paid_at!, amount: p.amount, refunded: this.refunded(q, p.id), ...(this.#onItsWay(q, p.id) && { onItsWay: this.#onItsWay(q, p.id) }),
        ...(p.covers_from && p.covers_until && { from: p.covers_from, until: p.covers_until }), ...(p.state === "extra" && { twice: true }),
      })).reverse(),
    }
  }
  receipt(q: Q, p: Pay): Receipt { const c = this.get(q, p.contract)!; return letters.receipt(this.#from, { ...c, credit: p.kind === "first" ? c.credit : 0 }, this.#paid(p), q("SELECT amount, done_at AS at FROM refunds WHERE payment = ? AND state = 'done' ORDER BY id").all(p.id) as { amount: number; at: number }[], this.#onItsWay(q, p.id)) }
  /** What goes with a mail about a payment. `body`: the mail, which says what was agreed */
  papers(q: Q, payment: number, body: string): Paper[] {
    const p = this.payment(q, payment)
    return p ? [this.receipt(q, p), ...(p.kind === "first" ? [letters.agreement(p.contract, body)] : [])] : []
  }
  #paid(p: Pay) { return { receipt: p.reference, at: p.paid_at!, amount: p.amount, tx: p.tx, from: p.covers_from, until: p.covers_until } }

  // ---- mail ----

  /** `receipt`: the payment it is about, whose papers go with it */
  send(q: Q, to: string | null, l: Letter, receipt: number | null = null) {
    if (to) q("INSERT INTO mails (recipient, subject, body, created_at, next_at, receipt) VALUES (?, ?, ?, ?, ?, ?)").run(to, l.subject, l.body, Date.now(), Date.now(), receipt)
  }
  tellOwner(q: Q, subject: string, ...text: string[]) { this.send(q, this.#owner ?? null, { subject: `Gridlings: ${subject}`, body: text.join("\n\n") + "\n" }) }

  // ---- ordering ----

  open(q: Q, o: { account: string; provider: Provider; country: string; email: string; plan: Plan; price: number; replaces?: Row; customer: string }): Row {
    const now = Date.now(), credit = o.replaces ? this.left(o.replaces, now) : 0
    let id: string
    do id = cleanNumber(Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join(""))
    while (this.get(q, id))
    q("INSERT INTO contracts (id, account, provider, country, email, plan, price, credit, replaces, unused, created_at, customer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, o.account, o.provider, o.country, o.email, o.plan, o.price, credit, o.replaces?.id ?? null, o.replaces ? Math.max(0, o.replaces.paid_until! - now) : null, now, o.customer)
    return this.get(q, id)!
  }
  /** Written down before the provider hears of it. The same try always has the same reference, also after a crash or a restored backup. */
  try(q: Q, c: Row, kind: Pay["kind"], period: number, amount: number, validMs: number): Pay {
    const now = Date.now(), n = (q("SELECT count(*) n FROM payments WHERE contract = ? AND kind = ? AND period = ?").get(c.id, kind, period)!.n as number) + 1
    const { lastInsertRowid } = q("INSERT INTO payments (contract, provider, country, kind, period, reference, amount, created_at, valid_until, look_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(c.id, c.provider, c.country, kind, period, `${c.id}-${kind[0]!.toUpperCase()}${period}-${n}`, amount, now, now + validMs, now + MINUTE)
    return this.payment(q, Number(lastInsertRowid))!
  }
  opened(q: Q, p: Pay, checkout: string) { q("UPDATE payments SET checkout = ?, state = 'open' WHERE id = ? AND state = 'new'").run(checkout, p.id) }
  /** Only one gets true, and only that one may charge the card. */
  claim(q: Q, p: Pay) { return !!q("UPDATE payments SET sent_at = ? WHERE id = ? AND sent_at IS NULL AND state = 'open'").run(Date.now(), p.id).changes }
  lookLater(q: Q, p: Pay, ms: number) { q("UPDATE payments SET look_at = ? WHERE id = ?").run(Date.now() + ms, p.id) }

  // ---- what became of a payment ----

  /** The provider says that it is paid. Whatever happened meanwhile: it counts once, or it goes back. */
  received(q: Q, id: number, look: Look) {
    const p = this.payment(q, id)
    if (!p || p.state === "paid" || p.state === "extra") return
    const c = this.get(q, p.contract)!, now = Date.now(), done = (state: Pay["state"], from: number | null = null, until: number | null = null) =>
      q("UPDATE payments SET state = ?, paid_at = ?, tx = ?, look_at = NULL, covers_from = ?, covers_until = ? WHERE id = ?").run(state, now, look.transaction ?? null, from, until, p.id)
    if (p.kind === "card") {
      done(look.card ? "paid" : "failed")
      if (!look.card) return
      // For an order that waits for it, or in place of the card so far
      if (c.account && (c.state === "open" || (c.state === "active" && !c.ends_at))) {
        if (c.card && c.card !== look.card) this.#forget(q, c)
        q("UPDATE contracts SET card = ?, retry_at = CASE WHEN failing_since IS NULL THEN retry_at ELSE ? END WHERE id = ?").run(look.card, now, c.id)
        if (c.state === "active") this.send(q, c.email, letters.cardChanged(this.#from, c, !!c.failing_since))
      } else this.#forget(q, { ...c, card: look.card })
      return
    }
    const other = q("SELECT 1 FROM payments WHERE contract = ? AND period = ? AND kind <> 'card' AND id <> ? AND state IN ('new', 'open', 'paid')").get(c.id, p.period, p.id)
    const running = c.account ? this.of(q, c.account, "active") : undefined
    // Money for the time that was taken off the price went back meanwhile, or more time was paid for. Then the price is wrong.
    const before = c.replaces && p.kind === "first" ? this.get(q, c.replaces) : undefined
    const spent = !!before && (!!q("SELECT 1 FROM payments WHERE contract = ? AND kind = 'renewal' AND state = 'paid' AND paid_at >= ?").get(before.id, c.created_at) || (c.credit > 0 && (!!before.disputed_at || !!q("SELECT 1 FROM refunds r JOIN payments p ON p.id = r.payment WHERE p.contract = ? AND p.state = 'paid' AND r.created_at >= ?").get(before.id, c.created_at))))
    const fits = !other && !spent && !!c.account && (p.kind === "first" ? !c.started_at && (c.plan === "lifetime" || !!c.card) && (!running || running.id === c.replaces) : c.state === "active" && !c.ends_at && p.period === c.period + 1)
    if (!fits) {
      done("extra")
      this.refund(q, p.id, p.amount)
      if (c.state !== "active" && !c.started_at) { this.#forget(q, c); q("UPDATE contracts SET state = 'ended', ended_at = ?, why = 'double' WHERE id = ?").run(now, c.id) }
      return this.send(q, c.email, letters.paidTwice(this.#from, c, p.amount))
    }
    // Paid far too late, after an outage: the time that has passed is not charged for.
    const late = p.kind === "renewal" && now - c.paid_until! > LATE_MS, start = p.kind === "first" || late
    const anchor = start ? now : c.anchor!, anchorPeriod = start ? p.period : c.anchor_period!, months = isYearly(c.plan) ? 12 : 1
    const at = (period: number) => addMonths(anchor, (period - anchorPeriod) * months), from = c.plan === "lifetime" ? null : at(p.period), until = c.plan === "lifetime" ? null : at(p.period + 1)
    done("paid", from, until)
    if (p.kind === "first" && running) this.#end(q, running, "upgraded")
    q(`UPDATE contracts SET state = 'active', ended_at = NULL, why = NULL, started_at = coalesce(started_at, ?), period = ?, paid_from = ?, paid_until = ?, anchor = ?, anchor_period = ?,
      retry_at = NULL, failing_since = NULL, unclear = 0 WHERE id = ?`).run(now, p.period, from, until, anchor, anchorPeriod, c.id)
    const paid = this.#paid(this.payment(q, p.id)!)
    if (p.kind === "first") {
      const l = letters.confirmed(this.#from, c, paid, c.email ?? "", !!this.#lifetime(q, c))
      q("UPDATE contracts SET confirmation = ? WHERE id = ?").run(letters.withFiles(l.body, "", [], []), c.id)
      return this.send(q, c.email, l, p.id)
    }
    const last = !!c.wanted && until! >= c.wanted
    if (last) { this.#forget(q, c); q("UPDATE contracts SET ends_at = ?, card = NULL WHERE id = ?").run(until, c.id) }
    this.send(q, c.email, letters.renewed(this.#from, c, paid, last), p.id)
  }

  /** The provider says that the bank refused it. */
  declined(q: Q, id: number) {
    const news = q("UPDATE payments SET state = 'failed' WHERE id = ? AND state IN ('new', 'open')").run(id).changes
    q("UPDATE payments SET look_at = NULL WHERE id = ?").run(id)
    if (!news) return
    const p = this.payment(q, id)!, c = this.get(q, p.contract)!, now = Date.now()
    if (p.kind !== "renewal" || c.state !== "active" || c.ends_at) return
    // The days count from the due date, or from the first try if that was later because of us.
    const since = c.failing_since ?? (now - c.paid_until! < DAY ? c.paid_until! : now)
    // Another card was saved while this one was still being tried: it gets its turn at once.
    if (p.sent_at && q("SELECT 1 FROM payments WHERE contract = ? AND kind = 'card' AND state = 'paid' AND paid_at >= ?").get(c.id, p.sent_at)) return void q("UPDATE contracts SET failing_since = ?, retry_at = ?, unclear = 0 WHERE id = ?").run(since, now, c.id)
    const again = RETRY_DAYS.map((d) => since + d * DAY).find((t) => t > now + HOUR)
    if (!again) {
      this.#end(q, c, "unpaid")
      return this.send(q, c.email, letters.over(this.#from, c, now, "unpaid", 0, this.#stays(q, c)))
    }
    q("UPDATE contracts SET failing_since = ?, retry_at = ?, unclear = 0 WHERE id = ?").run(since, again, c.id)
    this.send(q, c.email, letters.declined(this.#from, c, again))
  }

  /** It can never be paid any more, and nobody declined it: given up, too late, or the provider had a problem. Looked at once more later, to be sure. */
  dropped(q: Q, id: number) {
    const p = this.payment(q, id)
    if (!p) return
    if (p.state === "failed" || p.state === "dropped") return void q("UPDATE payments SET look_at = NULL WHERE id = ?").run(id)
    if (p.state !== "new" && p.state !== "open") return
    const now = Date.now(), c = this.get(q, p.contract)!
    q("UPDATE payments SET state = 'dropped', look_at = ? WHERE id = ?").run(p.checkout ? now + HOUR : null, id)
    if (c.state === "open" && p.kind !== "renewal") return this.giveUp(q, c)
    // One that never went out, because the provider was away, can be tried again at once.
    if (p.kind !== "renewal" || c.state !== "active" || !p.sent_at) return
    q("UPDATE contracts SET unclear = unclear + 1, retry_at = ? WHERE id = ?").run(now + Math.min(DAY, HOUR * 2 ** c.unclear), c.id)
    if (c.unclear + 1 === 3) this.tellOwner(q, `cannot charge ${c.id}`, `Three tries to renew ${c.id} came to nothing, and none of them was declined by a bank. The plan goes on and it is tried again every day.`, "Please look at your account with the payment provider, and at the log of the server.")
  }
  /** The provider cannot be reached for days, or does not take our key. Nobody is told by a decline then, and the plans go on without being paid. */
  stuck(q: Q) {
    const all = q("SELECT id FROM contracts WHERE state = 'active' AND plan <> 'lifetime' AND ends_at IS NULL AND card IS NOT NULL AND failing_since IS NULL AND unclear < 3 AND paid_until < ?").all(Date.now() - STUCK_MS) as { id: string }[]
    if (!all.length) return
    // As after three tries that came to nothing: said once, until a charge works again
    for (const { id } of all) q("UPDATE contracts SET unclear = 3 WHERE id = ?").run(id)
    this.tellOwner(q, "subscriptions cannot be renewed", `These subscriptions should have been charged ${STUCK_MS / DAY} days ago, but the payment provider could not be asked to do it. The plans go on, and it is tried again.`, all.map((c) => c.id).join("\n"), "Please look at the log of the server, at the settings of the payment provider, and at your account there.")
  }
  /** An order that will not be paid */
  giveUp(q: Q, c: Row) {
    if (!q("UPDATE contracts SET state = 'ended', ended_at = ?, why = 'abandoned', card = NULL WHERE id = ? AND state = 'open'").run(Date.now(), c.id).changes) return
    this.#forget(q, c)
  }

  // ---- ending ----

  #end(q: Q, c: Row, why: Why) {
    const now = Date.now()
    q("UPDATE contracts SET state = 'ended', ended_at = ?, why = ?, card = NULL, retry_at = NULL WHERE id = ?").run(now, why, c.id)
    this.#forget(q, c)
    if (why === "upgraded" || !c.account) return
    const lifetime = this.#lifetime(q, c)
    if (lifetime) return void q("UPDATE contracts SET state = 'active', ended_at = NULL, why = NULL WHERE id = ?").run(lifetime.id)
    q("UPDATE accounts SET free_since = ? WHERE id = ?").run(now, c.account)
    if (startsOver(why)) q("UPDATE minis SET kept_at = ? WHERE owner = ? AND kept_at IS NOT NULL").run(now, c.account)
  }
  #forget(q: Q, c: Row) { if (c.card && c.customer) q("INSERT INTO old_cards (provider, customer, card, next_at) VALUES (?, ?, ?, ?)").run(c.provider, c.customer, c.card, Date.now()) }
  /** Written down here, carried out by billing.ts. Never more than was paid. */
  refund(q: Q, payment: number, amount: number): number {
    const most = this.payment(q, payment)!.amount - this.refunded(q, payment), n = Math.min(amount, most), now = Date.now()
    if (n > 0) q("INSERT INTO refunds (payment, amount, created_at, next_at) VALUES (?, ?, ?, ?)").run(payment, n, now, now)
    return Math.max(0, n)
  }
  #current(q: Q, c: Row) { return q("SELECT * FROM payments WHERE contract = ? AND period = ? AND kind <> 'card' AND state = 'paid'").get(c.id, c.period) as Pay | undefined }

  /** Before money goes back: an order that takes the same time off its price must not be paid any more. */
  #stopUpgrade(q: Q, c: Row) {
    const o = c.account ? this.of(q, c.account, "open") : undefined
    if (o?.replaces !== c.id) return
    this.giveUp(q, o)
    q("UPDATE payments SET look_at = ? WHERE state IN ('new', 'open') AND contract = ?").run(Date.now(), o.id)
  }

  /** Returns when it ends. `wanted`: not before that day. `own`: what the person wrote, for their own mail. `repeat`: answer also if nothing changes. */
  cancel(q: Q, c: Row, wanted?: number, own = "", repeat = false): number | null {
    if (c.state !== "active" || c.plan === "lifetime") throw new Refusal(409, "There is no subscription to cancel.")
    const now = Date.now()
    if (c.ends_at) {
      if (repeat) this.send(q, c.email, letters.receivedFor(this.#from, c, "cancellation", now, `It was cancelled before, and ends on ${letters.time(c.ends_at)}.`, own))
      return c.ends_at
    }
    if (wanted && wanted > c.paid_until! && wanted > now) {
      q("UPDATE contracts SET cancelled_at = ?, wanted = ? WHERE id = ?").run(now, wanted, c.id)
      if (repeat || !c.wanted) this.send(q, c.email, letters.cancelledFor(this.#from, c, now, wanted, c.paid_until!, own))
      return null
    }
    const ends = Math.max(c.paid_until!, now)
    this.#forget(q, c)
    q("UPDATE contracts SET cancelled_at = ?, ends_at = ?, wanted = NULL, card = NULL, retry_at = NULL, failing_since = NULL WHERE id = ?").run(now, ends, c.id)
    this.send(q, c.email, letters.cancelled(this.#from, c, now, ends, this.mayEndNow(c, now), this.#stays(q, c), own))
    return ends
  }
  /** From the second year on. Returns what goes back. */
  endNow(q: Q, c: Row, quiet = false, own = ""): number {
    const now = Date.now(), p = this.#current(q, c)
    if (!this.mayEndNow(c, now) || !p) throw new Refusal(409, "This subscription cannot be ended at once. You can cancel it for the end of the paid period.")
    this.#stopUpgrade(q, c)
    const back = this.refund(q, p.id, this.left(c, now))
    this.#end(q, c, "cancelled")
    if (!quiet) this.send(q, c.email, letters.over(this.#from, c, now, "now", back, this.#stays(q, c), own))
    return back
  }
  /** Returns what goes back. */
  withdraw(q: Q, c: Row, quiet = false, own = ""): number {
    const now = Date.now(), p = this.#current(q, c)
    if (!this.mayWithdraw(c, now) || !p) throw new Refusal(409, `The ${WITHDRAW_DAYS} days to withdraw are over.`)
    this.#stopUpgrade(q, c)
    const back = this.refund(q, p.id, p.amount)
    this.#end(q, c, "withdrawn")
    // The time that was taken off the price is not lost.
    const old = this.#before(q, c, now), until = old?.paid_until ?? null
    if (old) q("UPDATE contracts SET state = 'active', ended_at = NULL, why = NULL, cancelled_at = ?, ends_at = ?, paid_from = ?, paid_until = ?, wanted = NULL, failing_since = NULL WHERE id = ?")
      .run(now, until, old.paid_from, until, old.id)
    if (!quiet) this.send(q, c.email, letters.withdrawn(this.#from, c, now, back, until, this.#stays(q, c), own))
    return back
  }
  /** The subscription that this contract replaced, as it is back after withdrawing from this one now */
  #before(q: Q, c: Row, now: number): Row | undefined {
    const old = c.replaces ? this.get(q, c.replaces) : undefined
    if (old?.why !== "upgraded" || !old.account || !c.unused) return undefined
    const until = now + c.unused
    return { ...old, state: "active", paid_from: until - (old.paid_until! - old.paid_from!), paid_until: until }
  }
  /** Until when that would go on */
  restores(q: Q, c: Row, now: number) { return this.mayWithdraw(c, now) ? this.#before(q, c, now)?.paid_until ?? undefined : undefined }
  /** What deleting the account gives back */
  whenDeleted(q: Q, account: string): number {
    const c = this.of(q, account, "active"), now = Date.now()
    if (!c) return 0
    if (!this.mayWithdraw(c, now)) return this.mayEndNow(c, now) ? this.left(c, now) : 0
    // The subscription from before is back for a moment, and may give something back, too. Lifetime does not: it can only wait once nobody can withdraw from it.
    const first = this.#current(q, c)?.amount ?? 0, before = this.#before(q, c, now)
    return first + (!before ? 0 : this.mayWithdraw(before, now) ? before.price : this.mayEndNow(before, now) ? this.left(before, now) : 0)
  }
  /** The account is being deleted. Only what bookkeeping needs stays, and leads to nobody. */
  leave(q: Q, account: string) {
    const now = Date.now(), first = this.of(q, account, "active"), waiting = this.of(q, account, "open")
    let back = 0
    for (let c = first; c; c = this.of(q, account, "active")) {
      if (this.mayWithdraw(c, now)) back += this.withdraw(q, c, true)
      else if (this.mayEndNow(c, now)) back += this.endNow(q, c, true)
      else this.#end(q, c, "deleted")
    }
    if (first) this.send(q, first.email, letters.accountDeleted(this.#from, first, now, back))
    if (waiting) this.giveUp(q, waiting)
    // What may still be paid is closed next, or goes back.
    q("UPDATE payments SET look_at = ? WHERE state IN ('new', 'open') AND contract IN (SELECT id FROM contracts WHERE account = ?)").run(now, account)
    q("UPDATE contracts SET account = NULL, email = NULL, card = NULL, confirmation = NULL WHERE account = ?").run(account)
  }

  // ---- what time brings ----

  /** Everything that needs nobody else. Returns whether a plan has ended. */
  pass(q: Q): boolean {
    const now = Date.now(), due = q(`SELECT * FROM contracts WHERE id IN (
      SELECT id FROM contracts WHERE state = 'active' AND ends_at <= ?1 UNION ALL SELECT id FROM contracts WHERE state = 'active' AND disputed_at IS NOT NULL
      -- Cancelled for a day that has come before anybody could charge for it, such as after an outage
      UNION ALL SELECT id FROM contracts c WHERE state = 'active' AND paid_until <= ?1 AND wanted <= ?1 AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.contract = c.id AND p.kind = 'renewal' AND p.state IN ('new', 'open')))`).all(now) as Row[]
    for (const c of due) {
      const stays = this.#stays(q, c)
      if (c.disputed_at) this.#stopUpgrade(q, c)
      this.#end(q, c, c.disputed_at ? "chargeback" : "cancelled")
      this.send(q, c.email, c.disputed_at ? letters.chargedBack(this.#from, c, now, stays) : letters.over(this.#from, c, now, "cancelled", 0, stays))
    }
    for (const c of q("SELECT * FROM contracts WHERE state = 'active' AND plan IN ('year', 'commercial') AND ends_at IS NULL AND reminded < period AND paid_until > ?1 AND paid_until <= ?1 + ?2").all(now, REMIND_DAYS * DAY) as Row[]) {
      q("UPDATE contracts SET reminded = period WHERE id = ?").run(c.id)
      this.send(q, c.email, letters.reminder(this.#from, c, c.paid_until!))
    }
    // Declined, or the card was saved and nobody came back to pay with it
    for (const c of q("SELECT * FROM contracts WHERE state = 'open' AND created_at < ? AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.contract = contracts.id AND p.state IN ('new', 'open'))").all(now - 3 * HOUR) as Row[]) this.giveUp(q, c)
    const old = Date.UTC(new Date(now).getUTCFullYear() - KEEP_YEARS, 0)
    // Lifetime may wait for longer than that.
    q("DELETE FROM contracts WHERE state = 'ended' AND ended_at < ? AND NOT EXISTS (SELECT 1 FROM contracts o WHERE o.replaces = contracts.id AND o.state = 'active')").run(old)
    q("DELETE FROM contracts WHERE state = 'ended' AND why = 'abandoned' AND started_at IS NULL AND ended_at < ? AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.contract = contracts.id AND (p.state IN ('new', 'open', 'extra') OR (p.state = 'paid' AND p.amount > 0)))").run(now - 30 * DAY)
    // Until then it may be needed to have a card forgotten that was saved in the last moment.
    q("UPDATE contracts SET customer = NULL WHERE account IS NULL AND customer IS NOT NULL AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.contract = contracts.id AND (p.state IN ('new', 'open') OR p.look_at IS NOT NULL))").run()
    const lost = q("DELETE FROM mails WHERE created_at < ?").run(now - MAIL_MS).changes
    if (lost) complain("lost mail", `${lost} mails about paid plans could not be delivered for ${MAIL_MS / DAY} days and are given up. Look at SMTP_URL and MAIL_FROM.`)
    return due.length > 0
  }
  /** Subscriptions to charge now. Not while a try is still open, nor for some hours while their owner is just changing to another plan. `id`: only this one. */
  dueRenewals(q: Q, id: string | null = null): Row[] {
    return q(`SELECT * FROM contracts c WHERE state = 'active' AND plan <> 'lifetime' AND ends_at IS NULL AND disputed_at IS NULL AND card IS NOT NULL AND paid_until <= ?1 AND coalesce(retry_at, 0) <= ?1 AND (wanted IS NULL OR wanted > ?1) AND (?2 IS NULL OR id = ?2)
      AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.contract = c.id AND p.kind = 'renewal' AND p.state IN ('new', 'open'))
      AND NOT EXISTS (SELECT 1 FROM contracts o WHERE o.account = c.account AND o.state = 'open' AND max(c.paid_until, coalesce(c.retry_at, 0)) > ?1 - CASE WHEN o.created_at > ?1 - ?4 THEN ?5 ELSE ?3 END) ORDER BY paid_until LIMIT 50`).all(Date.now(), id, WAIT_MS, FORM_MS, WAIT_MOST_MS) as Row[]
  }
}
