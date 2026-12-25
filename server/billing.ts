// Brings contracts.ts and the provider together: takes orders, and once a minute charges, refunds and looks at what is
// still open. Whatever is done at the provider is written down before, so after a crash it is clear what to ask about.
import { randomBytes } from "node:crypto"
import { isPlan, WITHDRAW_DAYS, type Contract, type Offer, type Order, type PlanInfo } from "../shared/plans.ts"
import type { Site } from "../shared/protocol.ts"
import type { Account, Accounts } from "./accounts.ts"
import { cleanEmail, cleanNumber, Contracts, sameEmail, type Pay, type Q, type Row } from "./contracts.ts"
import * as letters from "./letters.ts"
import type { From } from "./letters.ts"
import { addresses, complain, noticeMail, noticeOwner, Refusal, strangers } from "./limits.ts"
import { Copies, InvoiceNinja } from "./ninja.ts"
import { asPdf, type Paper } from "./papers.ts"
import { Post } from "./post.ts"
import type { Shop } from "./settings.ts"
import { SumUp } from "./sumup.ts"
import { offers, Refused, Unsure, type Look, type Till } from "./till.ts"

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
/** How long the form can be used, how long a buyer has with their bank, and how long a renewal may take to be settled */
const FORM_MS = 2 * HOUR, BANK_MS = 30 * MINUTE, RENEWAL_MS = 15 * MINUTE
/** A refund that got no answer may still be on its way for so long. */
const REFUND_MS = 10 * MINUTE
export const NOTIFY = "/api/sumup"

type Refund = { id: number; payment: number; amount: number; state: "due" | "sent"; sent_at: number | null; tries: number }
const later = (tries: number, least = 10 * MINUTE) => Date.now() + Math.min(DAY, least * 2 ** tries)
/** After so many tries the owner hears of a refund that does not work: after half an hour, some days and some weeks. */
const TELL_AFTER = [6, 13, 30]

/** A job that never runs twice at the same time. Whoever asks meanwhile gets another round. */
class Rounds {
  #job: () => Promise<void>
  #running?: Promise<void>
  #again = false
  constructor(job: () => Promise<void>) { this.#job = job }
  run(): Promise<void> {
    if (this.#running) { this.#again = true; return this.#running }
    return (this.#running = (async () => { do { this.#again = false; await this.#job() } while (this.#again) })().finally(() => { this.#running = undefined }))
  }
}

export class Billing {
  readonly contracts: Contracts
  readonly shop: Shop
  #accounts: Accounts
  #till?: Till
  #post?: Post
  #copies?: Copies
  #from: From
  /** A plan began or ended: open minis may have become editable, or read-only. */
  #changed: () => void
  #seen = false
  #copied?: boolean
  // Mail and the copies for bookkeeping have nothing to do with the provider: nobody waits for anybody else.
  #money = new Rounds(() => this.#round())
  #mail = new Rounds(() => this.#deliver())
  #copying = new Rounds(() => this.#copy())
  #turns = new Map<string, Promise<unknown>>()
  /** Where banks want to ask their customers. Not stored: it is of use for a few minutes only. */
  #steps = new Map<number, NonNullable<Order["step"]>>()
  #looked = new Map<number, number>()

  /** Makes a PDF for somebody */
  readonly pdf: (who: string, paper: Paper) => Promise<Buffer>

  constructor(accounts: Accounts, shop: Shop, changed: () => void, pdf: Billing["pdf"] = (_, paper) => asPdf(paper)) {
    this.pdf = pdf
    this.#accounts = accounts
    this.shop = shop
    this.#changed = changed
    this.#from = { url: accounts.config?.url ?? "", operator: accounts.operator }
    this.contracts = new Contracts(this.#from, shop.owner)
    this.#till = shop.sumup && new SumUp(shop.sumup)
    if (accounts.config && shop.smtp && shop.from) this.#post = new Post(accounts, shop.smtp, shop.from, accounts.config.url, (payment, body) => accounts.books((q) => this.contracts.papers(q, payment, body)), (paper) => pdf("mails", paper))
    this.#copies = shop.ninja && new Copies(accounts, this.contracts, new InvoiceNinja(shop.ninja))
    if (shop.missing.length) console.error(`Paid plans are not on sale. Missing or wrong: ${shop.missing.join(", ")}.`)
    if (shop.ninjaMissing) console.error(`Payments are not copied to Invoice Ninja. Missing or wrong: ${shop.ninjaMissing.join(", ")}.`)
  }

  get selling() { return Object.keys(this.shop.prices).length > 0 }
  /** Something is or was sold here. Then people must be able to cancel, whatever the settings say now. */
  get here(): boolean {
    if (this.selling || this.#seen) return true
    if (this.#accounts.status === "down") return false
    try { return (this.#seen = this.#accounts.books((q) => !!q("SELECT 1 FROM contracts LIMIT 1").get())) } catch { return false }
  }
  /** Payments are copied to the owner's bookkeeping, or were: what is there stays there when it is switched off. */
  get copied(): boolean {
    if (this.shop.ninja) return true
    try { return (this.#copied ??= this.#books((q) => !!q("SELECT 1 FROM payments WHERE copied_at IS NOT NULL LIMIT 1").get())) } catch { return false }
  }
  #books<T>(f: (q: Q) => T): T { return this.#accounts.books(f) }

  #alone<T>(key: string, job: () => Promise<T>): Promise<T> {
    const mine = (this.#turns.get(key) ?? Promise.resolve()).then(job, job), end = mine.catch(() => {})
    this.#turns.set(key, end)
    void end.then(() => { if (this.#turns.get(key) === end) this.#turns.delete(key) })
    return mine
  }
  #needTill(): Till {
    if (!this.#till) throw new Refusal(503, "Payments are not available at the moment. Try again later, or write to the owner of this site.")
    return this.#till
  }

  // ---- buying ----

  /** What lifetime or commercial use costs somebody, who may have a subscription, or lifetime. Undefined if they cannot buy it now. */
  #offer(plan: "lifetime" | "commercial", c: Row | undefined, now = Date.now()): Offer | undefined {
    const price = this.shop.prices[plan]
    if (!price || !this.#till || c?.plan === "commercial" || c?.plan === plan || (c?.plan === "lifetime" && this.contracts.mayWithdraw(c, now))) return undefined
    const credit = c ? this.contracts.left(c, now) : 0
    return price - credit >= 100 ? { amount: price - credit, credit } : undefined
  }

  /** `seen`: the price on the page. Closes an earlier order of the same person first, so there is never more than one. */
  order(me: Account, wish: { plan?: unknown; country?: unknown; email?: unknown; amount?: unknown }): Promise<Order> {
    return this.#alone(`account ${me.id}`, async () => {
      const { plan } = wish, email = cleanEmail(wish.email)
      this.#needTill()
      if (!this.selling) throw new Refusal(409, "Nothing is on sale at the moment.")
      const offer = offers(wish.country, this.shop.prices)
      if (!offer) throw new Refusal(403, "Paid plans are only available in the EU for now. You can go on using Gridlings for free.")
      const price = isPlan(plan) ? offer.prices[plan] : undefined
      if (!isPlan(plan) || !price) throw new Refusal(409, "This plan is not on sale at the moment.")
      if (!email) throw new Refusal(400, "Enter an email address like name@example.com. We send the confirmation there.")
      const before = this.#books((q) => this.contracts.of(q, me.id, "open"))
      if (before) try { await this.#alone(before.id, () => this.#abandon(before.id)) } catch (e) {
        this.#say(e)
        throw new Refusal(503, "We cannot check your earlier order right now. If you have paid it, do not pay again. Otherwise try again in a few minutes.")
      }
      const made = this.#books((q) => {
        const now = this.contracts.of(q, me.id, "active")
        if (plan !== "commercial" && this.contracts.granted(q, me.id)) throw new Refusal(409, "Your account is unlimited already, because the owner of this site lifted its limits. You do not need a plan.")
        if (now?.plan === "commercial") throw new Refusal(409, plan === "commercial" ? "You have this plan already." : "Your subscription for commercial use includes what the other plans give. To change, cancel it and buy again when it has ended.")
        if (now?.plan === "lifetime" && plan !== "commercial") throw new Refusal(409, "You have lifetime already.")
        // Lifetime would wait behind the new plan, and nobody could withdraw from it on their own.
        if (now?.plan === "lifetime" && this.contracts.mayWithdraw(now, Date.now())) throw new Refusal(409, `You can still withdraw from lifetime. You can add commercial use after ${letters.date(now.started_at! + (WITHDRAW_DAYS + 1) * DAY)}.`)
        if (now && plan !== "lifetime" && plan !== "commercial") throw new Refusal(409, "You have a subscription already. To change to the other one, cancel it and buy again when it has ended.")
        if (now && this.contracts.payments(q, now.id).some((p) => p.kind === "renewal" && (p.state === "new" || p.state === "open"))) throw new Refusal(409, "Your subscription is being renewed right now. Try again in half an hour.")
        if (this.contracts.of(q, me.id, "open")) throw new Refusal(409, "Another order is open. Close it first, or try again in a few minutes.")
        const total = plan === "lifetime" || plan === "commercial" ? this.#offer(plan, now) : { amount: price, credit: 0 }
        if (!total) throw new Refusal(409, "This plan cannot be bought right now, because the time left in your subscription is worth as much. Write to the owner of this site.")
        if (wish.amount !== total.amount) throw new Refusal(409, "The price has changed. Reload the page and check it before you order.")
        const c = this.contracts.open(q, { account: me.id, provider: offer.provider, country: wish.country as string, email, plan, price, replaces: now, customer: `gridlings-${randomBytes(12).toString("hex")}` })
        // A subscription only saves the card first. What it costs is charged right after that.
        return { c, p: plan === "lifetime" ? this.contracts.try(q, c, "first", 1, price - c.credit, FORM_MS) : this.contracts.try(q, c, "card", 1, 0, FORM_MS) }
      })
      return this.#alone(made.c.id, async () => {
        try {
          await this.#prepare(made.p, made.c)
        } catch (e) {
          this.#say(e)
          this.#books((q) => { this.contracts.lookLater(q, made.p, 0); this.contracts.giveUp(q, this.contracts.get(q, made.c.id)!) })
          throw new Refusal(503, "The payment provider cannot be reached. Nothing was ordered or charged. Try again in a few minutes.")
        }
        return this.#show(made.c.id)
      })
    })
  }

  /** Makes the payment known to the provider. Can be repeated: the reference stays the same. */
  async #prepare(p: Pay, c: Row): Promise<Pay> {
    if (p.checkout) return p
    const { url } = this.#from, card = p.kind === "card", https = url.startsWith("https:")
    // Known already does no harm, and after a crash nobody knows whether it is.
    if (card) await this.#needTill().customer(c.customer!)
    const checkout = await this.#needTill().prepare({
      reference: p.reference, amount: p.amount, about: card ? `Gridlings ${c.id}: save card` : `Gridlings ${c.id}`, customer: c.plan === "lifetime" ? undefined : c.customer!, save: card,
      // By our own clock it is over earlier, so the provider's is only a safety net.
      until: Math.max(p.valid_until, Date.now()) + HOUR, back: p.kind === "renewal" ? undefined : `${url}/checkout?${card && c.state === "active" ? "card" : `order=${c.id}`}`, notify: https ? url + NOTIFY : undefined,
    })
    return this.#books((q) => { this.contracts.opened(q, p, checkout); return this.contracts.payment(q, p.id)! })
  }

  /** The order must not be paid any more. If it was, that counts. */
  async #abandon(id: string) {
    for (const p of this.#books((q) => this.contracts.payments(q, id)).filter((p) => p.state === "new" || p.state === "open")) await this.#settle(p.id, true)
    this.#books((q) => { const c = this.contracts.get(q, id); if (c && !this.contracts.payments(q, id).some((p) => p.state === "new" || p.state === "open")) this.contracts.giveUp(q, c) })
  }

  /** The page asks how its order stands. This goes on with it, too: a card that was just saved is charged. */
  check(me: Account, number: unknown): Promise<Order> {
    const id = cleanNumber(number)
    return this.#alone(id, async () => {
      const mine = () => { const c = this.#books((q) => this.contracts.get(q, id)); if (!c || c.account !== me.id) throw new Refusal(404, "There is no such order in your account."); return c }
      let c = mine(), seen: Look["state"] | undefined, unsure = false
      if (c.state === "active" && c.period > 0) return this.#show(id)
      const open = this.#books((q) => this.contracts.payments(q, id)).findLast((p) => p.state === "new" || p.state === "open")
      if (open && this.#mayLook(open.id)) seen = await this.#settle(open.id).catch((e) => { this.#say(e); unsure = true; return undefined })
      c = mine()
      const last = this.#books((q) => this.contracts.payments(q, id)).at(-1)
      // The card is saved, and nothing was charged to it yet. Also if that did not work a moment ago.
      const goesOn = last?.kind === "card" ? last.state === "paid" : last?.kind === "first" && !last.sent_at && (last.state === "new" || last.state === "open")
      if (c.state === "open" && c.card && goesOn) await this.#chargeFirst(c, last!).catch((e) => this.#say(e))
      const o = this.#show(id, seen)
      return unsure && o.form ? { ...o, unsure } : o
    })
  }
  async #chargeFirst(c: Row, last: Pay) {
    let p = last.kind === "first" ? last : this.#books((q) => this.contracts.try(q, c, "first", 1, c.price - c.credit, BANK_MS))
    p = await this.#prepare(p, c)
    // The account may have been deleted meanwhile.
    if (!this.#books((q) => this.contracts.get(q, c.id)!.state === "open" && this.contracts.claim(q, p))) return
    try {
      const step = await this.#needTill().charge(p.checkout!, c.customer!, c.card!, true)
      if (step) return void this.#steps.set(p.id, step)
    } catch (e) { this.#say(e) } // looking tells what came of it
    await this.#settle(p.id)
  }

  #show(id: string, seen?: Look["state"]): Order {
    const { c, p } = this.#books((q) => ({ c: this.contracts.get(q, id)!, p: this.contracts.payments(q, id).at(-1)! }))
    const order = (state: Order["state"], more: Partial<Order> = {}): Order => ({ id, plan: c.plan, amount: c.price - c.credit, email: c.email ?? "", state, ...more })
    if (c.state === "active") return order("active")
    if (p.state === "failed") return order(p.kind === "card" ? "unsaved" : "failed")
    if (c.why === "double") return order("refunded")
    // Somebody may have paid in the last moment. Until that is known, nobody is told that nothing was charged.
    if (c.state === "ended" && !c.started_at && (p.state === "new" || p.state === "open")) return order("checking")
    if (c.state === "ended") return order(c.started_at ? "ended" : "over")
    if (p.kind === "first" && (p.sent_at || c.plan !== "lifetime")) { const step = this.#steps.get(p.id); return step ? order("confirm", { step }) : order("checking") }
    if (!p.checkout || p.state === "paid") return order("checking")
    if (seen === "failed") return order("failed")
    return order(p.kind === "card" ? "save" : "pay", { form: this.#needTill().form(p.checkout) })
  }

  /** Another card for a running subscription */
  changeCard(me: Account): Promise<Order> {
    return this.#alone(`account ${me.id}`, async () => {
      this.#needTill()
      const c = this.#mustHave(me)
      if (c.plan === "lifetime" || c.ends_at) throw new Refusal(409, "Nothing is charged any more, so you need no other card.")
      return this.#alone(c.id, async () => {
        try {
          for (const p of this.#books((q) => this.contracts.payments(q, c.id)).filter((p) => p.kind === "card" && (p.state === "new" || p.state === "open"))) await this.#settle(p.id, true)
          const p = this.#books((q) => this.contracts.try(q, c, "card", c.period, 0, FORM_MS))
          await this.#prepare(p, c)
        } catch (e) { this.#say(e); throw new Refusal(503, "The payment provider cannot be reached. Your card so far stays. Try again in a few minutes.") }
        return this.#showCard(c.id)
      })
    })
  }
  checkCard(me: Account): Promise<Order> {
    const { id } = this.#mustHave(me)
    return this.#alone(id, async () => {
      const p = this.#card(id)
      if (p && (p.state === "new" || p.state === "open") && this.#mayLook(p.id)) await this.#settle(p.id).catch((e) => this.#say(e))
      if (this.#card(id)?.state === "paid") this.kick() // a renewal may be waiting for it
      return this.#showCard(id)
    })
  }
  #card(id: string) { return this.#books((q) => this.contracts.payments(q, id)).findLast((p) => p.kind === "card") }
  #showCard(id: string): Order {
    const c = this.#books((q) => this.contracts.get(q, id)!), p = this.#card(id)
    const state = p?.state === "paid" ? "active" : p?.state === "failed" ? "unsaved" : p?.state === "open" ? "save" : "over"
    return { id, plan: c.plan, amount: c.price, email: c.email ?? "", state, ...(state === "save" && { form: this.#needTill().form(p!.checkout!) }) }
  }

  // ---- what a person does with their plan ----

  #mustHave(me: Account): Row {
    const c = this.#books((q) => this.contracts.of(q, me.id, "active"))
    if (!c) throw new Refusal(409, "You have no paid plan.")
    return c
  }
  info(me: Account): PlanInfo {
    return this.#books((q) => {
      const now = Date.now(), c = this.contracts.of(q, me.id, "active"), granted = this.contracts.granted(q, me.id)
      return { granted, ...(c && { contract: this.contracts.view(q, c, now) }), ended: this.contracts.ended(q, me.id).map((e): Contract => this.contracts.view(q, e, now)), ...(!granted && { lifetime: this.#offer("lifetime", c, now) }), commercial: this.#offer("commercial", c, now),
        whenDeleted: this.contracts.whenDeleted(q, me.id), ...(c && { restores: this.contracts.restores(q, c, now) }) }
    })
  }
  /** All of it happens at once in the database. The provider is told right after. */
  #act<T>(me: Account, f: (q: Q, c: Row) => T): T {
    const v = this.#books((q) => { const c = this.contracts.of(q, me.id, "active"); if (!c) throw new Refusal(409, "You have no paid plan."); return f(q, c) })
    this.#changed()
    this.kick()
    return v
  }
  cancel(me: Account) { return this.#act(me, (q, c) => this.contracts.cancel(q, c)) }
  endNow(me: Account) { return this.#act(me, (q, c) => this.contracts.endNow(q, c)) }
  withdraw(me: Account, id: unknown) {
    return this.#act(me, (q, c) => { if (c.id !== id) throw new Refusal(409, "Your plan has changed. Reload the page."); return this.contracts.withdraw(q, c) })
  }
  email(me: Account, address: unknown) {
    const email = cleanEmail(address)
    if (!email) throw new Refusal(400, "Enter an email address like name@example.com.")
    return this.#act(me, (q, c) => {
      if (c.email === email) return email
      // Each change writes to the address so far. Another spelling of the same one is no change.
      if (!sameEmail(c.email, email)) {
        if (!addresses.take(me.id)) throw new Refusal(429, "You have changed the address several times already. Try again in a few hours.")
        this.contracts.send(q, c.email, letters.newAddress(this.#from, c))
      }
      q("UPDATE contracts SET email = ? WHERE account = ?").run(email, me.id)
      return email
    })
  }

  /** The public forms. Nothing they return or throw tells whether there is such a contract. */
  notice(n: { what: "cancellation" | "withdrawal"; contract: unknown; email: unknown; name?: string; cause?: string; wanted?: number; now?: boolean }, mayWriteToStrangers: () => boolean): { at: number; contract: string } {
    const email = cleanEmail(n.email), id = cleanNumber(n.contract), at = Date.now()
    if (!email) throw new Refusal(400, "Enter the email address that our mails about your plan go to, like name@example.com.")
    this.#books((q) => {
      // Nobody has paid for an order that never began, so anybody may have entered any address there.
      const found = this.contracts.get(q, id), c = found?.started_at && sameEmail(found.email, email) ? found : undefined
      const own = `${n.name ? `\n\nName: ${n.name}` : ""}${n.cause ? `\n\nFor good cause: ${n.cause}` : ""}`
      const typed = [`Contract number: ${typeof n.contract === "string" ? n.contract.slice(0, 100) : ""}`, `Email address: ${email}`, `Received: ${letters.time(at)}`, ...(n.wanted ? [`Wanted for: ${letters.date(n.wanted)}`] : []), ...(n.name ? [`Name: ${n.name}`] : []), ...(n.cause ? [`Reason: ${n.cause}`] : [])].join("\n")
      const ask = (why: string) => this.contracts.tellOwner(q, `${n.what} to look at`, `Somebody sent a ${n.what} with the public form. ${why}`, typed)
      if (!c) {
        // Not lost without a word: whoever sent it is told to use another way.
        if (!strangers.take("all")) throw new Refusal(429, "There are too many messages at the moment. Write to the owner of this site by email: that counts just the same.", 600)
        ask("The contract number and the email address do not belong to a contract. Nothing was done.")
        if (mayWriteToStrangers()) this.contracts.send(q, email, letters.received(this.#from, n.what, at))
        return
      }
      // Sent again and again, it still counts, but does not fill anybody's mailbox.
      const answers = noticeMail.take(c.id), tell = answers || noticeOwner.take(c.id)
      const leave = (about: string, why: string) => { if (tell) ask(why); if (answers) this.contracts.send(q, c.email, letters.receivedFor(this.#from, c, n.what, at, about, own)) }
      if (c.state !== "active") return leave("This contract has ended already, or never began. Somebody looks at your message and writes to you if there is more to do.", `Contract ${c.id} is not active (${c.why ?? c.state}). Nothing was done.`)
      if (n.what === "withdrawal") {
        if (this.contracts.mayWithdraw(c, at)) return void this.contracts.withdraw(q, c, false, own)
        return leave(`This happens by itself only within ${WITHDRAW_DAYS} days after you bought the plan. Somebody looks at your message and writes to you.`, `The ${WITHDRAW_DAYS} days for contract ${c.id} are over. Nothing was done: please decide and answer.`)
      }
      if (c.plan === "lifetime") return leave("Your lifetime plan is paid once and does not renew, so nothing will be charged. Somebody looks at your message and writes to you.", `Contract ${c.id} is lifetime. Nothing was done: please decide and answer.`)
      if (n.now && this.contracts.mayEndNow(c, at)) {
        const back = this.contracts.endNow(q, c, false, own + (n.cause ? "\n\nSomebody looks at your reason, and writes to you." : ""))
        if (n.cause && tell) ask(`It is for good cause. Contract ${c.id} has ended at once, and ${letters.euros(back)} go back for the days that were left. Please decide whether more is due, and answer.`)
        return
      }
      const ends = this.contracts.cancel(q, c, n.wanted, own + (n.cause ? "\n\nSomebody looks at whether your contract has to end earlier because of it, and writes to you." : ""), answers)
      if (n.cause && tell) ask(`It is for good cause. Contract ${c.id} ${ends ? `ends on ${letters.time(ends)}, with the paid period` : `renews until ${letters.date(n.wanted!)}, as the person asked`}. Please decide whether it has to end earlier, and answer.`)
    })
    this.#changed()
    this.kick()
    return { at, contract: id }
  }

  /** The provider says that something happened. It is only a hint to look. */
  async notified(checkout: string) {
    if (!this.#till) return
    const p = this.#books((q) => q("SELECT * FROM payments WHERE checkout = ? AND state IN ('new', 'open')").get(checkout) as Pay | undefined)
    if (p && this.#mayLook(p.id)) await this.#alone(p.contract, () => this.#settle(p.id)).catch((e) => this.#say(e))
  }
  /** However many tabs and notifications ask, the provider is asked once a second at most. */
  #mayLook(id: number) {
    const now = performance.now()
    if ((this.#looked.get(id) ?? -Infinity) > now - 1000) return false
    if (this.#looked.size > 1000) this.#looked.clear()
    this.#looked.set(id, now)
    return true
  }

  /** For the tests, which do not want to wait */
  lookAgain() { this.#looked.clear() }

  // ---- finding out what became of a payment ----

  /** Asks the provider, and writes down what it says. `stop`: it must not be paid any more. Only inside #alone. */
  async #settle(id: number, stop = false): Promise<Look["state"] | undefined> {
    const till = this.#needTill()
    let { p, c } = this.#books((q) => { const p = this.contracts.payment(q, id)!; return { p, c: this.contracts.get(q, p.contract)! } })
    if (p.state === "paid" || p.state === "extra") return "paid"
    const now = Date.now()
    try {
      const waits = p.kind === "renewal" ? this.contracts.renews(c, now) : p.kind === "card" && c.state === "active" ? !c.ends_at : c.state === "open"
      // A form shows "failed" after one card was declined, and the next one may still work.
      const over = stop || now >= p.valid_until || !waits
      if (!p.checkout) {
        // The provider was never asked, or its answer was lost. A renewal goes on from here.
        if (p.kind === "renewal" && !over) return await this.#push(p, c)
        // Nothing new is made for one that is over. Nobody could have paid it without us knowing its number.
        const made = over ? await till.find(p.reference) : null
        if (over && !made) { this.#books((q) => this.contracts.dropped(q, p.id)); return "expired" }
        p = made ? this.#books((q) => { this.contracts.opened(q, p, made); return this.contracts.payment(q, p.id)! }) : await this.#prepare(p, c)
      }
      let look = await till.look(p.checkout!)
      if (look.state === "open" || (look.state === "failed" && !p.sent_at)) {
        if (p.kind === "renewal" && !p.sent_at && !over) return await this.#push(p, c)
        if (over) look = await till.close(p.checkout!)
      }
      return this.#note(p, look, over)
    } catch (e) {
      this.#books((q) => this.contracts.lookLater(q, p, 5 * MINUTE))
      throw e
    }
  }
  #note(p: Pay, look: Look, over: boolean): Look["state"] {
    if (look.reference !== p.reference || look.amount !== p.amount || look.currency !== p.currency || !look.ours) {
      complain(`mismatch ${p.id}`, `The payment ${p.reference} does not match what the provider says about it. It is not counted.`)
      // Pages and notifications may ask at any time. The owner hears of it once a day, when it is due.
      if ((p.look_at ?? 0) <= Date.now()) this.#books((q) => {
        this.contracts.lookLater(q, p, DAY)
        this.contracts.tellOwner(q, `payment ${p.reference} does not match`, `The payment provider says something else about ${p.reference} than what was asked for. It is not counted, and looked at again tomorrow.`)
      })
      // Such an order must not hold up a renewal, or another order. Its payment is still watched.
      if (over) this.#books((q) => this.contracts.giveUp(q, this.contracts.get(q, p.contract)!))
      return "open"
    }
    this.#books((q) => {
      if (look.state === "paid") this.contracts.received(q, p.id, look)
      else if (look.state === "expired" || (look.state === "failed" && over && !p.sent_at)) this.contracts.dropped(q, p.id)
      else if (look.state === "failed" && p.sent_at) this.contracts.declined(q, p.id)
      else this.contracts.lookLater(q, p, Date.now() - p.created_at < 10 * MINUTE ? MINUTE : 5 * MINUTE)
    })
    if (look.state !== "open") this.#steps.delete(p.id)
    if (look.state === "paid" || look.state === "failed") { this.#changed(); this.kick() }
    return look.state
  }

  /** Charges the saved card for a renewal. Can be repeated after a crash at any point. */
  async #push(p: Pay, c: Row): Promise<Look["state"] | undefined> {
    p = await this.#prepare(p, c)
    if (!c.card || !this.#accounts.latest || !this.#books((q) => { return this.contracts.renews(this.contracts.get(q, c.id)!, Date.now()) && this.contracts.claim(q, p) })) return
    try { await this.#needTill().charge(p.checkout!, c.customer!, c.card, false) } catch (e) { this.#say(e) }
    // Whatever the answer was, only this counts.
    return this.#settle(p.id)
  }

  // ---- once a minute, and right after something happened ----

  kick() { setImmediate(() => void this.work()).unref() }
  async work(): Promise<void> {
    const others = [this.#mail.run(), this.#copying.run()]
    await this.#money.run()
    // And what was written meanwhile
    await Promise.all([...others, this.#mail.run(), this.#copying.run()])
  }
  async #round() {
    try {
      // An older server that is about to stop leaves everything to the new one.
      if (!this.here || !this.#accounts.latest) return
      if (this.#books((q) => this.contracts.pass(q))) this.#changed()
      await this.#atProvider()
      this.#books((q) => this.contracts.stuck(q))
    } catch (e) { this.#say(e) }
  }
  async #deliver() {
    try { if (this.here && this.#accounts.latest) await this.#post?.deliver() } catch (e) { this.#say(e) }
  }
  async #copy() {
    try { if (this.#copies && this.here && this.#accounts.latest) await this.#copies.run() } catch (e) { this.#say(e) }
  }
  async #atProvider() {
    const till = this.#till
    if (!till) {
      const waiting = this.#books((q) => this.contracts.dueRenewals(q).length + (q("SELECT count(*) n FROM refunds WHERE state <> 'done'").get()!.n as number))
      if (waiting) complain("no till", "There are subscriptions to renew or refunds to make, but SUMUP_API_KEY or SUMUP_MERCHANT_CODE is not set. The plans go on meanwhile.")
      return
    }
    let away = 0
    /** One that does not work must not hold up the others. If nothing works, the rest waits for the next minute. */
    const each = async <T>(all: T[], job: (one: T) => Promise<unknown>) => {
      for (const one of all) {
        if (away >= 3 || !this.#accounts.latest) return
        try { await job(one); away = 0 } catch (e) { this.#say(e); if (e instanceof Unsure) away++ }
      }
    }
    const now = Date.now()
    await each(this.#books((q) => q("SELECT * FROM payments WHERE look_at <= ? ORDER BY look_at LIMIT 50").all(now) as Pay[]), (p) => this.#alone(p.contract, () => this.#settle(p.id)))
    await each(this.#books((q) => this.contracts.dueRenewals(q)), (c) => this.#alone(c.id, async () => {
      // Another plan was ordered and not paid for hours. If it is paid after all, the renewal is not due any more.
      const order = this.#books((q) => this.contracts.of(q, c.account!, "open"))
      if (order) await this.#alone(order.id, () => this.#abandon(order.id))
      const p = this.#books((q) => this.contracts.dueRenewals(q, c.id).length > 0 && !this.contracts.of(q, c.account!, "open") && this.contracts.try(q, c, "renewal", c.period + 1, c.price, RENEWAL_MS))
      if (p) try { await this.#push(p, this.#books((q) => this.contracts.get(q, c.id)!)) } catch (e) { this.#books((q) => this.contracts.lookLater(q, p, 5 * MINUTE)); throw e }
    }))
    await each(this.#books((q) => q("SELECT * FROM refunds WHERE state <> 'done' AND next_at <= ? ORDER BY next_at LIMIT 50").all(now) as Refund[]), (r) => this.#giveBack(till, r))
    await each(this.#books((q) => q("SELECT * FROM old_cards WHERE next_at <= ? LIMIT 50").all(now) as { id: number; customer: string; card: string; tries: number }[]), async (o) => {
      try { await till.forgetCard(o.customer, o.card) } catch (e) {
        this.#books((q) => { q("UPDATE old_cards SET tries = tries + 1, next_at = ? WHERE id = ?").run(later(o.tries), o.id); if (o.tries + 1 === 5) this.contracts.tellOwner(q, "a saved card cannot be removed", "The payment provider does not remove a card that is not needed any more. It is tried again every day. Nothing is charged to it.", `Customer at the provider: ${o.customer}`) })
        throw e
      }
      this.#books((q) => q("DELETE FROM old_cards WHERE id = ?").run(o.id))
    })
  }

  async #giveBack(till: Till, r: Refund) {
    const p = this.#books((q) => this.contracts.payment(q, r.payment)!)
    const done = () => this.#books((q) => q("UPDATE refunds SET state = 'done', done_at = ? WHERE id = ?").run(Date.now(), r.id))
    try {
      if (!p.tx) throw new Refused("The provider named no transaction for a payment to refund")
      // Did it arrive after all, or did the owner do it by hand? Everything given back so far, without this one, is known here.
      const others = this.#books((q) => q("SELECT coalesce(sum(amount), 0) n FROM refunds WHERE payment = ? AND state = 'done'").get(p.id)!.n as number)
      // Before the first try there is nothing to wait for if the provider cannot say.
      if (await till.refunded(p.tx).catch((e) => { if (r.state === "sent" || r.tries) throw e; return 0 }) >= others + r.amount) return void done()
      if (r.state === "sent") {
        const wait = r.sent_at! + REFUND_MS - Date.now()
        if (wait > 0) return void this.#books((q) => q("UPDATE refunds SET next_at = ? WHERE id = ?").run(Date.now() + wait, r.id))
      }
      // Another server may have started and done this while we asked.
      if (!this.#accounts.latest || !this.#books((q) => q("UPDATE refunds SET state = 'sent', sent_at = ? WHERE id = ? AND state = ? AND sent_at IS ?").run(Date.now(), r.id, r.state, r.sent_at)).changes) return
      try { await till.refund(p.tx, r.amount === p.amount ? null : r.amount) } catch (e) {
        // A clear no: nothing is on its way, so there is nothing to wait for. Unless an earlier try got no answer.
        if (e instanceof Refused && r.state === "due") this.#books((q) => q("UPDATE refunds SET state = 'due', sent_at = NULL WHERE id = ?").run(r.id))
        throw e
      }
      done()
    } catch (e) {
      this.#books((q) => {
        // Soon at first: SumUp may refuse to refund a payment that was only just made, and does it some minutes later.
        q("UPDATE refunds SET tries = tries + 1, next_at = ? WHERE id = ?").run(later(r.tries, MINUTE), r.id)
        if (TELL_AFTER.includes(r.tries + 1)) this.contracts.tellOwner(q, `a refund for ${p.contract} does not work`, `${letters.euros(r.amount)} for ${p.reference} should go back, but the payment provider has not confirmed it after ${r.tries + 1} tries. It is tried again.`, `Transaction: ${p.tx ?? "unknown"}\n${e instanceof Unsure || e instanceof Refused ? e.message : ""}`)
      })
      throw e
    }
  }

  /** Our own texts only, which hold no secrets. Of anything else the kind is enough, unless it is a mistake in the program. */
  #say(e: unknown) {
    if (e instanceof Refusal) return
    if (e instanceof Unsure || e instanceof Refused) complain(e.message, `${e.message}. It is tried again if needed.`)
    else complain(`billing ${(e as Error)?.message}`, "Something about the paid plans failed, will try again:", (e as Error)?.stack ?? e)
  }
  close() { this.#post?.close() }
}

/** For GET /api/site. Undefined if nothing was ever sold here. */
export const shopFor = (b: Billing): Site["shop"] => (b.here ? { prices: b.shop.prices, ...(b.copied && { copied: true }) } : undefined)
