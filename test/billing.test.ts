// Paid plans: every way money moves, and everything that must never happen. SumUp and the mail server are stand-ins, time is moved.
import { clock, DAY, HOUR, openShop, OWNER, type Shop } from "./shop.ts"
import assert from "node:assert/strict"
import { rm } from "node:fs/promises"
import { after, afterEach, beforeEach, test } from "node:test"
import { blank } from "../shared/doc.ts"
import { addMonths, unused } from "../shared/plans.ts"
import { Refusal } from "../server/limits.ts"
import { shop as shopSettings } from "../server/settings.ts"
import { pdfText } from "./pdf.ts"

const log = console.error, open: Shop[] = []
let said: string[] = []
beforeEach(() => { clock.start(); said = []; console.error = (...m) => void said.push(m.map(String).join(" ")) })
afterEach(async () => { for (const s of open.splice(0)) { await s.close(); await rm(s.dir, { recursive: true, force: true }) } clock.stop(); console.error = log })
after(() => clock.stop())
const shop = async (more: Record<string, string> = {}) => { const s = await openShop(more); open.push(s); return s }
const refused = (n: number, text?: RegExp) => (e: unknown) => e instanceof Refusal && e.status === n && (!text || text.test(e.message))
const near = (a: number, b: number, ms = HOUR) => assert.ok(Math.abs(a - b) < ms, `${new Date(a).toISOString()} is about ${new Date(b).toISOString()}`)
const subjects = (m: { subject: string }[]) => m.map((x) => x.subject.replace("Gridlings: ", ""))
const at = (iso: string) => { clock.ahead += Date.parse(iso) - Date.now() }

test("months end where they should, and days left are rounded in favour of the buyer", () => {
  const jan = Date.UTC(2027, 0, 31, 12), days = (n: number) => new Date(addMonths(jan, n)).toISOString().slice(0, 13)
  assert.deepEqual([1, 2, 3, 13, 12].map(days), ["2027-02-28T12", "2027-03-31T12", "2027-04-30T12", "2028-02-29T12", "2028-01-31T12"])
  assert.equal(unused(1000, 0, 365 * DAY, 0), 1000); assert.equal(unused(1000, 0, 365 * DAY, 100 * DAY), Math.ceil(265000 / 365)); assert.equal(unused(100, 0, 30 * DAY, 29.5 * DAY), 4)
  assert.equal(unused(1000, 0, 365 * DAY, 400 * DAY), 0)
})

test("settings: what is missing is named without secrets, and nothing is on sale", () => {
  const all = { PAYMENTS: "1", SUBSCRIPTIONS: "1", SUMUP_API_KEY: "sup_sk_abc", SUMUP_MERCHANT_CODE: "M1", SMTP_URL: "smtp://u:hunter2@mail", MAIL_FROM: "a@example.org" }
  assert.deepEqual(shopSettings(all, true).prices, { month: 100, year: 1000, lifetime: 2500, commercial: 2000 })
  assert.deepEqual(shopSettings({}, true), { prices: {}, missing: [] })
  for (const k of ["SUMUP_API_KEY", "SUMUP_MERCHANT_CODE", "SMTP_URL", "MAIL_FROM"]) { const s = shopSettings({ ...all, [k]: " " }, true); assert.deepEqual([s.prices, s.missing], [{}, [k]]) }
  assert.deepEqual(shopSettings(all, false).missing, ["the settings for accounts"])
  assert.deepEqual(shopSettings({ ...all, SUBSCRIPTIONS: "" }, true).prices, { lifetime: 2500 })
  assert.deepEqual(shopSettings({ ...all, PRICE_LIFETIME: "", PRICE_YEAR: "12,50" }, true).prices, { month: 100, year: 1250, commercial: 2500 })
  for (const PRICE_YEAR of ["free", "-1", "0", "1.234"]) assert.match(shopSettings({ ...all, PRICE_YEAR }, true).missing.join(), /PRICE_YEAR/)
  const text = shopSettings({ ...all, SMTP_URL: "http://u:hunter2@mail", PAYMENTS: "yes", PRICE_MONTH: "x" }, true).missing.join()
  assert.doesNotMatch(text, /hunter2|sup_sk/); assert.match(text, /PAYMENTS \(it must be 1 or 0\)/, "whoever wrote yes hears why nothing is on sale")
  assert.deepEqual(shopSettings({ ...all, PAYMENTS: "0" }, true).prices, {}); assert.ok(shopSettings({ ...all, PAYMENTS: "0" }, true).sumup, "but who bought before is still served")
})

test("lifetime: the plan starts only when the server itself saw the payment, and is confirmed by mail", async () => {
  const s = await shop(), me = s.login(), o = await s.order(me, "lifetime")
  assert.equal(o.state, "pay"); assert.equal(o.amount, 2500)
  assert.equal((await s.check(me, o.id)).state, "pay", "whatever the form said"); assert.equal(s.login().plan, "free")
  s.sumup.pay(o.form!.checkout, { decline: true })
  assert.equal((await s.check(me, o.id)).state, "failed"); assert.equal(s.login().plan, "free")
  s.sumup.pay(o.form!.checkout)
  assert.equal((await s.check(me, o.id)).state, "active"); assert.equal(s.login().plan, "unlimited")
  const [m, ...more] = await s.mails()
  assert.equal(more.length, 0); assert.match(m!.subject, new RegExp(o.id))
  for (const t of [/Attached as PDF: your receipt for €25\.00 and your contract\./, /§\s19 UStG/, /Right of withdrawal/, /Form for withdrawal/, /Cancelling a subscription/, /Test Operator/, /does not renew/]) assert.match(m!.text, t)
  const c = s.contract(o.id); assert.deepEqual([c.provider, c.country, c.price, c.paid_until], ["sumup", "DE", 2500, null]); assert.match(c.confirmation, /Right of withdrawal/); assert.doesNotMatch(c.confirmation, /\{\{|Attached/)
  const { contract } = s.billing.info(me); assert.equal(contract!.next, undefined); assert.equal(contract!.payments[0]!.amount, 2500)
  await assert.rejects(s.order(me, "lifetime"), refused(409)); await assert.rejects(s.order(me, "month"), refused(409))
  // Nothing private in the log
  assert.doesNotMatch(said.join(), /sup_sk|@example/)
})

test("a subscription: the card is saved, then charged, also if the bank asks", async () => {
  const s = await shop(), me = s.login(), o = await s.order(me, "month")
  assert.equal(o.state, "save"); assert.equal(s.sumup.checkouts.get(o.form!.checkout)!.amount, 0)
  s.sumup.bank = true; s.sumup.pay(o.form!.checkout, { save: true })
  const asks = await s.check(me, o.id)
  assert.equal(asks.state, "confirm"); assert.match(asks.step!.url, /\/bank$/); assert.equal((await s.check(me, o.id)).state, "confirm", "also after a reload")
  assert.equal(s.login().plan, "free")
  const said = await (await fetch(`${asks.step!.url}/yes?id=${asks.step!.fields.id}`, { redirect: "manual" })).headers.get("location")
  assert.match(said!, new RegExp(`^http://localhost/checkout\\?order=${o.id}`))
  assert.equal((await s.check(me, o.id)).state, "active")
  const { next } = s.billing.info(me).contract!; assert.equal(next!.amount, 100); near(next!.at, addMonths(Date.now(), 1))
  assert.deepEqual(s.kept, { F1: 0 + 100 })
  assert.match((await s.mails())[0]!.text, /renews for €1 a month until you cancel/)
})

test("if the card was not saved, or was declined, nothing is charged and it can be tried again", async () => {
  const s = await shop(), me = s.login(), o = await s.order(me, "year")
  s.sumup.pay(o.form!.checkout)
  assert.equal((await s.check(me, o.id)).state, "unsaved")
  s.sumup.decline = true
  const two = await s.order(me, "year"); s.sumup.pay(two.form!.checkout, { save: true })
  assert.equal((await s.check(me, two.id)).state, "failed")
  assert.deepEqual(s.kept, {}); assert.equal(s.login().plan, "free")
  s.sumup.decline = false
  await s.buy(me, "year")
  assert.deepEqual(s.kept, { F1: 1000 }); assert.equal([...s.sumup.cards.values()].filter((c) => c.active).length, 1, "only the card that is used stays")
  // Left alone after the card was saved: never charged without the buyer
  const ben = s.login(2), left = await s.order(ben, "year"); s.sumup.pay(left.form!.checkout, { save: true })
  await s.pass(4 * HOUR); await s.pass(HOUR)
  assert.equal(s.contract(left.id).why, "abandoned"); assert.equal([...s.sumup.cards.values()].filter((c) => c.active).length, 1); assert.equal(s.sumup.charges.length, 1)
  await s.pass(40 * DAY); assert.equal(s.contract(left.id), undefined, "nothing is kept of it")
})

test("outside the EU nothing is sold, and neither at another price, twice, or to whom the owner gave it", async () => {
  const s = await shop(), me = s.login()
  for (const country of ["US", "CH", "GB", "de", "", null, "XX"]) await assert.rejects(s.order(me, "year", { country }), refused(403, /only available in the EU/))
  await assert.rejects(s.order(me, "year", { amount: 1 }), refused(409, /price has changed/)); await assert.rejects(s.order(me, "week" as never), refused(409))
  for (const email of ["", "x", "a@b", "a@b.de\nBcc: c@d.de", "a@b.de,c@d.de", "<a@b.de>", "a@b..de"]) await assert.rejects(s.order(me, "year", { email }), refused(400))
  assert.equal(s.sumup.asked.length, 0)
  s.rows("UPDATE accounts SET plan = 'unlimited' RETURNING id")
  await assert.rejects(s.order(me, "year"), refused(409, /unlimited already/))
})

test("a wrong amount, currency, merchant or reference never activates a plan", async () => {
  for (const wrong of [{ amount: 1 }, { currency: "USD" }, { merchant_code: "OTHER" }, { checkout_reference: "GL-XXXXX-YYYYY-F1-1" }]) {
    const s = await shop(), me = s.login(), o = await s.order(me, "lifetime")
    s.sumup.pay(o.form!.checkout); s.sumup.wrong = wrong
    assert.notEqual((await s.check(me, o.id)).state, "active"); await s.pass(HOUR)
    assert.equal(s.login().plan, "free"); assert.match(subjects(await s.mails(OWNER)).join(), /does not match/)
  }
})

test("with the notification lost and the tab closed, a paid order still starts", async () => {
  const s = await shop(), me = s.login(), o = await s.order(me, "lifetime")
  s.sumup.pay(o.form!.checkout)
  await s.pass(2 * 60_000)
  assert.equal(s.login().plan, "unlimited"); assert.equal((await s.mails()).length, 1)
  // Not paid: closed after a while, and it can never be paid later
  const ben = s.login(2), left = await s.order(ben, "lifetime")
  await s.pass(3 * HOUR)
  assert.equal(s.sumup.checkouts.get(left.form!.checkout)!.status, "EXPIRED"); assert.equal(s.contract(left.id).why, "abandoned")
  assert.equal((await s.check(ben, left.id)).state, "over")
})

test("two tabs: the older order is closed, and what is paid twice goes back", async () => {
  const s = await shop(), me = s.login(), one = await s.order(me, "lifetime"), two = await s.order(me, "lifetime")
  assert.equal(s.sumup.pay(one.form!.checkout), false, "the first form is dead")
  assert.ok(s.sumup.pay(two.form!.checkout)); assert.equal((await s.check(me, two.id)).state, "active")
  // Paid in the first tab before the second order: that one counts, and nothing new is ordered
  const ben = s.login(2), first = await s.order(ben, "lifetime"); s.sumup.pay(first.form!.checkout)
  await assert.rejects(s.order(ben, "month"), refused(409, /lifetime already/)); assert.equal(s.login(2).plan, "unlimited")
  // Both at the same moment
  const eve = s.login(3), both = await Promise.allSettled([s.order(eve, "year"), s.order(eve, "lifetime"), s.order(eve, "year")])
  assert.equal(s.rows("SELECT count(*) n FROM contracts WHERE account = ? AND state = 'open'", eve.id)[0].n, 1); assert.ok(both.some((b) => b.status === "fulfilled"))
  // The provider takes a payment for an order that was closed: it goes back
  await s.mails()
  const late = [...s.sumup.checkouts.values()].find((c) => c.checkout_reference.startsWith(one.id))!
  late.status = "PENDING"; s.sumup.pay(late.id)
  await s.pass(2 * HOUR)
  assert.equal(s.contract(one.id).why, "double"); assert.equal(s.sumup.charges.find((c) => c.reference.startsWith(one.id))!.back[0], 2500)
  assert.match(subjects(await s.mails()).join(), /you get a payment back/); assert.equal(s.contract(two.id).state, "active")
})

test("renewals: on time, over month ends, with receipts, and the price stays as agreed", async () => {
  const s = await shop(), me = s.login()
  at("2027-01-31T10:00:00Z")
  const id = await s.buy(me, "month"); await s.mails()
  await s.restart({ PRICE_MONTH: "9" })
  at("2027-02-28T09:59:00Z"); await s.work(); assert.deepEqual(s.kept, { F1: 100 })
  at("2027-02-28T10:01:00Z"); await s.work(); assert.deepEqual(s.kept, { F1: 100, R2: 100 })
  at("2027-03-31T09:59:00Z"); await s.work(); assert.equal(s.sumup.charges.length, 2)
  at("2027-03-31T10:01:00Z"); await s.work(); await s.work(); assert.deepEqual(s.kept, { F1: 100, R2: 100, R3: 100 })
  assert.equal(new Date(s.contract(id).paid_until).toISOString().slice(0, 16), "2027-04-30T10:00")
  assert.equal(s.sumup.charges[1]!.type, "RECURRING")
  const mails = await s.mails(); assert.equal(mails.length, 2)
  assert.deepEqual(mails.map((m) => m.files.map((f) => f.name)), [2, 3].map((n) => [`gridlings-receipt-${id}-R${n}-1.pdf`])); assert.match(mails[0]!.text, /Attached as PDF: your receipt for €1\.00\./)
  assert.match(pdfText(mails[0]!.files[0]!.data)[0]!, /28 February 2027 to 31 March 2027[\s\S]*Total paid\n€1\.00/); assert.match(mails[0]!.text, /localhost\/cancel/)
})

test("a yearly subscriber is reminded once, 7 days ahead", async () => {
  const s = await shop(), me = s.login()
  await s.buy(me, "year"); await s.mails()
  await s.pass(357 * DAY); assert.equal((await s.mails()).length, 0)
  await s.pass(1.5 * DAY); await s.pass(DAY); assert.deepEqual(subjects(await s.mails()), ["your yearly subscription renews soon"])
  await s.pass(7 * DAY); assert.deepEqual(s.kept, { F1: 1000, R2: 1000 })
  await s.mails(); await s.pass(300 * DAY); assert.equal((await s.mails()).length, 0)
})

test("after a long outage one period is charged, not all that were missed", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month")
  s.sumup.down = true
  for (let i = 0; i < 100; i++) await s.pass(DAY)
  assert.equal(s.contract(id).state, "active", "an outage is no decline"); assert.equal(s.contract(id).failing_since, null); assert.equal(s.login().plan, "unlimited")
  s.sumup.down = false
  await s.pass(2 * DAY)
  assert.deepEqual(s.kept, { F1: 100, R2: 100 }); near(s.contract(id).paid_until, addMonths(Date.now(), 1), 3 * DAY)
  await s.pass(20 * DAY); assert.equal(s.sumup.charges.length, 2)
  // Only a few days late: the day of the month stays
  const due = s.contract(id).paid_until; s.skip(due - Date.now() + 5 * DAY); await s.work()
  assert.equal(s.contract(id).paid_until, addMonths(s.contract(id).anchor, 2)); assert.equal(s.sumup.charges.length, 3)
})

test("a declined renewal is tried on days 3, 7 and 14 with the plan active, then it ends without a debt", async () => {
  const s = await shop(), me = s.login(), { room } = await s.rooms.createFor(blank(), me), id = await s.buy(me, "month"), due = s.contract(id).paid_until
  await s.mails(); s.sumup.decline = true
  const tries: number[] = []
  let before = s.sumup.checkouts.size
  for (at(new Date(due - HOUR).toISOString()); s.contract(id).state === "active"; await s.pass(HOUR * 6)) {
    if (s.sumup.checkouts.size > before) { tries.push(Math.floor((Date.now() - due) / DAY)); before = s.sumup.checkouts.size }
    assert.equal(s.login().plan, "unlimited")
  }
  tries.push(Math.floor((Date.now() - due) / DAY))
  assert.deepEqual(tries, [0, 3, 7, 14]); assert.equal(s.sumup.checkouts.size, 6)
  assert.deepEqual(subjects(await s.mails()), [...Array(3).fill("your payment did not go through"), `your subscription ${id} has ended`])
  assert.deepEqual(s.kept, { F1: 100 }); assert.equal(s.login().plan, "free"); assert.equal([...s.sumup.cards.values()].some((c) => c.active), false)
  // All minis have a fresh 90 days
  const life = s.accounts.life(room.id, { changed: 0, marked: true }, true)!; assert.equal(life.state, "kept"); near(life.until!, Date.now() + 90 * DAY, DAY)
})

test("another card while a renewal fails is charged at once, and the old one is removed", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"), old = s.contract(id).card
  s.sumup.decline = true; at(new Date(s.contract(id).paid_until + HOUR).toISOString()); await s.work()
  assert.ok(s.billing.info(me).contract!.next!.failed)
  s.sumup.decline = false
  const o = await s.billing.changeCard(me); assert.equal(o.state, "save")
  s.sumup.pay(o.form!.checkout); s.billing.lookAgain(); assert.equal((await s.billing.checkCard(me)).state, "unsaved"); assert.equal(s.contract(id).card, old)
  const again = await s.billing.changeCard(me); s.sumup.pay(again.form!.checkout, { save: true }); s.billing.lookAgain()
  assert.equal((await s.billing.checkCard(me)).state, "active"); await s.work()
  assert.deepEqual(s.kept, { F1: 100, R2: 100 }); assert.equal(s.sumup.cards.get(old)!.active, false); assert.notEqual(s.contract(id).card, old)
  assert.equal(s.contract(id).failing_since, null)
  assert.match(subjects(await s.mails()).join(), /your new card/)
})

test("cancelling: until the end of the paid period, no charge after it, the card is gone at once", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"), until = s.contract(id).paid_until; await s.mails()
  assert.equal(s.billing.cancel(me), until); assert.equal(s.billing.cancel(me), until, "twice is no problem"); await s.work()
  assert.equal([...s.sumup.cards.values()].some((c) => c.active), false); assert.equal(s.billing.info(me).contract!.endsAt, until); assert.equal(s.billing.info(me).contract!.next, undefined)
  assert.equal(s.login().plan, "unlimited"); await assert.rejects(s.billing.changeCard(me), refused(409))
  assert.match((await s.mails())[0]!.text, /Nothing is charged any more/)
  at(new Date(until - HOUR).toISOString()); await s.work(); assert.equal(s.login().plan, "unlimited")
  await s.pass(2 * HOUR); assert.equal(s.login().plan, "free"); await s.pass(60 * DAY)
  assert.deepEqual(s.kept, { F1: 100 })
  assert.match((await s.mails())[0]!.text, /can be changed until[\s\S]*read-only until[\s\S]*Save all as ZIP/)
  await s.buy(me, "month"); assert.equal(s.login().plan, "unlimited", "and it can be bought again")
})

test("cancelled while a renewal is under way: it is not charged, or what still arrives goes back", async () => {
  for (const [at_, charged] of [[/^POST .*checkouts$/, 1], [/^PUT/, 2]] as const) {
    const s = await shop(), me = s.login(), id = await s.buy(me, "month")
    at(new Date(s.contract(id).paid_until + HOUR).toISOString())
    s.sumup.during = { at: at_, job: () => s.billing.cancel(me) }
    await s.work(); await s.pass(HOUR); await s.pass(HOUR)
    assert.equal(s.sumup.during, null); assert.equal(s.sumup.charges.length, charged); assert.deepEqual(s.kept, charged === 2 ? { F1: 100, R2: 0 } : { F1: 100 }); assert.equal(s.contract(id).state, "ended")
  }
})

test("a renewed year can be ended at once, and exactly the days left go back", async () => {
  const s = await shop(), me = s.login(); at("2027-03-01T10:00:00Z")
  const id = await s.buy(me, "year")
  assert.equal(s.billing.info(me).contract!.endNow, undefined); assert.throws(() => s.billing.endNow(me), refused(409))
  at("2028-03-01T10:01:00Z"); await s.work(); at("2028-06-09T11:00:00Z") // 100 days and an hour: 265 of 365 are left
  const back = Math.ceil((1000 * 265) / 365); assert.equal(s.billing.info(me).contract!.endNow, back)
  assert.equal(s.billing.endNow(me), back); await s.work()
  assert.deepEqual(s.kept, { F1: 1000, R2: 1000 - back }); assert.equal(s.contract(id).state, "ended"); assert.equal(s.login().plan, "free")
  assert.throws(() => s.billing.endNow(me), refused(409))
})

test("withdrawing gives everything back and ends the plan, without a fresh 90 days", async () => {
  const s = await shop(), me = s.login(), { room } = await s.rooms.createFor(blank(), me)
  s.skip(100 * DAY); assert.equal(s.accounts.life(room.id, room)!.state, "locked")
  const id = await s.buy(me, "lifetime"); assert.equal(s.accounts.life(room.id, room)!.state, "kept"); await s.mails()
  await s.pass(14.5 * DAY)
  assert.throws(() => s.billing.withdraw(me, "GL-OTHER-OTHER"), refused(409))
  assert.equal(s.billing.withdraw(me, id), 2500); await s.work()
  assert.deepEqual(s.kept, { F1: 0 }); assert.equal(s.login().plan, "free")
  const life = s.accounts.life(room.id, room)!; assert.equal(life.state, "locked"); near(life.until!, Date.now() + 30 * DAY)
  assert.match((await s.mails())[0]!.text, /€25\.00[\s\S]*None of them is deleted before/)
  assert.throws(() => s.billing.withdraw(me, id), refused(409))
  const again = await s.buy(me, "year"); await s.pass(15 * DAY); assert.equal(s.billing.info(me).contract!.withdrawUntil, undefined); assert.throws(() => s.billing.withdraw(me, again), refused(409))
})

test("from a subscription to lifetime: unused time is taken off, and comes back after a withdrawal", async () => {
  const s = await shop(), me = s.login(); at("2027-03-01T10:00:00Z")
  const sub = await s.buy(me, "year"); at("2027-06-09T11:00:00Z")
  const credit = Math.ceil((1000 * 265) / 365), { lifetime } = s.billing.info(me); assert.deepEqual(lifetime, { credit, amount: 2500 - credit })
  await assert.rejects(s.order(me, "lifetime"), refused(409, /price has changed/))
  const life = await s.buy(me, "lifetime", { amount: 2500 - credit })
  assert.equal(s.contract(sub).why, "upgraded"); assert.equal(s.login().plan, "unlimited"); assert.equal([...s.sumup.cards.values()].some((c) => c.active), false)
  await s.pass(10 * DAY); s.billing.withdraw(me, life); await s.work()
  const c = s.contract(sub); assert.equal(c.state, "active"); near(c.ends_at, Date.now() + 265 * DAY, DAY); assert.equal(s.login().plan, "unlimited")
  assert.deepEqual(s.sumup.charges.map((x) => x.amount - (x.back[0] ?? 0)), [1000, 0])
  await s.pass(266 * DAY); assert.equal(s.contract(sub).state, "ended"); assert.equal(s.login().plan, "free"); assert.equal(s.sumup.charges.length, 2)
})

test("what the owner granted and what was paid never end each other", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month")
  s.rows("UPDATE accounts SET plan = 'unlimited' RETURNING id"); s.billing.withdraw(me, id); assert.equal(s.login().plan, "unlimited")
  s.rows("UPDATE accounts SET plan = 'free' RETURNING id"); assert.equal(s.login().plan, "free")
  await s.buy(me, "month"); assert.equal(s.login().plan, "unlimited")
})

test("deleting the account gives back what is due and leaves nothing that leads to a person", async () => {
  const s = await shop()
  const gone = (me: ReturnType<typeof s.login>) => { s.accounts.deleteAccount(me, s.accounts.count(me), (q) => s.billing.contracts.leave(q, me.id)); return s.work() }
  const anna = s.login(), life = await s.buy(anna, "lifetime"); assert.equal(s.billing.info(anna).whenDeleted, 2500)
  await gone(anna); assert.deepEqual(s.kept, { F1: 0 })
  const c = s.contract(life); assert.deepEqual([c.account, c.email, c.customer, c.card, c.confirmation], [null, null, null, null, null]); assert.deepEqual([c.country, c.provider, c.price], ["DE", "sumup", 2500]); assert.ok(s.rows("SELECT tx FROM payments")[0].tx)
  assert.match((await s.mails()).at(-1)!.text, /You deleted your account[\s\S]*€25\.00/); assert.equal(s.rows("SELECT * FROM mails").length, 0)
  // A subscription and lifetime, both within 14 days; and one in its second year; and an order that is still open
  const ben = s.login(2); await s.buy(ben, "year"); await s.buy(ben, "lifetime", { amount: 1500 }); assert.equal(s.billing.info(ben).whenDeleted, 2500); await gone(ben)
  const eve = s.login(3); await s.buy(eve, "year"); await s.pass(366 * DAY); await s.pass(100 * DAY); const due = s.billing.info(eve).whenDeleted; assert.ok(due > 700 && due < 740); await gone(eve)
  const kim = s.login(4), o = await s.order(kim, "lifetime"); s.sumup.pay(o.form!.checkout); await gone(kim)
  assert.deepEqual(s.sumup.charges.map((x) => x.amount - (x.back[0] ?? 0)), [0, 0, 0, 1000, 1000 - due, 0])
  await s.pass(2 * HOUR); assert.equal(s.rows("SELECT count(*) n FROM contracts WHERE account IS NOT NULL OR email IS NOT NULL OR customer IS NOT NULL")[0].n, 0)
  await s.pass(10 * 365 * DAY); assert.equal(s.rows("SELECT count(*) n FROM payments")[0].n, 0, "after the years bookkeeping needs, that goes as well")
})
