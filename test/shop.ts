// A site that sells plans, inside this process, so that a test controls time and what goes wrong. SumUp and the mail server are stand-ins.
import "./env.ts"
import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import { join } from "node:path"
import type { Order, Plan } from "../shared/plans.ts"
import { Accounts, type Account } from "../server/accounts.ts"
import { Billing } from "../server/billing.ts"
import { FILE } from "../server/database.ts"
import { isId } from "../server/links.ts"
import { asPdf } from "../server/papers.ts"
import { tidyUp } from "../server/removal.ts"
import { Rooms } from "../server/rooms.ts"
import { shop, signIn, type SignIn } from "../server/settings.ts"
import { Storage } from "../server/storage.ts"
import { settings } from "./github.ts"
import { tempDir } from "./harness.ts"
import { startSmtp, type Mail } from "./smtp.ts"
import { KEY, MERCHANT, startSumUp } from "./sumup.ts"

export const HOUR = 3_600_000, DAY = 24 * HOUR, MAIL = "anna@example.org", OWNER = "owner@example.org"
export const selling = (sumup: string, smtp: string) => ({ PAYMENTS: "1", SUBSCRIPTIONS: "1", SUMUP_API_KEY: KEY, SUMUP_MERCHANT_CODE: MERCHANT, SUMUP_URL: sumup, SMTP_URL: smtp, MAIL_FROM: "Gridlings <shop@example.org>", OPERATOR_EMAIL: OWNER })
const real = Date.now, wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
export const clock = { ahead: 0, now: () => real() + clock.ahead, start() { clock.ahead = 0; Date.now = clock.now }, stop() { Date.now = real } }

export async function openShop(more: Record<string, string> = {}) {
  const sumup = await startSumUp(), smtp = await startSmtp(), dir = await tempDir()
  const env = { ...settings({ url: "http://127.0.0.1:1" }, "http://localhost"), ...selling(sumup.url, smtp.url), ...more } as Record<string, string>
  const papers = { make: asPdf }
  const serve = () => {
    const accounts = new Accounts(dir, signIn(env) as SignIn, isId), rooms = new Rooms(new Storage(dir, 1e9), accounts)
    return { accounts, rooms, billing: new Billing(accounts, shop(env, !!accounts.config), () => rooms.tellLives(), (_, paper) => papers.make(paper)) }
  }
  const s = {
    /** A test may make them fail */
    papers,
    ...serve(), sumup, smtp, dir, env, serve,
    login: (n = 1): Account => s.accounts.who(s.accounts.signIn(n))!,
    /** Whatever is due happens, however many steps it takes. */
    async work(b?: Billing): Promise<void> { b ??= s.billing; for (let i = 0; i < 4; i++) { await b.work(); await wait(5) } },
    async pass(ms: number) { clock.ahead += ms; await s.work() },
    /** Without a single run of the timer */
    skip(ms: number) { clock.ahead += ms },
    async restart(change: Record<string, string> = {}) { await s.rooms.close(); s.billing.close(); s.accounts.close(); Object.assign(env, change); Object.assign(s, serve()) },
    price: { month: 100, year: 1000, lifetime: 2500, commercial: 2000 } as Record<Plan, number>,
    order: (me: Account, plan: Plan, more: object = {}): Promise<Order> => s.billing.order(me, { plan, country: "DE", email: MAIL, amount: s.price[plan], ...more }),
    async check(me: Account, id: string): Promise<Order> { await wait(0); clear(s.billing); return s.billing.check(me, id) },
    /** From the order to the running plan */
    async buy(me: Account, plan: Plan, more: object = {}): Promise<string> {
      const o = await s.order(me, plan, more)
      assert.ok(sumup.pay(o.form!.checkout, { save: true }))
      assert.equal((await s.check(me, o.id)).state, "active")
      await s.work()
      return o.id
    },
    rows(sql: string, ...args: (string | number)[]) { const db = new DatabaseSync(join(dir, FILE), { timeout: 5000 }); try { return db.prepare(sql).all(...args) as any[] } finally { db.close() } },
    contract: (id: string): any => s.rows("SELECT * FROM contracts WHERE id = ?", id)[0],
    /** Subjects of the mails since the last time, by address */
    async mails(to = MAIL): Promise<Mail[]> { await s.work(); const all = smtp.mails.filter((m) => m.to === to); smtp.mails = smtp.mails.filter((m) => m.to !== to); return all },
    /** What was charged and not given back, for each period. Somebody charged twice would show here. */
    get kept(): Record<string, number> {
      const sum: Record<string, number> = {}
      for (const c of sumup.charges) { const k = /^GL-\w+-\w+-(\w+)-/.exec(c.reference)![1]!; sum[k] = (sum[k] ?? 0) + c.amount - c.back.reduce((a, b) => a + b, 0) }
      return sum
    },
    tidy: (): Promise<void> => tidyUp(s.rooms, s.accounts),
    async close() { await s.rooms.close(); s.billing.close(); s.accounts.close(); await sumup.close(); await smtp.close() },
  }
  return s
}
/** So that a test need not wait a second before the provider is asked again */
const clear = (b: Billing) => b.lookAgain()
export type Shop = Awaited<ReturnType<typeof openShop>>
