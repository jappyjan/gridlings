// Receipts and contracts as PDF, and that a mail goes out whether or not they can be made.
import { clock, DAY, MAIL, openShop, OWNER, type Shop } from "./shop.ts"
import assert from "node:assert/strict"
import { readFile, rm } from "node:fs/promises"
import { afterEach, beforeEach, test } from "node:test"
import * as letters from "../server/letters.ts"
import { asPdf, type Paper } from "../server/papers.ts"
import { pdfText } from "./pdf.ts"

const log = console.error, open: Shop[] = []
let said: string[] = []
beforeEach(() => { clock.start(); said = []; console.error = (...m) => void said.push(m.map(String).join(" ")) })
afterEach(async () => { for (const s of open.splice(0)) { await s.close(); await rm(s.dir, { recursive: true, force: true }) } clock.stop(); console.error = log })
const shop = async (more: Record<string, string> = {}) => { const s = await openShop(more); open.push(s); return s }
const read = async (p: Paper) => pdfText(await asPdf(p))
const seller = { url: "https://gridlings.example", operator: { name: "Žofia Łukasiewicz", address: "ул. Витоша 12\nΑθήνα\n東京", contact: "shop@example.org" } }
const at = Date.UTC(2026, 11, 25, 12), deal = { id: "GL-ABCDE-FGHJK", provider: "sumup" as const, plan: "lifetime" as const, price: 2500, credit: 0 }, paid = { receipt: "GL-ABCDE-FGHJK-F1-1", at, amount: 2500, tx: "tx-1", from: null, until: null }

test("a receipt is one page with everything on its own line, in letters from all over Europe", async () => {
  const [page, ...more] = await read(letters.receipt(seller, { ...deal, credit: 834 }, { ...paid, amount: 1666 }, 1666, 666)); assert.equal(more.length, 0)
  for (const t of ["Receipt", "GL-ABCDE-FGHJK-F1-1", "Žofia Łukasiewicz", "ул. Витоша 12", "Αθήνα", "??", "shop@example.org", "Issued on\n25 December 2026", "Paid on\n25 December 2026", "Paid with\nSumUp", "Transaction\ntx-1", "Price\n€25.00", "Unused time of your subscription\n-€8.34", "Total paid\n€16.66", "Refunded\n€10.00", "Being refunded\n€6.66", "No VAT is charged under § 19 UStG (German small business rule)."]) assert.ok(page!.includes(t), t)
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
  assert.match(m!.text, /RIGHT OF WITHDRAWAL[\s\S]*FORM FOR WITHDRAWAL/); assert.match(pdfText(m!.files[0]!.data)[0]!, /Total paid\n€25\.00/)
  const agreed = pdfText(m!.files[1]!.data).join("\n"); assert.match(agreed, /Lifetime, €25 once/); assert.doesNotMatch(agreed, /\{\{|Attached/)
  await s.restart({ PRICE_LIFETIME: "99", OPERATOR_NAME: "Somebody Else" })
  assert.equal((await read(letters.agreement(id, s.contract(id).confirmation))).join("\n"), agreed)
  assert.doesNotMatch((await read(s.accounts.books((q) => s.billing.contracts.receipt(q, s.billing.contracts.payments(q, id)[0]!))))[0]!, /€99/)
})

test("a PDF that cannot be made holds back no mail, and the mail does not claim to bring it", async () => {
  const s = await shop(), me = s.login()
  for (const [broken, says, files] of [[["contract"], /Attached as PDF: your receipt for €25\.00\.\n\nYou can download your contract on your account page: http:\/\/localhost\/account/, 1], [["receipt", "contract"], /\n\nYou can download your receipt for €25\.00 and your contract on your account page/, 0]] as const) {
    s.papers.make = async (p) => { if ((broken as readonly string[]).includes(p.kind)) throw new Error(`no ${MAIL}`); return asPdf(p) }
    await s.buy(s.login(files + 2), "lifetime"); const [m] = await s.mails(); assert.match(m!.text, says); assert.equal(m!.files.length, files); assert.match(m!.text, /FORM FOR WITHDRAWAL/); assert.doesNotMatch(m!.text, /\{\{/); if (!files) assert.doesNotMatch(m!.text, /Attached/)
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
