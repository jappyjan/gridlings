// Mails, receipts and contracts in the language in which somebody ordered, whatever happens later. Time is moved; SumUp and the mail server are stand-ins.
import { clock, DAY, HOUR, MAIL, openShop, OWNER, type Shop } from "./shop.ts"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFile, rm } from "node:fs/promises"
import { DatabaseSync } from "node:sqlite"
import { join } from "node:path"
import { after, afterEach, beforeEach, test } from "node:test"
import * as letters from "../server/letters.ts"
import { FILE, openDatabase, STEPS } from "../server/database.ts"
import { LETTERS, SHOP, TERMS_TEXTS } from "../shared/lang/shop.ts"
import { PLANS } from "../shared/plans.ts"
import { LANGS, sayIn, type Lang } from "../shared/say.ts"
import { tempDir } from "./harness.ts"
import type { Mail } from "./smtp.ts"

const log = console.error, open: Shop[] = []
beforeEach(() => { clock.start(); console.error = () => {} })
afterEach(async () => { for (const s of open.splice(0)) { await s.close(); await rm(s.dir, { recursive: true, force: true }) } clock.stop(); console.error = log })
after(() => clock.stop())
const shop = async () => { const s = await openShop(); open.push(s); return s }

/** Pieces of the mails and terms of a language that no other language has */
const pieces = (lang: Lang) => {
  const flat = (v: unknown): string[] => (typeof v === "string" ? [v] : Object.values(v as object).flatMap(flat))
  const all = (l: Lang) => [...flat(LETTERS[l]), ...flat(TERMS_TEXTS[l])].flatMap((t) => t.split(/\{\w+\}|\n/)).map((p) => p.trim()).filter((p) => p.length > 14 && / /.test(p))
  const others = LANGS.filter((l) => l !== lang).flatMap(all).join("\n")
  return all(lang).filter((p) => !others.includes(p))
}
const PIECES = Object.fromEntries(LANGS.map((l) => [l, pieces(l)])) as Record<Lang, string[]>
function reads(lang: Lang, what: string, m: { subject?: string; text: string }) {
  const all = `${m.subject ?? ""}\n${m.text}`
  for (const l of LANGS) if (l !== lang) assert.deepEqual(PIECES[l].filter((p) => all.includes(p)), [], `${what} (${lang}) has nothing in ${l}`)
  assert.ok(PIECES[lang].some((p) => all.includes(p)), `${what} is in ${lang}: ${all.slice(0, 300)}`)
  assert.doesNotMatch(all, /\{\w+\}|undefined|\[object|NaN/, what)
}
const has = (mails: Mail[], lang: Lang, key: keyof typeof LETTERS.en) => {
  const [first = "", ...rest] = LETTERS[lang][key].split(/\{\w+\}/).map((p) => p.trim()).filter(Boolean)
  const m = mails.find((m) => [first, ...rest].every((p) => `${m.subject}\n${m.text}`.includes(p)))
  assert.ok(m, `${lang} ${key} among: ${mails.map((m) => m.subject).join(" | ")}`)
  return m
}

test("everything about a contract is written in the language it was ordered in", async () => {
  for (const lang of LANGS) {
    // Always the same year: in one with a leap day, a year after today is not 365 days away.
    clock.ahead = Date.UTC(2027, 0, 15, 12) - (Date.now() - clock.ahead)
    const s = await shop(), me = s.login(), all: Mail[] = [], next = async () => { const m = await s.mails(); all.push(...m); return m }
    // A year: confirmed, reminded, renewed, declined, paid with another card, ended at once
    const id = await s.buy(me, "year", { lang }); assert.equal(s.contract(id).lang, lang)
    let m = await next(); assert.equal(m.length, 1); has(m, lang, "order.thanks"); assert.ok(m[0]!.text.includes(TERMS_TEXTS[lang].withdrawal[0]!.title), "the terms are part of it")
    const attached = LETTERS[lang]["papers.attached"].split("{")[0]!
    assert.equal(s.contract(id).confirmation.trim(), m[0]!.text.split("\n\n").filter((p) => !p.startsWith(attached)).join("\n\n").trim()); assert.ok(m[0]!.text.includes(attached)); assert.equal(m[0]!.files.length, 2)
    if (lang !== "en") assert.match(m[0]!.text, /10,00\s€/)
    await s.pass(358.5 * DAY); has(await next(), lang, "remind.fine")
    await s.pass(7 * DAY); has(await next(), lang, "renewed.next")
    s.billing.email(me, "other@example.org"); has(await next(), lang, "address.what"); s.billing.email(me, MAIL); await s.mails("other@example.org")
    s.billing.endNow(me); has(await next(), lang, "refund")
    // A month: declined, a new card, declined until the end
    const month = await s.buy(me, "month", { lang }); await next()
    s.sumup.decline = true; s.skip(s.contract(month).paid_until - Date.now() + HOUR); has(await next(), lang, "declined.next")
    s.sumup.decline = false; const card = await s.billing.changeCard(me); s.sumup.pay(card.form!.checkout, { save: true }); s.billing.lookAgain(); await s.billing.checkCard(me); has(await next(), lang, "card.due")
    s.sumup.decline = true; s.skip(s.contract(month).paid_until - Date.now() + HOUR); for (let i = 0; i < 16; i++) await s.pass(DAY)
    has(await next(), lang, "over.unpaid"); s.sumup.decline = false
    // Cancelled for a later day, and with the public form in another language: the contract decides.
    const last = await s.buy(me, "month", { lang }); await next()
    s.billing.notice({ what: "cancellation", contract: last, email: MAIL, cause: "Too many dragons", lang: "fr" }, () => true); m = await next(); has(m, lang, "own.cause"); assert.ok(m.some((x) => x.text.includes("Too many dragons")))
    // Lifetime for the days that are left, and back
    const life = await s.buy(me, "lifetime", { lang, amount: s.billing.info(me).lifetime!.amount }); has(await next(), lang, "order.once")
    s.billing.withdraw(me, life); has(await next(), lang, "withdrawn.restored")
    s.accounts.deleteAccount(me, 0, (q) => s.billing.contracts.leave(q, me.id)); has(await next(), lang, "deleted.what")
    assert.ok(all.length >= 12, String(all.length))
    for (const x of all) reads(lang, x.subject, x)
    // The owner reads English
    const owner = await s.mails(OWNER); assert.ok(owner.length); for (const x of owner) assert.match(x.text, /Somebody sent a cancellation/)
  }
})

test("what is downloaded later is in the language of the contract, and old contracts stay English", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "lifetime", { lang: "es" }); assert.equal(s.contract(id).lang, "es")
  const db = new DatabaseSync(join(s.dir, FILE), { timeout: 5000 }); await s.mails()
  db.exec("UPDATE contracts SET lang = NULL"); s.billing.withdraw(me, id); reads("en", "a contract from before", (await s.mails())[0]!); db.close()
  // Without a language, or with a wrong one, it is English too.
  for (const lang of [undefined, "xx", 5, "__proto__"]) { const o = await s.order(me, "lifetime", { lang }); assert.equal(s.contract(o.id).lang, "en") }
})

test("strangers read the language of the page on which the form was sent", async () => {
  const s = await shop()
  for (const lang of LANGS) for (const what of ["cancellation", "withdrawal"] as const) {
    s.billing.notice({ what, contract: "GL-AAAAA-BBBBB", email: "eve@example.net", name: "Eve", lang }, () => true)
    const [m] = await s.mails("eve@example.net"); reads(lang, what, m!); has([m!], lang, `stranger.${what}`); assert.doesNotMatch(m!.text, /Eve|GL-AAAAA/, "nothing that was typed goes to an address that may belong to somebody else")
  }
})

test("a shop from before the languages keeps its contracts, and the program before can take the database back", async () => {
  const dir = await tempDir(), old = openDatabase(dir, STEPS.slice(0, 4))
  old.exec("INSERT INTO accounts (id, github_id, created_at) VALUES ('u-a', 1, 5)")
  const cols = old.prepare("PRAGMA table_info(contracts)").all().map((c) => c.name as string); assert.ok(!cols.includes("lang"))
  old.exec("INSERT INTO contracts (id, account, provider, country, email, plan, price, credit, unused, created_at, state) VALUES ('GL-A', 'u-a', 'sumup', 'DE', 'a@example.org', 'commercial', 2500, 0, 0, 5, 'active')"); old.close()
  const db = openDatabase(dir); assert.deepEqual({ ...db.prepare("SELECT id, price, state, lang FROM contracts").get() }, { id: "GL-A", price: 2500, state: "active", lang: null })
  db.exec("INSERT INTO mails (recipient, subject, body, created_at, next_at) VALUES ('a@example.org', 'S', 'A\n\n{{files:de}}\n\nB', 5, 5)"); db.close()
  // As the README says for going back
  assert.throws(() => openDatabase(dir, STEPS.slice(0, 4)), /newer program/)
  execFileSync("sh", ["-c", /^ {4}(node -e .*user_version.*)$/m.exec(await readFile("README.md", "utf8"))![1]!], { env: { ...process.env, DATA_DIR: dir } })
  const back = openDatabase(dir, STEPS.slice(0, 4)); assert.deepEqual(back.prepare("SELECT body FROM mails").all().map((m) => m.body), ["A\n\n{{files}}\n\nB"]); assert.equal(back.prepare("SELECT count(*) n FROM contracts").get()!.n, 1); back.exec("UPDATE contracts SET lang = 'fr'"); back.close()
  // And forward again: the column is there already, with the languages in it
  const again = openDatabase(dir); assert.equal(again.prepare("SELECT lang FROM contracts").get()!.lang, "fr"); assert.equal(again.prepare("PRAGMA user_version").get()!.user_version, STEPS.length); again.close(); await rm(dir, { recursive: true })
})

test("the names of buttons and plans in the mails are those of the pages", () => {
  // A mail says where to look: a word that is not there would send people in circles.
  for (const lang of LANGS) assert.ok(LETTERS[lang]["cancelled.sooner"].includes(SHOP[lang]["end.now"].replace(/[.,(].*$/, "").trim().split(" ")[0]!), `${lang}: ${SHOP[lang]["end.now"]}`)
})

const from = { url: "https://g.example", operator: { name: "Test Operator", address: "Street 1", contact: "shop@example.org" } }
const at = Date.UTC(2026, 11, 25, 12), later = at + 40 * DAY, paid = { receipt: "R-1", at, amount: 1666, tx: "tx", from: at, until: later }
const about = (lang: Lang, plan: (typeof PLANS)[number], credit = 0) => ({ id: "GL-ABCDE-FGHJK", provider: "sumup" as const, plan, price: 2500, credit, lang })

test("the mail that confirms an order has everything it must have, for every plan in every language", () => {
  for (const lang of LANGS) for (const plan of PLANS) {
    const l = LETTERS[lang], renews = plan !== "lifetime", yearly = plan === "year" || plan === "commercial"
    const { body } = letters.confirmed(from, about(lang, plan, 834), paid, MAIL, plan === "commercial"), [order, legal, ...more] = body.split("\n\n----------\n\n"), what = `${lang} ${plan}`
    assert.equal(more.length, 0); const start = (k: keyof typeof l) => l[k].split("{")[0]!.trim(), said = (k: keyof typeof l, yes: boolean) => assert.equal(order!.includes(start(k)), yes, `${what}: ${k}`)
    for (const t of [about(lang, plan).id, MAIL, sayIn(lang, [`plan.${plan}`]), sayIn(lang, ["plan.noVat"]), "https://g.example/withdraw", "https://g.example/account"]) assert.ok(order!.includes(t), `${what}: ${t}`)
    assert.equal(order!.includes("https://g.example/cancel"), renews, `${what}: how to cancel`)
    said("order.once", !renews); said("order.renews", renews); said("order.year", yearly); said("order.commercial", plan === "commercial"); said("order.waits", plan === "commercial"); said("order.withdraw", true)
    assert.match(order!, lang === "en" ? /€8\.34[\s\S]*€16\.66/ : /8,34\s€[\s\S]*16,66\s€/, `${what}: what was taken off`)
    for (const s of [...TERMS_TEXTS[lang].sections, ...TERMS_TEXTS[lang].withdrawal]) assert.ok(legal!.includes(`${s.title}\n\n`), `${what}: ${s.title}`)
    reads(lang, what, { text: letters.withFiles(body, "", [], []) })
  }
})

test("also the mails that hardly anybody gets are complete, in every language", () => {
  for (const lang of LANGS) for (const plan of PLANS) {
    const d = about(lang, plan), sent = (key: keyof typeof LETTERS.en, l: letters.Letter) => { const m = { to: MAIL, subject: l.subject, text: letters.withFiles(l.body, "", [], []), raw: "", files: [] }; reads(lang, `${key} ${plan}`, m); has([m], lang, key) }
    sent("later.received", letters.cancelledFor(from, d, at, later, at + DAY)); sent("later.why", letters.cancelledFor(from, d, at, later, at + DAY)); sent("renewed.ends", letters.renewed(from, d, paid, true)); sent("remind.stop", letters.reminder(from, d, later)); sent("declined.last", letters.declined(from, d, later))
    sent("chargeback.what", letters.chargedBack(from, d, at, undefined)); sent("twice.what", letters.paidTwice(from, d, 2500)); sent("deleted.refund", letters.accountDeleted(from, d, at, 500)); sent("card.due", letters.cardChanged(from, d, true)); sent("address.what", letters.newAddress(from, d))
    for (const stays of ["granted", "lifetime"] as const) { sent(`after.${stays}`, letters.over(from, d, at, "cancelled", 0, stays)); sent("withdrawn.refund", letters.withdrawn(from, d, at, 2500, null, stays)); sent("cancelled.card", letters.cancelled(from, d, at, later, true, stays)) }
    sent("over.ended", letters.over(from, d, at, "cancelled", 0, undefined)); sent("over.asked", letters.over(from, d, at, "now", 100, undefined)); sent("after.fresh", letters.over(from, d, at, "unpaid", 0, undefined)); sent("after.limits", letters.withdrawn(from, d, at, 2500, null, undefined)); sent("withdrawn.restored", letters.withdrawn(from, d, at, 2500, later, undefined))
    const own = letters.typed(d, { name: "Kim", cause: "X" })
    for (const [k, what, text] of [["form.ended", "cancellation", letters.say(d, "form.ended")], ["form.lifetime", "cancellation", letters.say(d, "form.lifetime")], ["form.late", "withdrawal", letters.say(d, "form.late", { days: { say: ["days", { n: 14 }] } })], ["form.before", "cancellation", letters.say(d, "form.before", { time: letters.time(later, lang) })]] as const) { const m = letters.receivedFor(from, d, what, at, text, own); sent(k, m); sent(`form.${what}`, m); sent("own.name", m); sent("own.cause", m) }
  }
})
