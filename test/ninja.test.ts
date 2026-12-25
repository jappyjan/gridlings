// Copies of payments and refunds for the owner's bookkeeping: each one once, never open, and never in the way of a purchase.
import { clock, DAY, HOUR, MAIL, openShop, OWNER, type Shop } from "./shop.ts"
import assert from "node:assert/strict"
import { cp, readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after, afterEach, before, beforeEach, test } from "node:test"
import { FILE, openDatabase, SAFE_COPY, STEPS } from "../server/database.ts"
import { shop as shopSettings } from "../server/settings.ts"
import { tempDir, until } from "./harness.ts"
import { startNinja, TOKEN, type FakeNinja } from "./ninja.ts"

const log = console.error, open: Shop[] = [], ninjas: FakeNinja[] = [], MINUTE = 60_000
let said: string[] = []
before(() => { clock.start() })
beforeEach(() => { clock.start(); said = []; console.error = (...m) => void said.push(m.map(String).join(" ")) })
afterEach(async () => { for (const s of open.splice(0)) { await s.close(); await rm(s.dir, { recursive: true, force: true }) } for (const n of ninjas.splice(0)) await n.close(); clock.stop(); console.error = log })
after(() => clock.stop())
const shop = async (on = true, more: Record<string, string> = {}) => { const n = await startNinja(); ninjas.push(n); const s = await openShop(on ? { INVOICE_NINJA_URL: n.url, INVOICE_NINJA_TOKEN: TOKEN, ...more } : more); open.push(s); return { s, n } }
const at = (time: number | string) => { clock.ahead += (typeof time === "string" ? Date.parse(time) : time) - Date.now() }
/** Every booking: number, date, amount */
const books = (n: FakeNinja) => n.payments.map((p) => [p.number, p.date, p.amount])
/** Each number once, as an invoice and as a payment that match, and nothing that looks unpaid */
const tidy = (n: FakeNinja) => {
  assert.deepEqual(n.open, []); assert.deepEqual(n.invoices.map((i) => [i.number, i.date, i.amount]).sort(), books(n).sort()); assert.equal(new Set(n.payments.map((p) => p.number)).size, n.payments.length)
  assert.equal(n.clients.length, 1); assert.equal(n.mails, 0); assert.ok(!n.asked.some((a) => /refund/.test(a)))
}
const settled = async (s: Shop) => { for (let i = 0; i < 12; i++) await s.pass(HOUR) }

test("settings: both or nothing, https only, and no token in what is said", () => {
  const all = { INVOICE_NINJA_URL: "https://books.example.com/", INVOICE_NINJA_TOKEN: "hunter2" }
  assert.deepEqual(shopSettings(all, true).ninja, { url: "https://books.example.com", token: "hunter2" }); assert.equal("ninjaMissing" in shopSettings(all, true), false)
  assert.equal(shopSettings({ ...all, INVOICE_NINJA_URL: "https://x.example/ninja/api/v1/" }, true).ninja!.url, "https://x.example/ninja")
  assert.deepEqual(shopSettings({ ...all, INVOICE_NINJA_TOKEN: "" }, true).ninjaMissing, ["INVOICE_NINJA_TOKEN"]); assert.deepEqual(shopSettings({ INVOICE_NINJA_TOKEN: "hunter2" }, true).ninjaMissing, ["INVOICE_NINJA_URL"])
  for (const INVOICE_NINJA_URL of ["http://books.example.com", "books", "ftp://x"]) { const s = shopSettings({ ...all, INVOICE_NINJA_URL }, true); assert.equal(s.ninja, undefined); assert.match(s.ninjaMissing!.join(), /must start with https/) }
  assert.ok(shopSettings({ ...all, INVOICE_NINJA_URL: "http://localhost:9" }, true).ninja)
})

test("not set, nothing goes anywhere; set later, everything from before is copied", async () => {
  const { s, n } = await shop(false), me = s.login(); at("2026-12-25T23:30:00Z") // the 26th for the seller
  const id = await s.buy(me, "lifetime"); at("2026-12-28T10:00:00Z"); s.billing.withdraw(me, id); await s.work()
  assert.deepEqual(n.asked, []); assert.equal(s.rows("SELECT copied_at FROM payments")[0].copied_at, null)
  s.accounts.deleteAccount(me, 0, (q) => s.billing.contracts.leave(q, me.id)) // its refund can still be copied
  await s.restart({ INVOICE_NINJA_URL: n.url, INVOICE_NINJA_TOKEN: TOKEN }); await s.work()
  assert.deepEqual(books(n), [[`${id}-F1-1`, "2026-12-26", 25], [`${id}-F1-1-R1`, "2026-12-28", -25]]); tidy(n)
  const asked = n.asked.length; await s.pass(DAY); assert.equal(n.asked.length, asked, "and then nothing more")
  await s.restart({ INVOICE_NINJA_TOKEN: "" }); assert.match(said.join(), /not copied to Invoice Ninja\. Missing or wrong: INVOICE_NINJA_TOKEN\./)
})

test("every kind of payment and refund is there once, with what bookkeeping needs, and nothing else", async () => {
  const { s, n } = await shop(), me = s.login(); at("2027-03-01T10:00:00Z")
  const sub = await s.buy(me, "year", { country: "AT" }); at("2028-03-01T10:01:00Z"); await s.work() // renewed
  at("2028-06-09T11:00:00Z"); const credit = Math.ceil((1000 * 265) / 365), life = await s.buy(me, "lifetime", { amount: 2500 - credit })
  // A year, renewed and ended at once: a part goes back
  const ben = s.login(2), year = await s.buy(ben, "year"); at("2029-06-09T11:01:00Z"); await s.work(); at("2029-09-17T12:00:00Z"); const back = s.billing.endNow(ben); await s.work()
  // Paid twice
  const eve = s.login(3), one = await s.order(eve, "lifetime"), two = await s.buy(eve, "lifetime"), late = s.sumup.checkouts.get(one.form!.checkout)!; late.status = "PENDING"; s.sumup.pay(late.id); s.rows("UPDATE payments SET look_at = 0 WHERE contract = ? RETURNING id", one.id); await s.pass(HOUR)
  // A declined one and saved cards are no bookings.
  const kim = s.login(4); s.sumup.decline = true; const no = await s.order(kim, "month"); s.sumup.pay(no.form!.checkout, { save: true }); await s.check(kim, no.id); await s.work()
  const euros = (c: number) => c / 100, day = "2029-09-17"
  assert.deepEqual(books(n), [[`${sub}-F1-1`, "2027-03-01", 10], [`${sub}-R2-1`, "2028-03-01", 10], [`${life}-F1-1`, "2028-06-09", euros(2500 - credit)], [`${year}-F1-1`, "2028-06-09", 10], [`${year}-R2-1`, "2029-06-09", 10], [`${year}-R2-1-R1`, day, -euros(back)], [`${two}-F1-1`, day, 25], [`${one.id}-F1-1`, day, 25], [`${one.id}-F1-1-R1`, day, -25]]); tidy(n)
  const invoice = (number: string) => n.invoices.find((i) => i.number === number)!, lines = (number: string) => invoice(number).line_items.map((l) => [l.notes, l.cost])
  assert.deepEqual(lines(`${life}-F1-1`), [[`Gridlings, lifetime, contract ${life}`, 25], ["Unused time of the subscription before", -euros(credit)]])
  assert.match(lines(`${sub}-R2-1`)[0]![0] as string, /yearly subscription, contract .*, 1 March 2028 to 1 March 2029/); assert.match(lines(`${year}-R2-1-R1`)[0]![0] as string, new RegExp(`^Refund for ${year}-R2-1: `)); assert.match(lines(`${one.id}-F1-1`)[0]![0] as string, /Paid twice/)
  assert.match(invoice(`${sub}-F1-1`).public_notes, /§\s19 UStG[\s\S]*Buyer's country: AT[\s\S]*SumUp/); assert.equal(n.payments[0]!.transaction_reference, s.sumup.charges[0]!.id)
  assert.ok(n.invoices.every((i) => i.line_items.every((l) => l.product_key === ""))); assert.deepEqual([n.clients[0]!.name, n.clients[0]!.contacts], ["Gridlings buyers", []])
  // Nothing about who bought it
  const sent = n.sent.join(), secret = [MAIL, "@", ...[me, ben, eve].map((a) => a.id), ...s.sumup.cards.keys(), ...s.sumup.customers]
  for (const x of secret) assert.ok(!sent.includes(x), x)
  assert.ok(!sent.includes(TOKEN)); assert.equal(s.rows("SELECT count(*) n FROM payments WHERE copied_at IS NOT NULL AND (amount = 0 OR state NOT IN ('paid', 'extra'))")[0].n, 0)
})

test("whichever answer is lost, also with a crash right after it, there is one entry", async () => {
  for (const lose of [/^GET .*clients/, /^POST .*clients/, /^GET .*invoices/, /^POST .*invoices/, /^GET .*payments/, /^POST .*payments/]) for (const crash of [false, true]) {
    const { s, n } = await shop(), me = s.login(), what = `${lose} ${crash}`; n.lose = lose
    const id = await s.buy(me, "lifetime"); assert.equal(n.lose, null, what); assert.equal(s.login().plan, "unlimited")
    if (crash) await s.restart()
    await s.pass(10 * MINUTE); if (!lose.source.includes("clients")) n.lose = lose
    s.billing.withdraw(me, id); await settled(s)
    assert.deepEqual(books(n).map((b) => [b[0], b[2]]), [[`${id}-F1-1`, 25], [`${id}-F1-1-R1`, -25]], what); tidy(n)
  }
})

test("two servers, and a restored backup, make no second entry, also not of what the owner deleted", async () => {
  const { s, n } = await shop(), me = s.login(), copy = await tempDir()
  await s.rooms.close(); s.accounts.close(); await cp(s.dir, copy, { recursive: true }); await s.restart()
  n.down = true; const id = await s.buy(me, "lifetime"); n.down = false; n.slow = 20
  const next = s.serve(); s.skip(HOUR); await Promise.all([s.billing.work(), next.billing.work(), s.billing.work(), next.billing.work()]); n.slow = 0; assert.equal(n.payments.length, 1); tidy(n)
  await next.rooms.close(); next.billing.close(); next.accounts.close(); await s.restart()
  // An older server is stopped in the middle, and the newer one goes on
  s.billing.withdraw(me, id); let other: ReturnType<typeof s.serve> | undefined; n.during = () => { other = s.serve() }; await s.work(); await other!.billing.work(); s.skip(HOUR); await other!.billing.work(); assert.equal(n.payments.length, 2); tidy(n)
  await other!.rooms.close(); other!.billing.close(); other!.accounts.close(); await s.restart()
  // As if the copies had never been written down
  const forget = () => { for (const t of ["payments", "refunds"]) s.rows(`UPDATE ${t} SET copied_at = NULL RETURNING id`) }
  forget(); await s.work(); assert.equal(n.payments.length, 2); assert.equal(s.rows("SELECT count(*) n FROM payments WHERE copied_at IS NULL AND amount > 0")[0].n, 0)
  // Deleting an invoice renames it there, and deletes its payment, which keeps its number.
  n.invoices[0]!.is_deleted = true; n.invoices[0]!.number += "_deleted"; Object.assign(n.payments[0]!, { is_deleted: true, applied: 0 }); forget(); await s.work(); assert.equal(s.rows("SELECT count(*) n FROM payments WHERE copied_at IS NULL AND amount > 0")[0].n, 0); assert.equal(n.invoices.length, 2); assert.equal(n.payments.length, 2)
  await rm(copy, { recursive: true })
})

test("away for days: nobody who buys notices, it is asked rarely, and the owner gets one mail", async () => {
  const { s, n } = await shop(), me = s.login(); n.down = true
  const id = await s.buy(me, "lifetime"); assert.equal(s.login().plan, "unlimited"); assert.equal((await s.mails())[0]!.files.length, 2)
  s.billing.withdraw(me, id); await s.work(); assert.deepEqual(s.kept, { F1: 0 }); await s.buy(me, "month"); n.asked.length = 0
  for (let i = 0; i < 24; i++) await s.pass(2 * HOUR)
  assert.deepEqual(await s.mails(OWNER), []); assert.ok(n.asked.length > 4 && n.asked.length < 20, `${n.asked.length}`)
  for (let i = 0; i < 48; i++) await s.pass(2 * HOUR)
  const told = await s.mails(OWNER); assert.equal(told.length, 1); assert.match(told[0]!.subject, /not copied to Invoice Ninja/); assert.match(told[0]!.text, /Invoice Ninja answered 503/); assert.doesNotMatch(told[0]!.text + said.join(), new RegExp(`${TOKEN}|127\\.0\\.0\\.1|${MAIL}`))
  n.down = false; await settled(s); assert.equal(n.payments.length, 3); tidy(n)
  // Works again: the next outage is another matter
  assert.deepEqual(s.rows("SELECT key FROM meta WHERE key LIKE 'copies%'"), [])
})

test("a wrong token, or one entry that is refused, holds up nothing else", async () => {
  const { s, n } = await shop(), [me, ben] = [s.login(1), s.login(2)]; n.token = "other"
  const id = await s.buy(me, "lifetime"); assert.equal(n.clients.length, 0); assert.match(said.join(), /Invoice Ninja answered 403/)
  n.token = TOKEN; n.refuse = `${id}-F1-1`; const two = await s.buy(ben, "year"); s.skip(HOUR); await s.work()
  assert.deepEqual(n.payments.map((p) => p.number), [`${two}-F1-1`]); assert.match(said.join(), /answered 422 \(number\)/)
  n.refuse = ""; await settled(s); assert.equal(n.payments.length, 2); tidy(n)
})

test("what the owner changes there is left alone", async () => {
  const { s, n } = await shop(), me = s.login(); n.lose = /^POST .*invoices/
  await s.buy(me, "lifetime"); const [i] = n.invoices; assert.equal(i!.status_id, "1", "half of it is there"); i!.amount = 20
  await settled(s); assert.equal(n.payments.length, 0); assert.match(said.join(), /was changed in Invoice Ninja/)
  i!.status_id = "5"; await s.pass(DAY); assert.equal(n.payments.length, 0); assert.ok(s.rows("SELECT copied_at FROM payments")[0].copied_at, "cancelled by hand: that is settled")
})

test("a refund that SumUp refuses at first is made some minutes later, and once", async () => {
  const { s, n } = await shop(), me = s.login(), id = await s.buy(me, "lifetime")
  s.sumup.refuseRefunds = true; s.billing.withdraw(me, id); await s.work(); await s.pass(MINUTE); await s.pass(2 * MINUTE)
  assert.equal(s.rows("SELECT tries FROM refunds")[0].tries, 3); assert.deepEqual(await s.mails(OWNER), [], "too early to bother the owner")
  s.sumup.refuseRefunds = false; await s.pass(4 * MINUTE); assert.deepEqual(s.sumup.charges[0]!.back, [2500]); assert.equal(n.payments.length, 2); tidy(n)
})

test("the sales of the version before are all still there after the update, with a contract to print, and are copied", async () => {
  const { s, n } = await shop(false), me = s.login(), ben = s.login(2); at("2027-01-05T09:00:00Z")
  const id = await s.buy(me, "lifetime"), gone = await s.buy(ben, "lifetime"); s.billing.withdraw(ben, gone); await s.work(); await s.mails()
  await s.rooms.close(); s.billing.close(); s.accounts.close()
  // Back to what the version before had, with its text in place of the receipt, and a mail that is still waiting
  const tables = ["accounts", "contracts", "payments", "refunds", "mails"], columns = (db: DatabaseSync) => tables.map((t) => db.prepare(`SELECT name, type, "notnull", dflt_value FROM pragma_table_info('${t}')`).all().map((c) => ({ ...c })))
  const old = await readFile("test/confirmation-2026-12.txt", "utf8"), db = new DatabaseSync(join(s.dir, FILE))
  db.exec(`DROP INDEX payments_copy; DROP INDEX refunds_copy; ALTER TABLE mails DROP COLUMN receipt; ALTER TABLE contracts DROP COLUMN lang; ${["payments", "refunds"].flatMap((t) => ["copied_at", "copy_tries", "copy_at"].map((c) => `ALTER TABLE ${t} DROP COLUMN ${c};`)).join("")} PRAGMA user_version = 2`)
  db.prepare("UPDATE contracts SET confirmation = ? WHERE id = ?").run(old, id)
  db.prepare("INSERT INTO mails (recipient, subject, body, created_at, next_at) VALUES (?, 'Waiting', ?, ?, 0)").run(MAIL, old, Date.now())
  const empty = await tempDir(), v2 = openDatabase(empty, STEPS.slice(0, 2)); assert.deepEqual(columns(db), columns(v2)); v2.close(); await rm(empty, { recursive: true })
  const all = (d: DatabaseSync) => tables.map((t) => d.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all().map((r) => ({ ...r }))), before = all(db); db.close()
  assert.deepEqual(before.map((r) => r.length), [2, 2, 2, 1, 1])
  const now = openDatabase(s.dir), after = all(now); now.close()
  before.forEach((rows, t) => rows.forEach((r, i) => assert.deepEqual({ ...after[t]![i], ...r }, after[t]![i], tables[t])))
  await s.restart({ INVOICE_NINJA_URL: n.url, INVOICE_NINJA_TOKEN: TOKEN })
  const [waiting, ...more] = await s.mails(); assert.equal(more.length, 0); assert.equal(waiting!.text.trim(), old.trim()); assert.deepEqual(waiting!.files, [])
  assert.equal(s.login().plan, "unlimited"); assert.deepEqual(books(n).map((b) => [b[0], b[2]]), [[`${id}-F1-1`, 25], [`${gone}-F1-1`, 25], [`${gone}-F1-1-R1`, -25]]); tidy(n)
})

test("one entry that waits for the owner is named, and does not hide for ever that later nothing works", async () => {
  const { s, n } = await shop(); n.down = true
  const id = await s.buy(s.login(1), "lifetime"); n.refuse = `${id}-F1-1`; n.down = false
  for (let i = 0; i < 16; i++) await s.pass(6 * HOUR)
  const [first, ...more] = await s.mails(OWNER); assert.equal(more.length, 0); assert.match(first!.text, new RegExp(`The last one was ${id}-F1-1: Invoice Ninja answered 422 \\(number\\)`));
  n.down = true; await s.buy(s.login(2), "lifetime")
  for (let i = 0; i < 80; i++) await s.pass(6 * HOUR)
  assert.equal((await s.mails(OWNER)).length, 0)
  for (let i = 0; i < 80; i++) await s.pass(6 * HOUR)
  const again = await s.mails(OWNER); assert.equal(again.length, 1); assert.match(again[0]!.text, /answered 503[\s\S]*INVOICE_NINJA_URL/)
  n.down = false; n.refuse = ""; await settled(s); assert.equal(n.payments.length, 2); tidy(n)
})

test("one entry that Invoice Ninja can never answer keeps no other from its turn, not even a refund", async () => {
  const { s, n } = await shop(false), ids: string[] = []; for (const i of [1, 2, 3, 4]) ids.push(await s.buy(s.login(i), "lifetime"))
  s.billing.withdraw(s.login(4), ids[3]!); await s.work(); n.breaks = `${ids[0]}-F1-1`
  await s.restart({ INVOICE_NINJA_URL: n.url, INVOICE_NINJA_TOKEN: TOKEN }); await settled(s)
  assert.deepEqual(n.payments.map((p) => p.number).sort(), [...ids.slice(1).map((id) => `${id}-F1-1`), `${ids[3]}-F1-1-R1`].sort())
  n.asked.length = 0; for (let i = 0; i < 24 * 4; i++) await s.pass(HOUR); assert.ok(n.asked.length < 80, `${n.asked.length}`)
  assert.match((await s.mails(OWNER))[0]!.text, new RegExp(`The last one was ${ids[0]}-F1-1: Invoice Ninja answered 500`))
  n.breaks = ""; await settled(s); assert.equal(n.payments.length, 5); tidy(n)
})

test("a refund without an answer that SumUp shows only minutes later is not sent again, also not after a clear no", async () => {
  const { s } = await shop(), me = s.login(), id = await s.buy(me, "year"); s.skip(s.contract(id).paid_until + HOUR - Date.now()); await s.work(); await s.pass(250 * DAY)
  const { back } = s.sumup.charges[1]!; s.sumup.lose = /\/refunds$/; const n = s.billing.endNow(me); await s.work()
  assert.deepEqual(back.splice(0), [n]) // it arrived, but the list does not show it yet
  for (let i = 0; i < 9; i++) { await s.pass(MINUTE); assert.deepEqual(back, [], `minute ${i + 1}`) }
  // Asked for again, and refused. The first one may still be on its way.
  s.sumup.refuseRefunds = true; await s.pass(2 * MINUTE); assert.equal(s.rows("SELECT state FROM refunds")[0].state, "sent"); s.sumup.refuseRefunds = false
  for (let i = 0; i < 8; i++) { await s.pass(MINUTE); assert.deepEqual(back, [], `minute ${i + 1} after the no`) }
  back.push(n); await s.pass(HOUR); assert.deepEqual(back, [n]); assert.equal(s.rows("SELECT state FROM refunds")[0].state, "done")
})

test("Invoice Ninja that takes the request and never answers holds up no plan, mail or refund", async () => {
  const { s, n } = await shop(), me = s.login(); let go = () => {}
  n.during = () => new Promise<void>((ok) => { go = ok })
  const o = await s.order(me, "lifetime"); s.sumup.pay(o.form!.checkout); assert.equal((await s.check(me, o.id)).state, "active"); await until("it is asked", () => !n.during)
  await until("the mail", () => s.smtp.mails.some((m) => m.to === MAIL && m.files.length === 2))
  s.billing.withdraw(me, o.id); await until("the refund", () => s.sumup.charges[0]!.back.length === 1)
  go(); await s.pass(HOUR); assert.equal(n.payments.length, 2)
})

test("a wrong token is one matter for all: asked once, and the owner is sent to the settings", async () => {
  const { s, n } = await shop(); n.token = "other"; for (const i of [1, 2, 3]) await s.buy(s.login(i), "lifetime")
  n.asked.length = 0; await s.pass(7 * HOUR); assert.equal(n.asked.length, 1)
  for (let i = 0; i < 16; i++) await s.pass(6 * HOUR)
  const [m, ...more] = await s.mails(OWNER); assert.equal(more.length, 0); assert.match(m!.text, /answered 403[\s\S]*INVOICE_NINJA_TOKEN/)
})

test("a payment that is only half entered there, and a deleted customer, are left to the owner", async () => {
  const { s, n } = await shop(); n.lose = /^POST .*payments/
  await s.buy(s.login(1), "lifetime"); n.payments[0]!.applied = 0
  await s.pass(HOUR); assert.equal(s.rows("SELECT copied_at FROM payments")[0].copied_at, null); assert.match(said.join(), /is not complete in Invoice Ninja/); assert.equal(n.payments.length, 1)
  n.payments[0]!.applied = 25; n.clients[0]!.is_deleted = true; await s.buy(s.login(2), "lifetime"); await s.pass(HOUR); assert.match(said.join(), /customer GRIDLINGS was deleted/); assert.equal(n.clients.length, 1); assert.equal(n.invoices.length, 1)
})

test("a refund has the day on which it was done, and follows its payment", async () => {
  const { s, n } = await shop(), me = s.login(); s.skip(Date.UTC(2028, 4, 10, 10) - Date.now()); const id = await s.buy(me, "lifetime")
  s.sumup.refuseRefunds = true; s.billing.withdraw(me, id); await s.work(); s.skip(3 * DAY); s.sumup.refuseRefunds = false; await s.work()
  assert.deepEqual(n.payments.map((p) => [p.number, p.date]), [[`${id}-F1-1`, "2028-05-10"], [`${id}-F1-1-R1`, "2028-05-13"]])
  // The payment is refused there: its refund waits with it.
  const two = await (n.refuse = "", s.order(me, "lifetime")); n.refuse = `${two.id}-F1-1`; s.sumup.pay(two.form!.checkout); await s.check(me, two.id); await s.work(); s.billing.withdraw(me, two.id); await s.work(); assert.equal(n.payments.length, 2)
})

test("the older of two servers stops copying as soon as there is a newer one", async () => {
  const { s, n } = await shop(); n.down = true; for (const i of [1, 2, 3]) await s.buy(s.login(i), "lifetime"); n.down = false; s.skip(7 * HOUR)
  let next: ReturnType<typeof s.serve> | undefined; n.during = () => { next = s.serve() }; await s.work(); assert.equal(n.payments.length, 1)
  await next!.billing.work(); assert.equal(n.payments.length, 3); await next!.rooms.close(); next!.billing.close(); next!.accounts.close(); await s.restart()
})

test("the database that is live now is upgraded, and a copy of it stays", async () => {
  const dir = await tempDir(), v2 = openDatabase(dir, STEPS.slice(0, 2)); v2.close(); openDatabase(dir).close()
  const copy = new DatabaseSync(join(dir, SAFE_COPY), { readOnly: true }); assert.equal(copy.prepare("PRAGMA user_version").get()!.user_version, 2); copy.close(); await rm(dir, { recursive: true })
})

test("a price with cents that a computer cannot hold exactly", async () => {
  const { s, n } = await shop(true, { PRICE_LIFETIME: "19.99" }); s.price.lifetime = 1999; await s.buy(s.login(), "lifetime"); assert.equal(n.payments.length, 1); tidy(n)
})

test("after a long outage, an entry that never works does not keep back what waited", async () => {
  const { s, n } = await shop(); n.down = true; const id = await s.buy(s.login(1), "lifetime"); for (let i = 0; i < 40; i++) await s.pass(6 * HOUR)
  n.asked.length = 0; for (let i = 0; i < 48; i++) await s.pass(HOUR); assert.ok(n.asked.length <= 10, `${n.asked.length}`)
  const bad = await s.buy(s.login(2), "lifetime"); n.breaks = `${bad}-F1-1`; n.down = false
  for (let i = 0; i < 20; i++) await s.pass(HOUR)
  assert.deepEqual(n.payments.map((p) => p.number), [`${id}-F1-1`])
})
