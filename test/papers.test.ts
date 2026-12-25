// Receipts and contracts as PDF, and that a mail goes out whether or not they can be made.
import { clock, DAY, MAIL, openShop, OWNER, type Shop } from "./shop.ts"
import assert from "node:assert/strict"
import { readFile, rm } from "node:fs/promises"
import { afterEach, beforeEach, test } from "node:test"
import * as letters from "../server/letters.ts"
import { Refusal } from "../server/limits.ts"
import { asPdf, type Paper } from "../server/papers.ts"
import { siteTerms } from "../server/settings.ts"
import { LETTERS, SHOP, TERMS_TEXTS } from "../shared/lang/shop.ts"
import { LANGS, type Lang } from "../shared/say.ts"
import { asText, terms } from "../shared/terms.ts"
import { pdfText } from "./pdf.ts"

const log = console.error, open: Shop[] = []
let said: string[] = []
beforeEach(() => { clock.start(); said = []; console.error = (...m) => void said.push(m.map(String).join(" ")) })
afterEach(async () => { for (const s of open.splice(0)) { await s.close(); await rm(s.dir, { recursive: true, force: true }) } clock.stop(); console.error = log })
const shop = async (more: Record<string, string> = {}) => { const s = await openShop(more); open.push(s); return s }
const read = async (p: Paper) => pdfText(await asPdf(p))
const seller = { url: "https://gridlings.example", operator: { name: "Žofia Łukasiewicz", address: "ул. Витоша 12\nΑθήνα\n東京", contact: "shop@example.org" } }
const at = Date.UTC(2026, 11, 25, 12), deal = { id: "GL-ABCDE-FGHJK", provider: "sumup" as const, plan: "lifetime" as const, price: 2500, credit: 0, lang: null }, paid = { receipt: "GL-ABCDE-FGHJK-F1-1", at, amount: 2500, tx: "tx-1", from: null, until: null }

test("a receipt is one page with everything on its own line, in letters from all over Europe", async () => {
  const [page, ...more] = await read(letters.receipt(seller, { ...deal, credit: 834 }, { ...paid, amount: 1666 }, [{ amount: 1000, at: at + 10 * DAY }], 666)); assert.equal(more.length, 0)
  for (const t of ["Receipt", "GL-ABCDE-FGHJK-F1-1", "Žofia Łukasiewicz", "ул. Витоша 12", "Αθήνα", "??", "shop@example.org", "Issued on\n25 December 2026", "Paid on\n25 December 2026", "Paid with\nSumUp", "Transaction\ntx-1", "Price\n€25.00", "Unused time of your subscription\n-€8.34", "Total paid\n€16.66", "Refunded on 4 January 2027\n€10.00", "Being refunded\n€6.66", "No VAT is charged under §\u00a019 UStG (German small business rule)."]) assert.ok(page!.includes(t), t)
  assert.match((await read(letters.receipt(seller, { ...deal, plan: "year" }, { ...paid, from: at, until: at + 365 * DAY })))[0]!, /Period\n25 December 2026 to 25 December 2027/)
})

test("a contract from before there were PDFs has everything that was agreed, and none of the mail around it", async () => {
  const pages = await read(letters.agreement("GL-ABCDE-FGHJK", await readFile("test/confirmation-2026-12.txt", "utf8"))), all = pages.join("\n"), flat = all.replace(/\s+/g, " ")
  for (const t of ["Contract\nGL-ABCDE-FGHJK\nErika Mustermann\nMusterweg 1\n12345 Musterstadt", "Plan\nLifetime, €25 once", "Ordered on\n25 December 2026", "If Gridlings is shut down", "Right of withdrawal", "Form for withdrawal", "Signature (only on paper):"]) assert.ok(all.includes(t), t)
  assert.match(flat, /drawing, sharing, 3D files and saving minis as files are free/); assert.doesNotMatch(flat, /Hello,|Thank you!|Total paid|----|\ufffd/)
  pages.forEach((p, i) => { assert.ok(p.includes(`Page ${i + 1} of ${pages.length}`)); assert.ok(p.split("GL-ABCDE-FGHJK").length > 1) })
  // The form is in one piece, and the lines that only signed the mail are gone.
  assert.ok(pages.at(-1)!.includes("Form for withdrawal")); assert.match(all, /Signature \(only on paper\):\nGL-ABCDE-FGHJK\nPage/)
})

test("both come with the first mail, the terms stay in its text, and later terms and prices change nothing", async () => {
  const s = await shop(), me = s.login(), id = await s.buy(me, "lifetime"), [m] = await s.mails()
  assert.deepEqual(m!.files.map((f) => [f.name, f.type]), [[`gridlings-receipt-${id}-F1-1.pdf`, "application/pdf"], [`gridlings-contract-${id}.pdf`, "application/pdf"]])
  assert.match(m!.text, /Right of withdrawal[\s\S]*Form for withdrawal/); assert.match(pdfText(m!.files[0]!.data)[0]!, /Total paid\n€25\.00/)
  const agreed = pdfText(m!.files[1]!.data).join("\n"); assert.match(agreed, /Lifetime, €25 once/); assert.doesNotMatch(agreed, /\{\{|Attached/)
  await s.restart({ PRICE_LIFETIME: "99", OPERATOR_NAME: "Somebody Else" })
  assert.equal((await read(letters.agreement(id, s.contract(id).confirmation))).join("\n"), agreed)
  assert.doesNotMatch((await read(s.accounts.books((q) => s.billing.contracts.receipt(q, s.billing.contracts.payments(q, id)[0]!))))[0]!, /€99/)
})

test("a PDF that cannot be made holds back no mail, and the mail does not claim to bring it", async () => {
  const s = await shop(), me = s.login()
  for (const [broken, says, files] of [[["contract"], /Attached as PDF: your receipt for €25\.00\.\n\nYou can download your contract on your account page: http:\/\/localhost\/account/, 1], [["receipt", "contract"], /\n\nYou can download your receipt for €25\.00 and your contract on your account page/, 0]] as const) {
    s.papers.make = async (p) => { if ((broken as readonly string[]).includes(p.kind)) throw new Error(`no ${MAIL}`); return asPdf(p) }
    await s.buy(s.login(files + 2), "lifetime"); const [m] = await s.mails(); assert.match(m!.text, says); assert.equal(m!.files.length, files); assert.match(m!.text, /Form for withdrawal/); assert.doesNotMatch(m!.text, /\{\{/); if (!files) assert.doesNotMatch(m!.text, /Attached/)
  }
  assert.match(said.join(), /A PDF could not be made for a mail/); assert.doesNotMatch(said.join(), /example\.org/); assert.equal(me.plan, "free"); assert.equal((await s.mails(OWNER)).length, 0)
})

test("a mail that waited since before the upgrade goes out as it was written", async () => {
  const s = await shop(), me = s.login(); await s.buy(me, "lifetime"); await s.mails()
  s.rows("INSERT INTO mails (recipient, subject, body, created_at, next_at) VALUES (?, 'Old', 'RECEIPT 1', ?, 0) RETURNING id", MAIL, Date.now())
  const [m] = await s.mails(); assert.equal(m!.text.trim(), "RECEIPT 1"); assert.equal(m!.files.length, 0)
})

test("no heading stands alone at the end of a page, however long the address is", async () => {
  for (let n = 8; n <= 18; n++) {
    const f = { ...seller, operator: { ...seller.operator, address: Array.from({ length: n }, (_, i) => `Line ${i + 1}`).join("\n") } }, c = letters.agreement(deal.id, letters.confirmed(f, deal, paid, MAIL).body)
    const titles = [c.heading, ...c.sections.map((s) => s.title)]
    for (const [i, p] of (await read(c)).entries()) { const last = p.split("\n").at(-3)!; assert.ok(!titles.includes(last), `${n} lines, page ${i + 1}: ${last}`) }
  }
})

test("a mail that is written while another one goes out is not taken for it", async () => {
  const s = await shop(), me = s.login(); let wrote = false
  // As if another server had sent the first one meanwhile: its number is free again.
  s.papers.make = async (p) => { if (!wrote) { wrote = true; s.rows("DELETE FROM mails RETURNING id"); s.rows("INSERT INTO mails (recipient, subject, body, created_at, next_at) VALUES (?, 'Next', 'Another one', ?, 0) RETURNING id", MAIL, Date.now() + 5) } return asPdf(p) }
  await s.buy(me, "lifetime"); assert.deepEqual((await s.mails()).map((m) => m.subject).filter((t) => t === "Next"), ["Next"])
})

test("the contract is taken from the mail without losing or changing a part, whatever its wording is", () => {
  for (const lang of LANGS) for (const plan of ["month", "year", "lifetime", "commercial"] as const) {
    const c = letters.agreement(deal.id, letters.withFiles(letters.confirmed(seller, { ...deal, plan, lang, credit: 834 }, { ...paid, from: at, until: at + 30 * DAY }, MAIL).body, "", [], []), lang)
    assert.deepEqual(c.rows.map(([k]) => k), (["order.number", "order.plan", "order.on", "order.email"] as const).map((k) => LETTERS[lang][k].replace(/\s?:$/, ""))); assert.deepEqual(c.rows[0]![1], deal.id); assert.deepEqual(c.seller, `${seller.operator.name}\n${seller.operator.address}\n${seller.operator.contact}`.split("\n"))
    assert.deepEqual(c.sections, terms({ operator: seller.operator, terms: siteTerms() }, TERMS_TEXTS[lang], lang).map(({ title, body }) => ({ title, body }))); assert.ok(c.notes.every((t) => t !== LETTERS[lang]["order.thanks"] && !/\{\{/.test(t)) && c.notes.length >= 4)
  }
})

test("empty lines in the seller's address do not tear the contract apart", async () => {
  const s = await shop({ OPERATOR_ADDRESS: "Street 1\\n\\n\\nTown\n\n----------\n\nCountry" }), id = await s.buy(s.login(), "lifetime"), c = letters.agreement(id, s.contract(id).confirmation)
  assert.deepEqual(c.seller.slice(1, -1), ["Street 1", "Town", "----------", "Country"]); assert.equal(c.sections.at(-1)!.title, "Form for withdrawal"); assert.match(c.sections.at(-1)!.body.at(-1)!, /Signature \(only on paper\):$/)
})

test("while the server is too busy for PDFs the mail waits a little, but not for ever", async () => {
  const s = await shop(); let busy = 1
  s.papers.make = async (p) => { if (busy > 0) { busy--; throw new Refusal(503, ["no.busyDownload"]) } return asPdf(p) }
  await s.buy(s.login(1), "lifetime"); assert.equal((await s.mails()).length, 0); await s.pass(2 * 60_000); assert.equal((await s.mails())[0]!.files.length, 2)
  busy = 1e9; await s.buy(s.login(2), "lifetime"); for (let i = 0; i < 3; i++) { assert.equal((await s.mails()).length, 0); s.skip(5 * 60_000) }
  const [m] = await s.mails(); assert.equal(m!.files.length, 0); assert.match(m!.text, /You can download your receipt for €25\.00 and your contract on your account page/)
})

test("every word that was agreed is in the contract, for each plan", async () => {
  const flat = (t: string) => t.replace(/\s+/g, "").toLowerCase().replaceAll("ß", "ss") /* lines also break after a hyphen */, f = { url: "https://g.example", operator: { name: "Test Operator", address: "Street 1\nTown", contact: "x@example.org" } }, now = Date.UTC(2026, 11, 25)
  for (const lang of LANGS) for (const plan of ["month", "year", "lifetime", "commercial"] as const) {
    const { body } = letters.confirmed(f, { lang, id: "GL-ABCDE-FGHJK", provider: "sumup", plan, price: 2500, credit: plan === "lifetime" ? 834 : 0 }, { receipt: "R", at: now, amount: 1666, tx: "t", from: now, until: now + 30 * DAY }, MAIL)
    // Without the two lines at the end of each page
    const all = flat(pdfText(await asPdf(letters.agreement("GL-ABCDE-FGHJK", body, lang))).map((p) => p.split("\n").slice(0, -2).join(" ")).join(" "))
    const facts = body.split("----------")[0]!.split("\n\n").slice(3).filter((t) => !t.startsWith("{{")).map((t) => t), legal = asText(terms({ operator: f.operator, terms: siteTerms() }, TERMS_TEXTS[lang], lang)).split("\n")
    assert.ok(facts.length >= 4 && legal.length > 40)
    for (const line of [...facts, ...legal]) assert.ok(all.includes(flat(line)), `${lang} ${plan}: ${line}`)
    assert.doesNotMatch(all, /\?\?|\ufffd/)
  }
})

test("papers that cannot even be looked up hold back no mail", async () => {
  const s = await shop(); s.billing.contracts.papers = () => { throw new Error(MAIL) }
  await s.buy(s.login(), "lifetime"); const [m] = await s.mails(); assert.match(m!.text, /Form for withdrawal/); assert.match(m!.text, /You can download your documents on your account page/); assert.doesNotMatch(m!.text, /\{\{|Attached/); assert.doesNotMatch(said.join(), /@example/)
})

test("PDFs and what the mail says about them are in the language of the contract, also when nothing can be made", async () => {
  const s = await shop(), words = { en: "Total paid", de: "Insgesamt bezahlt", fr: "Total payé", es: "Total pagado" } satisfies Record<Lang, string>
  for (const [i, lang] of LANGS.entries()) {
    const me = s.login(i + 1), id = await s.buy(me, "lifetime", { lang }), [m] = await s.mails(), [receipt, contract] = m!.files.map((f) => pdfText(f.data)), l = LETTERS[lang]
    assert.ok(receipt![0]!.startsWith(`Gridlings\n${l["receipt.title"]}\n`) && receipt![0]!.includes(`${words[lang]}\n`), receipt![0]); assert.ok(receipt![0]!.includes(SHOP[lang]["plan.noVat"].slice(0, 30)))
    assert.ok(contract![0]!.startsWith(`Gridlings\n${l["contract.title"]}\n`)); assert.ok(contract!.join("\n").includes(l["contract.heading"])); assert.ok(contract![0]!.includes(l["papers.page"].replace("{page}", "1").replace("{count}", String(contract!.length))), "page numbers")
    for (const t of [...TERMS_TEXTS[lang].sections, ...TERMS_TEXTS[lang].withdrawal]) assert.ok(contract!.join(" ").replace(/\s+/g, " ").includes(t.title), `${lang}: ${t.title}`)
    assert.match(m!.files[0]!.data.toString("latin1"), new RegExp(`/Lang \\(${lang}\\)`))
    assert.ok(m!.text.includes(l["papers.attached"].split("{")[0]!)); assert.doesNotMatch(m!.text, /\{\{/)
    // What is downloaded later is the same.
    assert.deepEqual(await read(letters.agreement(id, s.contract(id).confirmation, letters.langOf(s.contract(id)))), contract)
    s.papers.make = async () => { throw new Error("no") }; await s.buy(s.login(i + 11), "lifetime", { lang }); const [bare] = await s.mails(); assert.ok(bare!.text.includes(l["papers.missing"].split("{")[0]!)); assert.equal(bare!.files.length, 0); s.papers.make = asPdf
  }
})

test("a German contract keeps its capitals, and a title that was changed since stays readable", () => {
  const { body } = letters.confirmed(seller, { ...deal, lang: "de" }, paid, MAIL), c = letters.agreement(deal.id, body, "de")
  assert.ok(c.sections.some((s) => /^[A-ZÄÖÜ][a-zäöüß]+ .*[A-ZÄÖÜ][a-zäöüß]/.test(s.title))); assert.ok(c.sections.every((s) => s.title !== s.title.toUpperCase()))
  assert.ok(letters.agreement(deal.id, body.replace("\nWiderrufsrecht\n", "\nRückgabe von AGB\n"), "de").sections.some((s) => s.title === "Rückgabe von AGB"))
})

test("a mail that waits names its language unless it is English, and only a paragraph of its own is taken for that", () => {
  for (const lang of [null, ...LANGS]) assert.ok(letters.confirmed(seller, { ...deal, lang }, paid, MAIL).body.includes(lang && lang !== "en" ? `\n\n{{files:${lang}}}\n\n` : "\n\n{{files}}\n\n"), String(lang))
  const made = [{ what: "X" }]; assert.equal(letters.withFiles("a {{files}}\n\nb\n\n{{files}}\n\nc", "", made, []), "a {{files}}\n\nb\n\nAttached as PDF: X.\n\nc")
})
