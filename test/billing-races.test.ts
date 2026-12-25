// Paid plans when two things happen at the same moment, or somebody tries to get more than they paid for.
import { clock, DAY, HOUR, MAIL, openShop, OWNER, type Shop } from "./shop.ts"
import assert from "node:assert/strict"
import { rm } from "node:fs/promises"
import { after, afterEach, beforeEach, test } from "node:test"
import { blank } from "../shared/doc.ts"
import { unused } from "../shared/plans.ts"
import { Refusal } from "../server/limits.ts"
import { until } from "./harness.ts"
import type { Billing } from "../server/billing.ts"
import type { Accounts } from "../server/accounts.ts"

const log = console.error, open: Shop[] = [], MINUTE = 60_000
let said: string[] = []
beforeEach(() => { clock.start(); said = []; console.error = (...m) => void said.push(m.map(String).join(" ")) })
afterEach(async () => { for (const s of open.splice(0)) { await s.close(); await rm(s.dir, { recursive: true, force: true }) } clock.stop(); console.error = log })
after(() => clock.stop())
const shop = async (more: Record<string, string> = {}) => { const s = await openShop(more); open.push(s); return s }
const refused = (n: number, text?: RegExp) => (e: unknown) => e instanceof Refusal && e.status === n && (!text || text.test(e.message))
const subjects = (m: { subject: string }[]) => m.map((x) => x.subject.replace("Gridlings: ", ""))
const at = (time: number) => { clock.ahead += time - Date.now() }
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))
const tries = (s: Shop) => s.rows("SELECT state, reference, checkout FROM payments ORDER BY id")
/** Runs the timer again and again without moving time */
const rounds = async (s: Shop, step: number, n: number) => { for (let i = 0; i < n; i++) await s.pass(step) }

test("unused time is paid out once: as money, or as a lower price for lifetime", async () => {
  for (const how of ["withdraw", "end now", "charged back"]) for (const closed of [false, true]) {
    const s = await shop(), me = s.login(), id = await s.buy(me, "year")
    if (how === "end now") { at(s.contract(id).paid_until + HOUR); await s.work(); await s.pass(DAY) }
    const { amount } = s.billing.info(me).lifetime!, o = await s.order(me, "lifetime", { amount })
    assert.ok(amount < 2500)
    if (how === "withdraw") s.billing.withdraw(me, id)
    else if (how === "end now") s.billing.endNow(me)
    else s.rows("UPDATE contracts SET disputed_at = ? WHERE id = ? RETURNING id", Date.now(), id)
    if (closed) { await s.work(); assert.equal(s.sumup.pay(o.form!.checkout), false, "the form is closed"); assert.equal((await s.check(me, o.id)).state, "over"); continue }
    // Paid in the very last moment
    assert.ok(s.sumup.pay(o.form!.checkout)); await s.work(); await s.pass(2 * MINUTE)
    assert.equal(s.contract(o.id).why, "double", how); assert.deepEqual(s.sumup.charges.at(-1)!.back, [amount], how); assert.equal(s.login().plan, "free", how)
    assert.match(subjects(await s.mails()).join(), /you get a payment back/)
  }
  // It ran out by itself while the form was open: nothing went back, so the price is right
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"); s.billing.cancel(me); at(s.contract(id).paid_until - HOUR)
  const { amount } = s.billing.info(me).lifetime!, o = await s.order(me, "lifetime", { amount }); await s.pass(1.5 * HOUR)
  assert.equal(s.contract(id).state, "ended"); s.sumup.pay(o.form!.checkout); assert.equal((await s.check(me, o.id)).state, "active")
})

test("an order that never reached the provider is given up, and does not keep anybody from buying", async () => {
  // The server stopped right after it was written down
  const s = await shop(), me = s.login()
  s.accounts.books((q) => { const c = s.billing.contracts.open(q, { account: me.id, provider: "sumup", country: "DE", email: MAIL, plan: "month", price: 100, customer: "gridlings-lost" }); s.billing.contracts.try(q, c, "card", 1, 0, 2 * HOUR) })
  await s.restart(); await s.buy(me, "month"); assert.equal(s.login().plan, "unlimited")
  // The provider is away
  const ben = s.login(2); s.sumup.down = true
  for (let i = 0; i < 3; i++) await assert.rejects(s.order(ben, "year"), refused(503, /Nothing was ordered or charged|cannot check your earlier order/))
  s.sumup.down = false; await rounds(s, HOUR, 4)
  assert.deepEqual(tries(s).filter((p) => p.state === "new" || p.state === "open"), [])
  const asked = s.sumup.asked.length; await rounds(s, 5 * MINUTE, 10); assert.equal(s.sumup.asked.length, asked, "nobody asks for them any more")
  await s.buy(ben, "year")
  // An order from before cannot be looked at: that is said, and it is no mistake of the server
  const eve = s.login(3); await s.order(eve, "lifetime"); s.sumup.down = true; await assert.rejects(s.order(eve, "lifetime"), refused(503, /earlier order/)); s.sumup.down = false
})

test("a renewal that could not even be prepared in an outage is charged once it is over", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"), due = s.contract(id).paid_until
  s.sumup.down = true; at(due + MINUTE); await rounds(s, HOUR, 5)
  s.sumup.down = false; await rounds(s, 10 * MINUTE, 3)
  assert.deepEqual(s.kept, { F1: 100, R2: 100 }); assert.equal(s.contract(id).period, 2)
})

test("the older of two servers does not refund what the new one has refunded, and does not charge", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "year"); at(s.contract(id).paid_until + HOUR); await s.work(); await s.pass(250 * DAY)
  let next: ReturnType<typeof s.serve> | undefined
  // The new one starts while the old one waits to hear what was refunded so far, and that answer never comes
  s.sumup.lose = /^GET .*transactions/
  s.sumup.during = { at: /^GET .*transactions/, job: async () => { next = s.serve(); await next.billing.work() } }
  const back = s.billing.endNow(me); await s.work(); await delay(20)
  assert.ok(next); assert.ok(back < 500); assert.deepEqual(s.sumup.charges[1]!.back, [back])
  await next.rooms.close(); next.billing.close(); next.accounts.close(); await s.restart()

  const ben = s.login(2), other = await s.buy(ben, "month"); at(s.contract(other).paid_until + HOUR); const before = s.sumup.charges.length
  let two: { accounts: Accounts; billing: Billing; rooms: Shop["rooms"] } | undefined
  s.sumup.during = { at: /^POST .*checkouts$/, job: () => { two = s.serve() } }
  await s.work(); assert.ok(two); assert.equal(s.sumup.charges.length, before, "it was not the newest any more when it came to charging")
  for (let i = 0; i < 4; i++) { s.skip(6 * MINUTE); await two.billing.work() }
  assert.equal(s.sumup.charges.length, before + 1)
  await two.rooms.close(); two.billing.close(); two.accounts.close()
})

test("a refund whose answer is lost is never sent again before the provider says that it did not arrive", async () => {
  const renewed = async () => { const s = await shop(), me = s.login(), id = await s.buy(me, "year"); at(s.contract(id).paid_until + HOUR); await s.work(); await s.pass(250 * DAY); return { s, me } }
  {
    const { s, me } = await renewed(); s.sumup.lose = /\/refunds$/; const back = s.billing.endNow(me); await s.work()
    assert.equal(s.rows("SELECT state FROM refunds")[0].state, "sent")
    for (let i = 0; i < 10; i++) { s.sumup.lose = /^GET .*transactions/; await s.pass(HOUR) }
    assert.deepEqual(s.sumup.charges[1]!.back, [back]); s.sumup.lose = null; await rounds(s, DAY, 2)
    assert.deepEqual(s.sumup.charges[1]!.back, [back]); assert.equal(s.rows("SELECT state FROM refunds")[0].state, "done")
  }
  {
    // The provider shows nothing at all about it: not even then
    const { s, me } = await renewed(); s.sumup.lose = /\/refunds$/; const back = s.billing.endNow(me); await s.work(); s.sumup.events = "none"; await rounds(s, HOUR, 10)
    assert.deepEqual(s.sumup.charges[1]!.back, [back]); assert.notEqual(s.rows("SELECT state FROM refunds")[0].state, "done")
    assert.ok(s.billing.contracts && s.accounts.books((q) => s.billing.contracts.view(q, s.contract(s.rows("SELECT id FROM contracts")[0].id), Date.now())).payments[0]!.onItsWay === back, "and nobody is told that it was refunded")
  }
  {
    // It shows only in the detailed list, or a try of it failed there
    const { s, me } = await renewed(); s.sumup.events = "detail"; s.sumup.lose = /\/refunds$/; const back = s.billing.endNow(me); await rounds(s, HOUR, 3); assert.deepEqual(s.sumup.charges[1]!.back, [back])
    const other = await renewed(); other.s.sumup.failedRefunds = 1; const due = other.s.billing.endNow(other.me); await rounds(other.s, HOUR, 2); assert.deepEqual(other.s.sumup.charges[1]!.back, [due])
  }
})

test("both tries for one period arrive: one counts, the other goes back", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"); at(s.contract(id).paid_until + HOUR)
  s.sumup.during = { at: /^PUT/, job: () => { [...s.sumup.checkouts.values()].at(-1)!.status = "EXPIRED" } } // it cannot be charged, and says so
  await s.work(); const [one] = [...s.sumup.checkouts.values()].filter((c) => /R2-1$/.test(c.checkout_reference)); assert.equal(one!.status, "EXPIRED")
  await rounds(s, 30 * MINUTE, 6); assert.equal(s.contract(id).period, 2)
  // What seemed closed was paid after all
  one!.status = "PENDING"; s.sumup.pay(one!.id); const p = s.rows("SELECT id FROM payments WHERE checkout = ?", one!.id)[0]
  s.accounts.books((q) => s.billing.contracts.received(q, p.id, { state: "paid", reference: one!.checkout_reference, amount: 100, currency: "EUR", ours: true, transaction: one!.tx! })); await s.work()
  assert.equal(s.contract(id).period, 2); assert.deepEqual(s.kept, { F1: 100, R2: 100 }); assert.deepEqual(s.sumup.charges.map((c) => c.back), [[], [], [100]])
})

test("a card saved while the last try is under way gets its turn before the plan ends", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"), due = s.contract(id).paid_until; s.sumup.decline = true
  for (const d of [0, 3, 7]) { at(due + d * DAY + HOUR); await s.work() }
  const change = await s.billing.changeCard(me); at(due + 14 * DAY + HOUR); const again = await s.billing.changeCard(me); assert.notEqual(change.form!.checkout, again.form!.checkout)
  s.sumup.during = { at: /^PUT/, job: async () => { s.sumup.pay(again.form!.checkout, { save: true }); s.billing.lookAgain(); s.accounts.books((q) => { const p = q("SELECT * FROM payments WHERE checkout = ?").get(again.form!.checkout) as any; s.billing.contracts.received(q, p.id, { state: "paid", reference: p.reference, amount: 0, currency: "EUR", ours: true, card: [...s.sumup.cards.keys()].at(-1)! }) }) ; s.sumup.during = { at: /^GET/, job: () => { s.sumup.decline = false } } } }
  await s.work(); await s.work()
  assert.equal(s.contract(id).state, "active"); assert.equal(s.contract(id).period, 2); assert.deepEqual(s.kept, { F1: 100, R2: 100 })
})

test("nobody is charged for time after the day they cancelled for", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "year"), until = s.contract(id).paid_until
  s.billing.notice({ what: "cancellation", contract: id, email: MAIL, wanted: until + 5 * DAY }, () => true)
  s.sumup.down = true; at(until + HOUR); await rounds(s, DAY, 20); s.sumup.down = false; await rounds(s, DAY, 3)
  assert.deepEqual(s.kept, { F1: 1000 }); assert.equal(s.contract(id).why, "cancelled"); assert.equal([...s.sumup.cards.values()].some((c) => c.active), false)
})

test("an account that is deleted while its card is about to be charged is not charged", async () => {
  const s = await shop(), me = s.login(), o = await s.order(me, "month"); s.sumup.pay(o.form!.checkout, { save: true })
  s.sumup.during = { at: /^POST .*checkouts$/, job: () => { s.accounts.deleteAccount(me, 0, (q) => s.billing.contracts.leave(q, me.id)) } }
  await s.check(me, o.id).catch(() => {}); await rounds(s, HOUR, 3)
  assert.equal(s.sumup.during, null); assert.equal(s.sumup.charges.length, 0); assert.equal([...s.sumup.cards.values()].some((c) => c.active), false)
  // An open form is closed right away
  const ben = s.login(2), left = await s.order(ben, "lifetime"); s.accounts.deleteAccount(ben, 0, (q) => s.billing.contracts.leave(q, ben.id)); await s.work(); assert.equal(s.sumup.pay(left.form!.checkout), false)
})

test("if the first charge cannot be prepared, it goes on with the saved card", async () => {
  const s = await shop(), me = s.login(), o = await s.order(me, "month"); s.sumup.pay(o.form!.checkout, { save: true })
  s.sumup.during = { at: /^POST .*checkouts$/, job: () => { s.sumup.down = true } }
  const first = await s.check(me, o.id); assert.equal(first.state, "checking"); assert.equal(first.form, undefined); s.sumup.down = false
  assert.equal((await s.check(me, o.id)).state, "active"); assert.deepEqual(s.kept, { F1: 100 })
})

test("the owner hears once a day of a payment that does not match, however often somebody looks", async () => {
  const s = await shop(), me = s.login(), o = await s.order(me, "lifetime"); s.sumup.pay(o.form!.checkout); s.sumup.wrong = { amount: 1 }
  await s.pass(2 * MINUTE); for (let i = 0; i < 10; i++) await s.check(me, o.id)
  assert.equal((await s.mails(OWNER)).length, 1); await s.pass(DAY); assert.equal((await s.mails(OWNER)).length, 1); assert.equal(s.login().plan, "free")
})

test("nobody can have mail with their own words sent to a stranger", async () => {
  const s = await shop(), me = s.login(), victim = "victim@example.net", { id } = await s.order(me, "lifetime", { email: victim })
  // An order that was never paid belongs to no address
  s.billing.notice({ what: "cancellation", contract: id, email: victim, cause: "BUY MY PILLS" }, () => true)
  const got = await s.mails(victim); assert.equal(got.length, 1); assert.doesNotMatch(got[0]!.text, /PILLS|GL-/)
  // Paid, and then sent again and again
  const mine = await s.buy(me, "month"); await s.mails(); await s.mails(OWNER)
  for (let i = 0; i < 20; i++) s.billing.notice({ what: "cancellation", contract: mine, email: MAIL, cause: `reason ${i}` }, () => true)
  assert.ok(s.contract(mine).ends_at); assert.ok((await s.mails()).length <= 5); assert.ok((await s.mails(OWNER)).length <= 6)
  for (let i = 0; i < 9; i++) s.billing.cancel(me)
  assert.deepEqual(await s.mails(), [], "it was cancelled already")
  // The address moves only so often, and another spelling is no change
  for (let i = 0; i < 9; i++) s.billing.email(me, i % 2 ? "Anna@example.org" : "anna@Example.org")
  assert.deepEqual([await s.mails(), await s.mails("Anna@example.org")], [[], []])
  assert.throws(() => { for (let i = 0; i < 9; i++) s.billing.email(me, `a${i}@example.org`) }, refused(429, /address several times/))
})

test("an order that is not paid holds up a renewal for some hours, not for good", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"), due = s.contract(id).paid_until
  at(due - HOUR); await s.order(me, "lifetime", { amount: s.billing.info(me).lifetime!.amount }); await s.pass(1.5 * HOUR); assert.deepEqual(s.kept, { F1: 100 }, "not while lifetime is being bought")
  await s.pass(HOUR); await s.pass(HOUR); assert.deepEqual(s.kept, { F1: 100, R2: 100 }, "once its two hours are over"); assert.equal(s.contract(id).period, 2)
  // Nor by ordering again and again. A new order gets its two hours, though.
  const next = s.contract(id).paid_until; at(next + 7 * HOUR); await s.order(me, "lifetime"); await s.work(); assert.deepEqual(s.kept, { F1: 100, R2: 100 })
  for (let i = 0; i < 26; i++) { await s.order(me, "lifetime").catch(() => {}); await s.pass(HOUR) }
  assert.deepEqual(s.kept, { F1: 100, R2: 100, R3: 100 }); assert.equal(s.contract(id).period, 3)
  // Nor the other way round
  const ben = s.login(2), his = await s.buy(ben, "month"); at(s.contract(his).paid_until + HOUR); s.accounts.books((q) => s.billing.contracts.try(q, s.contract(his), "renewal", 2, 100, 15 * MINUTE))
  await assert.rejects(s.order(ben, "lifetime"), refused(409, /being renewed right now/))
})

test("mail does not wait for a provider that does not answer, nor stays for ever without a mail server", async () => {
  const s = await shop(), me = s.login(), ben = s.login(2); await s.buy(me, "month"); await s.buy(ben, "month"); await s.mails()
  let go = () => {}; s.sumup.during = { at: /./, job: () => new Promise<void>((ok) => { go = ok }) }
  const mails = () => s.smtp.mails.filter((m) => /cancellation/.test(m.subject)).length
  s.billing.cancel(ben); await until("the provider is asked", () => !s.sumup.during); s.billing.cancel(me)
  await until("both mails", () => mails() === 2); go(); await s.work()
  // Many at once
  s.accounts.books((q) => { for (let i = 0; i < 60; i++) s.billing.contracts.send(q, "many@example.org", { subject: `${i}`, body: "x" }) }); await s.billing.work(); assert.equal((await s.mails("many@example.org")).length, 60)
  await s.restart({ SMTP_URL: "" }); s.accounts.books((q) => s.billing.contracts.send(q, MAIL, { subject: "x", body: "x" }))
  await s.pass(29 * DAY); assert.equal(s.rows("SELECT * FROM mails").length > 0, true); await s.pass(5000 * DAY); assert.deepEqual(s.rows("SELECT * FROM mails WHERE created_at < ?", Date.now() - 31 * DAY), []); assert.match(said.join(), /could not be delivered/); assert.doesNotMatch(said.join(), /@example\.org/)
})

test("after an outage a decline does not end a plan at once, and the 14 days count from the due date otherwise", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"), due = s.contract(id).paid_until
  s.sumup.down = true; at(due + HOUR); await rounds(s, DAY, 20); s.sumup.down = false; s.sumup.decline = true; await rounds(s, DAY, 2)
  const began = s.contract(id).failing_since; assert.equal(s.contract(id).state, "active"); assert.ok(began > due + 19 * DAY)
  await rounds(s, DAY, 11); assert.equal(s.contract(id).state, "active"); await rounds(s, DAY, 4); assert.equal(s.contract(id).why, "unpaid")
  s.sumup.decline = false
  const ben = s.login(2), his = await s.buy(ben, "month"), when = s.contract(his).paid_until; s.sumup.decline = true; at(when + 20 * HOUR); await s.work(); assert.equal(s.contract(his).retry_at, when + 3 * DAY)
  // The last regular try works: the day of the month stays. Two days later it would not.
  at(when + 3 * DAY + HOUR); await s.work(); at(when + 7 * DAY + HOUR); await s.work(); s.sumup.decline = false; at(when + 14 * DAY + HOUR); await s.work(); assert.equal(s.contract(his).paid_from, when)
  const next = s.contract(his).paid_until; s.skip(next + 16 * DAY - Date.now()); await s.work(); assert.ok(s.contract(his).paid_from > next + 15 * DAY)
})

test("a paid plan lifts the limit of 20 minis, and the timer leaves its minis alone", async () => {
  const s = await shop(), me = s.login(); await s.buy(me, "month")
  for (let i = 0; i < 21; i++) assert.ok((await s.rooms.createFor(blank(), me)).room)
  assert.equal(s.accounts.count(me), 21)
  s.rows("UPDATE minis SET kept_at = 1, changed_at = 1 RETURNING id"); s.skip(25 * HOUR); assert.deepEqual(s.accounts.candidates(), []); await s.tidy(); assert.equal(s.accounts.count(me), 21)
})

test("a renewed year that comes back after lifetime is worth what it was, and deleting gives back what was said", async () => {
  for (const how of ["end", "delete"]) {
    const s = await shop(), me = s.login(), id = await s.buy(me, "year"); at(s.contract(id).paid_until + HOUR); await s.work(); await s.pass(100 * DAY)
    const { credit, amount } = s.billing.info(me).lifetime!, life = await s.buy(me, "lifetime", { amount }), { restores, whenDeleted } = s.billing.info(me)
    assert.ok(restores! > Date.now() + 200 * DAY); assert.equal(whenDeleted, amount + credit)
    if (how === "end") { s.billing.withdraw(me, life); assert.equal(s.contract(id).ends_at > Date.now(), true); assert.equal(s.billing.endNow(me), credit) }
    else s.accounts.deleteAccount(me, 0, (q) => s.billing.contracts.leave(q, me.id))
    await rounds(s, HOUR, 2); assert.equal(s.sumup.charges.flatMap((c) => c.back).reduce((a, b) => a + b, 0), amount + credit)
  }
})

test("a renewed year can be ended at once without signing in, and that is said when somebody cancels", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "year"), say = (more: object) => s.billing.notice({ what: "cancellation", contract: id, email: MAIL, ...more }, () => true)
  at(s.contract(id).paid_until + HOUR); await s.work(); await s.pass(100 * DAY); await s.mails()
  say({}); assert.ok(s.contract(id).ends_at); assert.match((await s.mails())[0]!.text, /end it at once, and get back the price of the days that are left/)
  const c = s.contract(id), back = unused(1000, c.paid_from, c.paid_until, Date.now()); say({ now: true }); await s.work()
  assert.equal(s.contract(id).state, "ended"); assert.deepEqual(s.kept, { F1: 1000, R2: 1000 - back }); assert.match((await s.mails())[0]!.text, /We received your cancellation on/)
  // In the first year it is an ordinary one
  const ben = s.login(2), his = await s.buy(ben, "year"); s.billing.notice({ what: "cancellation", contract: his, email: MAIL, now: true }, () => true); assert.equal(s.contract(his).ends_at, s.contract(his).paid_until); assert.equal(s.contract(his).state, "active")
})

test("prices with cents, where the provider reports to, and a card that is not ready to be used", async () => {
  for (const price of ["1.15", "4.35", "8.20", "19.99"]) {
    const s = await shop({ PRICE_LIFETIME: price }), me = s.login(), amount = Math.round(Number(price) * 100); await s.buy(me, "lifetime", { amount }); assert.deepEqual(s.kept, { F1: amount })
  }
  const s = await shop({ PUBLIC_URL: "https://shop.example" }), me = s.login(), o = await s.order(me, "month"), c = s.sumup.checkouts.get(o.form!.checkout)!
  assert.equal(c.return_url, "https://shop.example/api/sumup"); assert.match(c.redirect_url!, /^https:\/\/shop\.example\/checkout\?order=/)
  s.sumup.mandate = "inactive"; s.sumup.pay(c.id, { save: true }); assert.equal((await s.check(me, o.id)).state, "unsaved"); assert.equal(s.sumup.charges.length, 0)
})

test("what bookkeeping needs is there after seven years, and an old order link does not say that a plan runs", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "lifetime"); s.billing.withdraw(me, id); await s.work()
  assert.equal((await s.check(me, id)).state, "ended")
  await s.pass(7 * 365 * DAY); assert.ok(s.contract(id)); await s.pass(3 * 366 * DAY); assert.equal(s.contract(id), undefined)
})

test("a renewal that was written down before the day somebody cancelled for is not charged on that day", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"), until = s.contract(id).paid_until
  s.rows("UPDATE contracts SET wanted = ? WHERE id = ? RETURNING id", until + 5 * MINUTE, id); at(until + MINUTE); s.sumup.during = { at: /^POST .*checkouts$/, job: () => s.skip(10 * MINUTE) }
  await s.work(); assert.equal(s.sumup.during, null); await rounds(s, HOUR, 3); assert.deepEqual(s.kept, { F1: 100 }); assert.equal(s.contract(id).why, "cancelled")
})

test("lifetime that is paid after the subscription was renewed goes back, and one that does not match holds up nothing", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"); at(s.contract(id).paid_until + MINUTE)
  s.sumup.down = true; await s.work(); s.sumup.down = false; await s.pass(HOUR); const again = s.contract(id).paid_until; at(again + MINUTE); const o = await s.order(me, "lifetime"); await s.pass(2 * HOUR + MINUTE); await s.pass(MINUTE); assert.equal(s.contract(id).period, 3)
  const c = s.sumup.checkouts.get(o.form!.checkout)!; c.status = "PENDING"; s.sumup.pay(c.id); await rounds(s, HOUR, 2)
  assert.equal(s.contract(o.id).why, "double"); assert.deepEqual(s.sumup.charges.at(-1)!.back, [2500]); assert.equal(s.contract(id).state, "active")
  const ben = s.login(2), his = await s.buy(ben, "month"); at(s.contract(his).paid_until + MINUTE); const odd = await s.order(ben, "lifetime"), k = s.sumup.checkouts.get(odd.form!.checkout)!; k.amount = 3
  await rounds(s, 3 * HOUR, 5); assert.equal(s.contract(his).period, 2); assert.match(subjects(await s.mails(OWNER)).join(), /does not match/)
})

test("a good cause reaches the owner also if the year ends at once, and a late withdrawal after many messages, too", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "year"); at(s.contract(id).paid_until + HOUR); await s.work(); await s.pass(100 * DAY); await s.mails(OWNER)
  const say = (more: object) => s.billing.notice({ what: "cancellation", contract: id, email: MAIL, ...more }, () => true)
  say({ now: true, cause: "It was down for a week" }); const [m] = await s.mails(OWNER); assert.match(m!.text, /ended at once[\s\S]*down for a week/); assert.match((await s.mails()).at(-1)!.text, /looks at your reason/)
  for (let i = 0; i < 8; i++) say({}); await s.mails(OWNER); await s.mails()
  s.skip(DAY); const { length } = (say({}), say({}), say({}), say({}), await s.mails(OWNER)); assert.ok(length >= 1)
})

test("nobody reads that nothing was charged while that is not certain", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "year"), o = await s.order(me, "lifetime", { amount: s.billing.info(me).lifetime!.amount })
  s.sumup.pay(o.form!.checkout); s.sumup.down = true; s.billing.withdraw(me, id); assert.equal((await s.check(me, o.id)).state, "checking")
  s.sumup.down = false; await rounds(s, HOUR, 2); assert.equal((await s.check(me, o.id)).state, "refunded")
  // A try that came to nothing: the period is over, and cancelling ends the plan at once
  const ben = s.login(2), his = await s.buy(ben, "month"); s.sumup.down = true; at(s.contract(his).paid_until + HOUR); await s.work(); const { next } = s.billing.info(ben).contract!; assert.deepEqual([next!.due, next!.failed], [true, undefined])
})
