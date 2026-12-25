// Paid plans when something breaks at the worst moment: answers that get lost, crashes, two servers, refunds, mail, and the public forms.
import { clock, DAY, HOUR, MAIL, openShop, OWNER, type Shop } from "./shop.ts"
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { cp, rm } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after, afterEach, beforeEach, test } from "node:test"
import { promisify } from "node:util"
import { blank } from "../shared/doc.ts"
import { FILE, openDatabase, SAFE_COPY, STEPS } from "../server/database.ts"
import { Refusal } from "../server/limits.ts"
import { cleanEmail } from "../shared/plans.ts"
import { tempDir } from "./harness.ts"
import { KEY } from "./sumup.ts"

const log = console.error, open: Shop[] = []
let said: string[] = []
beforeEach(() => { clock.start(); said = []; console.error = (...m) => void said.push(m.map(String).join(" ")) })
afterEach(async () => { for (const s of open.splice(0)) { await s.close(); await rm(s.dir, { recursive: true, force: true }) } clock.stop(); console.error = log })
after(() => clock.stop())
const shop = async (more: Record<string, string> = {}) => { const s = await openShop(more); open.push(s); return s }
const refused = (n: number, text?: RegExp) => (e: unknown) => e instanceof Refusal && e.status === n && (!text || text.test(e.message))
const subjects = (m: { subject: string }[]) => m.map((x) => x.subject.replace("Gridlings: ", ""))
const at = (time: number) => { clock.ahead += time - Date.now() }
const plan = (dir: string, ...args: string[]) => promisify(execFile)(process.execPath, ["--import", "./test/clock.ts", "server/plan.ts", ...args], { env: { ...process.env, DATA_DIR: dir, CLOCK_AHEAD: String(clock.ahead) } }).then((r) => r.stdout, (e) => String(e.stderr))

test("whichever answer is lost, a purchase and a renewal are charged once", async () => {
  // Every request there is, one after the other. With the renewal, the server may also have crashed right after it.
  for (const lose of [/^POST .*customers$/, /^POST .*checkouts$/, /^GET .*checkouts/, /^PUT/, /^DELETE/]) for (const crash of [false, true]) {
    const s = await shop(), me = s.login(), what = `${lose} ${crash}`
    s.sumup.lose = lose
    let o = await s.order(me, "month").catch(() => null)
    for (let i = 0; !o && i < 5; i++) { s.skip(6 * 60_000); o = await s.order(me, "month").catch(() => null) }
    s.sumup.pay(o!.form!.checkout, { save: true })
    for (let i = 0; i < 5 && (await s.check(me, o!.id)).state !== "active"; i++);
    assert.equal(s.login().plan, "unlimited", what); await s.work(); assert.deepEqual(s.kept, { F1: 100 }, what)
    at(s.contract(o!.id).paid_until + HOUR); s.sumup.lose = lose
    if (crash) { await s.billing.work(); await s.restart() }
    for (let i = 0; i < 12; i++) await s.pass(20 * 60_000)
    assert.deepEqual(s.kept, { F1: 100, R2: 100 }, what); assert.equal(s.contract(o!.id).period, 2, what)
  }
})

test("a crash between any two steps of a renewal never charges twice", async () => {
  // What the database holds at each point, with and without the provider having acted on it
  for (const point of ["written", "known", "sent", "charged"]) {
    const s = await shop(), me = s.login(), id = await s.buy(me, "month"), c = () => s.contract(id)
    at(c().paid_until + HOUR)
    s.accounts.books((q) => s.billing.contracts.try(q, c(), "renewal", 2, 100, 15 * 60_000))
    if (point !== "written") {
      const reference = `${id}-R2-1`, r = await fetch(`${s.sumup.url}/v0.1/checkouts`, { method: "POST", headers: { authorization: "Bearer sup_sk_test_secret" }, body: JSON.stringify({ checkout_reference: reference, amount: 1, currency: "EUR", merchant_code: "MTEST1", customer_id: c().customer }) }), { id: checkout } = await r.json() as { id: string }
      if (point !== "known") s.rows("UPDATE payments SET checkout = ?, state = 'open', sent_at = ? WHERE reference = ? RETURNING id", checkout, Date.now(), reference)
      if (point === "charged") s.sumup.pay(checkout)
    }
    await s.restart()
    for (let i = 0; i < 10; i++) await s.pass(20 * 60_000)
    assert.deepEqual(s.kept, { F1: 100, R2: 100 }, point); assert.equal(c().period, 2, point)
  }
})

test("whoever looks again at once while the provider is away still hears that the payment is not known", async () => {
  const s = await shop(), me = s.login(), o = await s.order(me, "lifetime"); s.sumup.pay(o.form!.checkout); s.sumup.down = true
  assert.equal((await s.billing.check(me, o.id)).unsure, true); assert.equal((await s.billing.check(me, o.id)).unsure, true, "also within the second in which nobody asks again")
  s.sumup.down = false; assert.equal((await s.check(me, o.id)).state, "active"); assert.ok(!(await s.billing.check(me, o.id)).unsure)
})

test("two servers at the same time: only the newest charges, and only once", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"), next = s.serve()
  at(s.contract(id).paid_until + HOUR)
  await s.billing.work(); assert.deepEqual(s.kept, { F1: 100 }, "the older one leaves it alone")
  await Promise.all([s.billing.work(), next.billing.work(), next.billing.work(), s.billing.work()])
  assert.deepEqual(s.kept, { F1: 100, R2: 100 })
  await next.rooms.close(); next.billing.close(); next.accounts.close()
})

test("a restored backup does not charge again what was charged since", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"), copy = await tempDir()
  await s.rooms.close(); s.accounts.close(); await cp(s.dir, copy, { recursive: true }); await s.restart()
  s.sumup.decline = true; at(s.contract(id).paid_until + HOUR); await s.work()
  s.sumup.decline = false; await s.pass(3 * DAY); await s.pass(HOUR); assert.deepEqual(s.kept, { F1: 100, R2: 100 })
  s.accounts.close(); await rm(s.dir, { recursive: true }); await cp(copy, s.dir, { recursive: true }); await rm(copy, { recursive: true }); await s.restart()
  assert.equal(s.contract(id).period, 1)
  for (let i = 0; i < 6; i++) await s.pass(DAY)
  assert.deepEqual(s.kept, { F1: 100, R2: 100 }); assert.equal(s.contract(id).period, 2)
})

test("an answer that is no clear decline never ends a plan, and the owner hears of it", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month")
  s.sumup.cards.get(s.contract(id).card)!.active = false // 400, not a declined payment
  at(s.contract(id).paid_until + HOUR)
  for (let i = 0; i < 60; i++) await s.pass(12 * HOUR)
  assert.equal(s.contract(id).state, "active"); assert.equal(s.sumup.charges.length, 1); assert.deepEqual(subjects(await s.mails(OWNER)), [`cannot charge ${id}`])
})

test("if nothing can be charged for days, the owner hears of it once for each outage", async () => {
  const s = await shop(), [anna, ben] = [s.login(1), s.login(2)], ids = [await s.buy(anna, "month"), await s.buy(ben, "month")]; await s.mails()
  for (const [away, back] of [[() => { s.sumup.down = true }, () => { s.sumup.down = false }], [() => s.restart({ SUMUP_API_KEY: "" }), () => s.restart({ SUMUP_API_KEY: KEY })]] as const) {
    await away(); at(s.contract(ids[1]!).paid_until + HOUR)
    for (let i = 0; i < 4; i++) await s.pass(12 * HOUR)
    assert.deepEqual(await s.mails(OWNER), [], "a short one is nobody's business")
    for (let i = 0; i < 12; i++) await s.pass(12 * HOUR)
    const told = await s.mails(OWNER); assert.deepEqual(subjects(told), ["subscriptions cannot be renewed"]); for (const id of ids) assert.match(told[0]!.text, new RegExp(id))
    assert.deepEqual(await s.mails(), [], "and the buyers have done nothing wrong"); assert.equal(s.login(1).plan, "unlimited")
    await back(); await s.pass(DAY); assert.equal(s.contract(ids[0]!).unclear, 0); await s.mails()
  }
  assert.deepEqual(s.kept, { F1: 200, R2: 200, R3: 200 })
})

test("refunds: a lost answer is checked before it is tried again, and the owner hears of one that does not work", async () => {
  for (const lose of [/\/refunds$/, /^GET .*transactions/]) {
    const s = await shop(), me = s.login(), id = await s.buy(me, "lifetime")
    s.sumup.lose = lose; s.billing.withdraw(me, id)
    for (let i = 0; i < 6; i++) await s.pass(20 * 60_000)
    assert.deepEqual(s.sumup.charges[0]!.back, [2500]); assert.equal(s.rows("SELECT state FROM refunds")[0].state, "done")
  }
  // The server stopped after it was sent, and only part of it is due
  const s = await shop(), me = s.login(), id = await s.buy(me, "year")
  at(s.contract(id).paid_until + HOUR); await s.work(); await s.pass(100 * DAY)
  s.sumup.refuseRefunds = true; const back = s.billing.endNow(me); await s.work(); await s.restart()
  assert.equal(s.login().plan, "free", "the person need not wait for it")
  for (let i = 0; i < 8; i++) await s.pass(HOUR)
  assert.match(subjects(await s.mails(OWNER)).join(), new RegExp(`a refund for ${id} does not work`))
  s.sumup.refuseRefunds = false; await s.pass(DAY); await s.pass(DAY)
  assert.deepEqual(s.sumup.charges.map((c) => c.back), [[], [back]])
})

test("what the owner gave back by hand is not given back again", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "year")
  s.sumup.charges[0]!.back.push(1000); s.billing.withdraw(me, id); for (let i = 0; i < 4; i++) await s.pass(HOUR)
  assert.deepEqual(s.sumup.charges[0]!.back, [1000]); assert.equal(s.rows("SELECT state FROM refunds")[0].state, "done")
})

test("cards are removed in the end, also if the provider is away", async () => {
  const s = await shop(), me = s.login(); await s.buy(me, "month")
  s.sumup.down = true; s.billing.cancel(me); for (let i = 0; i < 5; i++) await s.pass(HOUR)
  assert.ok([...s.sumup.cards.values()][0]!.active)
  s.sumup.down = false; await s.pass(DAY); assert.equal([...s.sumup.cards.values()][0]!.active, false); assert.equal(s.rows("SELECT * FROM old_cards").length, 0)
})

test("without a mail server a purchase still counts, and the mail comes later, once", async () => {
  const s = await shop(), me = s.login(); s.smtp.down = true
  await s.buy(me, "lifetime"); assert.equal(s.login().plan, "unlimited"); assert.equal(s.smtp.mails.length, 0)
  await s.pass(5 * 60_000); await s.restart(); s.smtp.down = false
  await s.pass(6 * HOUR); await s.pass(6 * HOUR); assert.equal((await s.mails()).length, 1)
  assert.doesNotMatch(said.join(), /@example\.org/)
})

test("with sales off, who bought before keeps the plan, pays the agreed price and can cancel", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"), other = s.login(2)
  await s.restart({ PAYMENTS: "0", SUBSCRIPTIONS: "0", PRICE_MONTH: "5" })
  assert.equal(s.billing.selling, false); assert.ok(s.billing.here); assert.equal(s.login().plan, "unlimited")
  await assert.rejects(s.order(other, "month"), refused(409))
  at(s.contract(id).paid_until + HOUR); await s.work(); assert.deepEqual(s.kept, { F1: 100, R2: 100 })
  // Without the key nothing can be charged, and nobody loses anything
  await s.restart({ SUMUP_API_KEY: "" }); at(s.contract(id).paid_until + 30 * DAY); await s.work(); assert.equal(s.login().plan, "unlimited"); assert.match(said.join(), /SUMUP_API_KEY or SUMUP_MERCHANT_CODE is not set/)
  s.billing.cancel(me); await s.pass(HOUR); assert.equal(s.login().plan, "free")
  // Never sold anything: there is nothing to see
  const quiet = await shop({ PAYMENTS: "" }); assert.equal(quiet.billing.here, false)
})

test("public forms: they act only if number and address match, and never tell which", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"); await s.mails()
  const say = (what: "cancellation" | "withdrawal", contract: unknown, email: string, more = {}) => { const r = s.billing.notice({ what, contract, email, ...more }, () => true); assert.deepEqual(Object.keys(r), ["at", "contract"]); return s.work() }
  // Wrong address, wrong number: nothing happens, nothing typed is repeated, the owner sees it
  await say("cancellation", id, "eve@example.net", { cause: "BUY MY PILLS" }); await say("withdrawal", "GL-AAAAA-BBBBB", MAIL, { name: "BUY MY PILLS" })
  assert.equal(s.contract(id).cancelled_at, null)
  const eves = await s.mails("eve@example.net"), annas = await s.mails()
  assert.equal(eves.length, 1); assert.equal(annas.length, 1)
  for (const m of [...eves, ...annas]) { assert.doesNotMatch(m.raw + m.text, /PILLS|GL-/); assert.match(m.text, /We received a (cancellation|withdrawal) with this email address on .* CES?T/) }
  assert.equal((await s.mails(OWNER)).filter((m) => /PILLS/.test(m.text)).length, 2)
  // Right, however it is typed
  await say("cancellation", ` ${id.toLowerCase().replaceAll("-", " ")} `, "Anna@Example.org", { cause: "It was down for a week" })
  assert.equal(s.contract(id).ends_at, s.contract(id).paid_until); assert.match((await s.mails())[0]!.text, /For good cause: It was down for a week[\s\S]*ends on/); assert.match((await s.mails(OWNER))[0]!.text, /down for a week/)
  await say("withdrawal", id, MAIL, { name: "Anna Example" }); assert.equal(s.contract(id).why, "withdrawn"); assert.deepEqual(s.kept, { F1: 0 }); assert.match((await s.mails())[0]!.text, /Name: Anna Example/)
  // Too late, or over already: received, and left to the owner
  await say("withdrawal", id, MAIL, { name: "Anna" }); assert.equal((await s.mails(OWNER)).length, 1); assert.match((await s.mails())[0]!.text, /We received your withdrawal/)
  const life = await s.buy(me, "lifetime"); await s.pass(16 * DAY); await s.mails(); await say("withdrawal", life, MAIL, { name: "Anna" })
  assert.equal(s.login().plan, "unlimited"); assert.match((await s.mails(OWNER))[0]!.text, /14 days for contract .* are over/)
})

test("cancelled for a later day, it renews until then and not longer", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "month"), first = s.contract(id).paid_until
  s.billing.notice({ what: "cancellation", contract: id, email: MAIL, wanted: first + 10 * DAY }, () => true)
  assert.ok(s.billing.info(me).contract!.wanted)
  at(first + HOUR); await s.work(); assert.deepEqual(s.kept, { F1: 100, R2: 100 }); assert.equal(s.contract(id).ends_at, s.contract(id).paid_until); assert.equal([...s.sumup.cards.values()].some((c) => c.active), false)
  at(s.contract(id).paid_until + HOUR); await s.work(); await s.pass(40 * DAY); assert.equal(s.contract(id).state, "ended"); assert.deepEqual(s.kept, { F1: 100, R2: 100 })
})

test("the owner's script shows the contract, removes only what was granted, and ends a plan that was charged back", async () => {
  const s = await shop(), me = s.login(), { room } = await s.rooms.createFor(blank(), me), id = await s.buy(me, "month")
  assert.match(await plan(s.dir, me.id), new RegExp(`free[\\s\\S]*${id}[\\s\\S]*month`)); assert.doesNotMatch(await plan(s.dir, me.id), /@example/)
  assert.match(await plan(s.dir, me.id, "unlimited"), /unlimited/); assert.match(await plan(s.dir, me.id, "free"), /is still paid for/); assert.equal(s.login().plan, "unlimited")
  // A subscription ends while the owner grants the same: minis start over only once that is taken away, too
  await plan(s.dir, me.id, "unlimited"); s.billing.cancel(me); at(s.contract(id).paid_until + HOUR); await s.work(); assert.equal(s.login().plan, "unlimited")
  await s.pass(200 * DAY); await plan(s.dir, me.id, "free"); const life = s.accounts.life(room.id, room, true)!; assert.equal(life.state, "kept"); assert.ok(life.until! > Date.now() + 89 * DAY)
  // Charged back: no fresh time
  await s.pass(100 * DAY); const again = await s.buy(me, "lifetime"); assert.match(await plan(s.dir, me.id, "charged-back"), /ends within a minute/); await s.work()
  assert.equal(s.contract(again).why, "chargeback"); assert.equal(s.accounts.life(room.id, room)!.state, "locked"); assert.equal(s.sumup.charges.at(-1)!.back.length, 0)
})

test("a database from before keeps everything and gets the new tables, with a copy of how it was", async () => {
  const dir = await tempDir(), old = openDatabase(dir, STEPS.slice(0, 1))
  old.exec("INSERT INTO accounts (id, github_id, created_at, plan) VALUES ('u-a', 1, 5, 'unlimited'); INSERT INTO minis (id, owner, kept_at, changed_at) VALUES ('m', 'u-a', 6, 7); INSERT INTO meta VALUES ('adopted', 1)"); old.close()
  const db = openDatabase(dir); assert.deepEqual({ ...db.prepare("SELECT id, github_id, created_at, plan FROM accounts").get() }, { id: "u-a", github_id: 1, created_at: 5, plan: "unlimited" }); assert.equal(db.prepare("SELECT count(*) n FROM minis").get()!.n, 1); assert.equal(db.prepare("SELECT count(*) n FROM contracts").get()!.n, 0); db.close()
  const copy = new DatabaseSync(join(dir, SAFE_COPY), { readOnly: true }); assert.equal(copy.prepare("PRAGMA user_version").get()!.user_version, 1); copy.close(); await rm(dir, { recursive: true })
})

test("payments are part of a backup", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "year"), to = await tempDir()
  await promisify(execFile)(process.execPath, ["server/backup.ts"], { env: { ...process.env, DATA_DIR: s.dir, BACKUP_DIR: to } })
  const db = new DatabaseSync(join(to, "latest", "data", FILE), { readOnly: true }); assert.equal(db.prepare("SELECT c.state FROM contracts c JOIN payments p ON p.contract = c.id WHERE c.id = ? AND p.state = 'paid' AND p.amount = 1000").get(id)!.state, "active"); db.close(); await rm(to, { recursive: true })
})

test("a mail to an address that is none does not keep back the others", async () => {
  const s = await shop(), at = Date.now()
  // More of them than there are rounds in this test
  for (let i = 0; i < 12; i++) s.rows("INSERT INTO mails (recipient, subject, body, created_at, next_at) VALUES (?, 'Bad', 'x', ?, 0) RETURNING id", i % 2 ? `.a${i}@example.net` : `a\u200b${i}@example.net`, at)
  s.rows("INSERT INTO mails (recipient, subject, body, created_at, next_at) VALUES (?, 'Good', 'x', ?, 0) RETURNING id", MAIL, at)
  assert.deepEqual((await s.mails()).map((m) => m.subject), ["Good"])
  // They stay, and are tried again later: the reason could also be a wrong setting of the owner.
  assert.deepEqual(s.rows("SELECT count(*) n, min(tries) t FROM mails").map((r) => ({ ...r })), [{ n: 12, t: 1 }])
})

test("addresses that no mail server takes are refused, and unusual ones are not", () => {
  for (const no of [".a@example.net", "a.@example.net", "a..b@example.net", "a\u200b@example.net", "a\u202e@example.net", "a@exa\u00admple.net", "a@b", "a b@example.net"]) assert.equal(cleanEmail(no), null, JSON.stringify(no))
  for (const yes of ["a.b+c@example.co.uk", "o'neil@example.net", "jürgen@müller.example", "a_b-c@example.net", "x@xn--mller-kva.example"]) assert.equal(cleanEmail(` ${yes} `), yes)
})
