// The plan for commercial use: it can take the place of a subscription, and lifetime waits behind it. SumUp and the mail server are stand-ins, time is moved.
import { clock, DAY, HOUR, openShop, type Shop } from "./shop.ts"
import assert from "node:assert/strict"
import { rm } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after, afterEach, beforeEach, test } from "node:test"
import { blank } from "../shared/doc.ts"
import { FILE, openDatabase, SAFE_COPY, STEPS } from "../server/database.ts"
import { Refusal } from "../server/limits.ts"
import { shop as shopSettings } from "../server/settings.ts"
import { tempDir } from "./harness.ts"
import { pdfText } from "./pdf.ts"

const log = console.error, open: Shop[] = []
beforeEach(() => { clock.start(); console.error = () => {} })
afterEach(async () => { for (const s of open.splice(0)) { await s.close(); await rm(s.dir, { recursive: true, force: true }) } clock.stop(); console.error = log })
after(() => clock.stop())
const shop = async () => { const s = await openShop(); open.push(s); return s }
const refused = (n: number, text?: RegExp) => (e: unknown) => e instanceof Refusal && e.status === n && (!text || text.test(e.message))
const at = (time: string | number) => { clock.ahead += (typeof time === "number" ? time : Date.parse(time)) - Date.now() }
/** Every mail about a payment has its receipt as PDF. */
const receipt = (m: { files: { name: string; data: Buffer }[] }) => pdfText(m.files.find((f) => /receipt/.test(f.name))!.data).join("\n")
/** Somebody who has had lifetime for a while, with one mini, and then takes commercial use, too */
async function both() {
  const s = await shop(), me = s.login(), { room } = await s.rooms.createFor(blank(), me); at("2027-03-01T10:00:00Z")
  const life = await s.buy(me, "lifetime"); await s.pass(20 * DAY); const id = await s.buy(me, "commercial"); await s.mails()
  const mini = () => s.accounts.life(room.id, room, true)!
  return { s, me, life, id, mini, back: async () => {
    assert.equal(s.contract(life).state, "active"); assert.equal(s.login().plan, "unlimited"); assert.equal(s.billing.info(me).contract!.id, life); assert.equal(mini().until, undefined)
    const last = (await s.mails()).at(-1)!.text; assert.match(last, /lifetime plan goes on/); assert.doesNotMatch(last, /read-only|deleted/)
    await s.pass(200 * DAY); assert.equal(mini().until, undefined); assert.equal(s.contract(life).state, "active")
  } }
}

test("it costs twice as much as a year unless the owner says otherwise, and is sold with the subscriptions", () => {
  const all = { PAYMENTS: "1", SUBSCRIPTIONS: "1", SUMUP_API_KEY: "k", SUMUP_MERCHANT_CODE: "M1", SMTP_URL: "smtp://mail", MAIL_FROM: "a@example.org" }
  const price = (more: object) => shopSettings({ ...all, ...more }, true).prices.commercial
  assert.deepEqual([{}, { PRICE_YEAR: "12,55" }, { PRICE_YEAR: "" }, { PRICE_COMMERCIAL: "30" }, { PRICE_COMMERCIAL: "" }, { SUBSCRIPTIONS: "" }].map(price), [2000, 2510, 2000, 3000, undefined, undefined])
  assert.match(shopSettings({ ...all, PRICE_COMMERCIAL: "much" }, true).missing.join(), /PRICE_COMMERCIAL/)
})

test("it runs for a year, is announced before it renews, and can be ended early from the second year on", async () => {
  const s = await shop(), me = s.login(); at("2027-03-01T10:00:00Z")
  const id = await s.buy(me, "commercial"), [m] = await s.mails(); assert.equal(new Date(s.contract(id).paid_until).toISOString().slice(0, 10), "2028-03-01")
  assert.match(m!.text, /Yearly subscription for commercial use, €20 a year[\s\S]*you may sell what you make[\s\S]*renews for €20 a year[\s\S]*COMMERCIAL USE[\s\S]*also for businesses/); assert.doesNotMatch(m!.text, /lifetime plan waits/)
  assert.match(receipt(m!), /yearly subscription for commercial use[\s\S]*€20\.00/)
  for (const plan of ["month", "year", "lifetime", "commercial"] as const) await assert.rejects(s.order(me, plan), refused(409, plan === "commercial" ? /this plan already/ : /includes what the other plans give/))
  const { lifetime, commercial, contract } = s.billing.info(me); assert.deepEqual([lifetime, commercial, contract!.endNow], [undefined, undefined, undefined])
  at("2028-02-23T11:00:00Z"); await s.work(); assert.match((await s.mails())[0]!.text, /We then charge €20 to your card for another year/)
  at("2028-03-01T10:01:00Z"); await s.work(); assert.deepEqual(s.kept, { F1: 2000, R2: 2000 })
  at("2028-06-09T11:00:00Z"); const back = Math.ceil((2000 * 265) / 365); assert.equal(s.billing.endNow(me), back); await s.work()
  assert.deepEqual(s.kept, { F1: 2000, R2: 2000 - back }); assert.equal(s.login().plan, "free")
})

test("in place of a subscription: the days left come off the first payment only, and are back after a withdrawal", async () => {
  const s = await shop(), me = s.login(); at("2027-03-01T10:00:00Z")
  const sub = await s.buy(me, "year"); at("2027-06-09T11:00:00Z"); await s.mails()
  const credit = Math.ceil((1000 * 265) / 365); assert.deepEqual(s.billing.info(me).commercial, { credit, amount: 2000 - credit })
  await assert.rejects(s.order(me, "commercial"), refused(409, /price has changed/))
  const id = await s.buy(me, "commercial", { amount: 2000 - credit }), [m] = await s.mails()
  assert.equal(s.contract(sub).why, "upgraded"); assert.equal([...s.sumup.cards.values()].filter((c) => c.active).length, 1, "only the new card is kept")
  assert.match(receipt(m!), /Price\n€20\.00\nUnused time of your subscription\n-€7\.27[\s\S]*€12\.73/)
  // Withdrawn: all that was paid for it goes back, and the subscription has its days again
  s.billing.withdraw(me, id); await s.work(); const old = s.contract(sub); assert.equal(old.state, "active"); assert.ok(Math.abs(old.ends_at - Date.now() - 265 * DAY) < DAY)
  assert.deepEqual(s.sumup.charges.map((c) => c.amount - (c.back[0] ?? 0)), [1000, 0]); assert.match((await s.mails())[0]!.text, /Your subscription goes on until .*when you changed to the other plan/)
  // Bought again and kept: the whole price is charged a year later, and its receipt says nothing of a discount.
  const { amount } = s.billing.info(me).commercial!, again = await s.buy(me, "commercial", { amount }); await s.mails(); at(s.contract(again).paid_until + HOUR); await s.work()
  assert.equal(s.sumup.charges.at(-1)!.amount, 2000); const r = receipt((await s.mails()).at(-1)!); assert.match(r, /€20\.00/); assert.doesNotMatch(r, /Unused time/)
})

test("deleting the account while both can still be withdrawn from gives back both", async () => {
  const s = await shop(), me = s.login(); await s.buy(me, "year"); await s.pass(HOUR); const { amount } = s.billing.info(me).commercial!; await s.buy(me, "commercial", { amount })
  assert.equal(s.billing.info(me).whenDeleted, amount + 1000)
  s.accounts.deleteAccount(me, 0, (q) => s.billing.contracts.leave(q, me.id)); await s.work(); assert.ok(s.sumup.charges.every((c) => c.back[0] === c.amount))
})

test("lifetime can only be put behind it once nobody can withdraw from lifetime any more", async () => {
  const s = await shop(), me = s.login(); await s.buy(me, "lifetime"); await s.pass(14.5 * DAY)
  assert.equal(s.billing.info(me).commercial, undefined); await assert.rejects(s.order(me, "commercial"), refused(409, /still withdraw from lifetime/))
  await s.pass(DAY); assert.deepEqual(s.billing.info(me).commercial, { amount: 2000, credit: 0 }); await s.order(me, "commercial"); await assert.rejects(s.order(me, "year"), refused(409, /lifetime already/))
})

test("lifetime waits, and is shown as waiting", async () => {
  const { s, me, life, id } = await both(), i = s.billing.info(me)
  assert.equal(i.contract!.id, id); assert.deepEqual(i.ended.map((e) => [e.id, e.waits]), [[life, true]]); assert.deepEqual(s.kept, { F1: 4500 })
  assert.equal(i.whenDeleted, 2000, "only what can still be withdrawn from")
  assert.match(s.contract(id).confirmation, /lifetime plan waits meanwhile/)
})
test("lifetime goes on after commercial use was cancelled", async () => {
  const { s, me, id, back } = await both(); s.billing.cancel(me); assert.match((await s.mails())[0]!.text, /lifetime plan then goes on/); at(s.contract(id).paid_until + HOUR); await s.work(); assert.equal(s.contract(id).state, "ended"); await back()
  await s.buy(me, "commercial"); assert.equal(s.login().plan, "unlimited", "and it can be bought again")
})
test("lifetime goes on after a withdrawal from commercial use", async () => {
  const { s, me, id, back } = await both(); assert.equal(s.billing.withdraw(me, id), 2000); await s.work(); assert.deepEqual(s.kept, { F1: 2500 }); await back()
})
test("lifetime goes on after commercial use could not be charged any more", async () => {
  const { s, id, back } = await both(); s.sumup.decline = true; at(s.contract(id).paid_until + HOUR); await s.work(); for (let i = 0; i < 15; i++) await s.pass(DAY); assert.equal(s.contract(id).why, "unpaid"); await back()
})
test("lifetime goes on after commercial use was ended at once, or charged back", async () => {
  const { s, me, id, back } = await both(); at(s.contract(id).paid_until + HOUR); await s.work(); await s.pass(30 * DAY); assert.ok(s.billing.endNow(me) > 1800); await s.work(); await back()
  const again = await s.buy(me, "commercial"); await s.mails(); s.rows("UPDATE contracts SET disputed_at = 1 WHERE id = ? RETURNING id", again); await s.work(); assert.equal(s.contract(again).why, "chargeback"); await back()
})
test("lifetime that waits for many years is still there, and goes with the account", async () => {
  const { s, me, life, id, back } = await both(); for (let i = 0; i < 11; i++) { at(s.contract(id).paid_until + HOUR); await s.work() }
  assert.equal(s.contract(life).why, "upgraded"); assert.equal(s.contract(id).period, 12); s.billing.cancel(me); at(s.contract(id).paid_until + HOUR); await s.work(); await back()
  await s.buy(me, "commercial"); await s.pass(20 * DAY); assert.equal(s.billing.info(me).whenDeleted, 0)
  s.accounts.deleteAccount(me, 1, (q) => s.billing.contracts.leave(q, me.id)); await s.work(); assert.equal(s.rows("SELECT count(*) n FROM contracts WHERE state <> 'ended' OR account IS NOT NULL")[0].n, 0)
})

test("somebody whose limits the owner lifted can buy it, but none of the others", async () => {
  const s = await shop(), me = s.login(); s.rows("UPDATE accounts SET plan = 'unlimited' RETURNING id")
  await assert.rejects(s.order(me, "year"), refused(409, /unlimited already/)); const id = await s.buy(me, "commercial"); await s.mails(); s.billing.withdraw(me, id); assert.match((await s.mails())[0]!.text, /lifted the limits/); assert.equal(s.login().plan, "unlimited")
})

test("a database from before gets the new plan and loses nothing, also with a column this version does not know", async () => {
  const s = await shop(), me = s.login(), ben = s.login(2), life = await s.buy(me, "lifetime"), gone = await s.buy(ben, "year"); s.billing.withdraw(ben, gone); await s.work()
  const tables = ["accounts", "contracts", "payments", "refunds", "mails", "old_cards"], rows = (d: DatabaseSync) => tables.map((t) => d.prepare(`SELECT * FROM ${t} ORDER BY 1`).all().map((r) => ({ ...r })))
  const made = (d: DatabaseSync) => d.prepare("SELECT name FROM sqlite_master WHERE tbl_name = 'contracts' ORDER BY name").all().map((x) => x.name)
  // How the version before made it, with the same sales, and one more column
  const dir = await tempDir(), from = join(s.dir, FILE); await s.rooms.close(); s.billing.close(); s.accounts.close()
  const old = openDatabase(dir, STEPS.slice(0, 3)); old.exec("PRAGMA foreign_keys = OFF"); old.prepare("ATTACH ? AS new").run(from); old.exec("ALTER TABLE new.contracts DROP COLUMN lang"); for (const t of tables) old.exec(`INSERT INTO main.${t} SELECT * FROM new.${t}`)
  old.exec("DETACH new; ALTER TABLE contracts ADD COLUMN extra TEXT; UPDATE contracts SET extra = 'kept'"); const before = rows(old), names = made(old); assert.deepEqual(before.slice(0, 4).map((r) => r.length), [2, 2, before[2]!.length, 1])
  assert.throws(() => old.exec("UPDATE contracts SET plan = 'commercial'"), /CHECK/); old.close()
  const db = openDatabase(dir); assert.deepEqual(rows(db), before.map((t, i) => (tables[i] === "contracts" ? t.map((c) => ({ ...c, lang: null })) : t))); assert.deepEqual(made(db), names); assert.equal(db.prepare("PRAGMA foreign_keys").get()!.foreign_keys, 1)
  db.prepare("UPDATE contracts SET plan = 'commercial' WHERE id = ?").run(life); assert.throws(() => db.exec("UPDATE contracts SET plan = 'week'"), /CHECK/)
  assert.throws(() => db.prepare("INSERT INTO payments (contract, provider, country, kind, period, reference, amount, created_at, valid_until) VALUES ('GL-NONE', 'sumup', 'DE', 'first', 1, 'x', 1, 1, 1)").run(), /FOREIGN KEY/)
  // Payments still belong to the table that took the place of the old one.
  const n = () => db.prepare("SELECT count(*) n FROM payments WHERE contract = ?").get(life)!.n; assert.ok(n()); db.prepare("DELETE FROM contracts WHERE id = ?").run(life); assert.equal(n(), 0); db.close()
  const copy = new DatabaseSync(join(dir, SAFE_COPY), { readOnly: true }); assert.deepEqual(rows(copy), before); copy.close(); await rm(dir, { recursive: true }); Object.assign(s, s.serve())
})
