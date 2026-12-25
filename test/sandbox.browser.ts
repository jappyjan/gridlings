// Paid plans against SumUp's real sandbox: its API, its payment form and its simulated bank, in a real browser. No money
// moves. This finds what our stand-in for SumUp (sumup.ts) cannot know, such as what the bank's page needs from us.
// Run `pnpm build` first. SANDBOX_SUMUP_KEY=<API key of a sandbox account>. SHOTS=<folder> also saves screenshots.
import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import { join } from "node:path"
import { chromium, type Page } from "playwright"
import { settings, startGitHub } from "./github.ts"
import { sleep, startServer, until as wait } from "./harness.ts"
import { startSmtp } from "./smtp.ts"

const DAY = 86_400_000, key = process.env.SANDBOX_SUMUP_KEY?.trim()
// https://developer.sumup.com/online-payments/testing . This amount always fails there, whatever the card.
const EASY = "4200000000000091", ASKS = "4200000000000042", FAILS = 4201
if (!key) throw new Error("SANDBOX_SUMUP_KEY is missing: the API key of a SumUp sandbox account")

const sumup = async (path: string) => {
  const r = await fetch(`https://api.sumup.com${path}`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) })
  assert.ok(r.ok, `SumUp answered ${r.status} to ${path.split("?")[0]!.split("/").slice(0, 3).join("/")}`)
  return r.json() as Promise<any>
}
// Never with a real account, whatever key somebody puts in.
const merchant: string = (await sumup("/v0.1/me")).merchant_profile.merchant_code
assert.equal((await sumup(`/v1/merchants/${merchant}`)).sandbox, true, "the key must belong to a sandbox account")

const [github, smtp] = await Promise.all([startGitHub(), startSmtp()])
const s = await startServer((url) => ({
  ...settings(github, url.replace("127.0.0.1", "localhost")), PAYMENTS: "1", SUBSCRIPTIONS: "1", SUMUP_API_KEY: key, SUMUP_MERCHANT_CODE: merchant, SMTP_URL: smtp.url, MAIL_FROM: "Gridlings <shop@example.org>",
}), { clock: true }), site = s.url.replace("127.0.0.1", "localhost")
const browser = await chromium.launch(), step = (t: string) => console.log("✔", t), refused: string[] = []
const until = (what: string, f: () => unknown) => wait(what, async () => { try { return await f() } catch { return false } }, 90_000)
const heading = (p: Page, text: string) => p.getByRole("heading", { level: 1, name: text }).waitFor({ timeout: 90_000 })
const shot = async (p: Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, name + ".png"), fullPage: true }) }
const sql = (text: string, ...args: (string | number)[]) => { const db = new DatabaseSync(join(s.data, "gridlings.db"), { timeout: 5000 }); try { return db.prepare(text).all(...args) as any[] } finally { db.close() } }
const paid = (contract: string, period: number) => sql("SELECT * FROM payments WHERE contract = ? AND period = ? AND kind <> 'card' ORDER BY id DESC", contract, period)[0]
const transaction = (id: string) => sumup(`/v2.1/merchants/${merchant}/transactions?id=${id}`)
/** In euros, as SumUp itself tells it */
const back = async (id: string) => ((await transaction(id)).events ?? []).filter((e: any) => e.type === "REFUND" && e.status !== "FAILED").reduce((n: number, e: any) => n + Math.abs(e.amount), 0)

const visit = async (user: number) => {
  const p = await (await browser.newContext({ viewport: { width: 1200, height: 1100 } })).newPage()
  // What our own content security policy does not let through: that is how a bank's page once stayed away.
  p.on("console", (m) => { if (/Content Security Policy/.test(m.text())) refused.push(m.text()) })
  await signIn(p, user)
  return p
}
async function signIn(p: Page, user: number) {
  await p.goto(`${site}/account`); await p.getByRole("link", { name: "Sign in with GitHub" }).click()
  await p.getByRole("link", { name: `Continue as user ${user}` }).click(); await heading(p, "Your account")
}
const order = async (p: Page, plan: string) => {
  await p.goto(`${site}/checkout?plan=${plan}`)
  await p.getByLabel("Country where you live").selectOption("DE"); await p.getByLabel("Email address").fill("anna@example.org")
  await p.getByRole("button", { name: "Order with obligation to pay" }).click()
  await heading(p, plan === "lifetime" ? "Pay" : "Save your card")
  return new URL(p.url()).searchParams.get("order")!
}
const CONSENT = "[data-testid=form-consent_checkbox--label] button", SUBMIT = "[data-testid=card-form] button[type=submit]"
/** SumUp's form: each field is in a frame of its own. */
const fill = async (p: Page, card: string, save = false) => {
  for (const [name, text] of [["cardholder", "Anna Example"], ["number", card], ["expiryDate", "1230"], ["securityCode", "123"]] as const) {
    const field = p.frameLocator(`iframe[name="cardDetails.${name}"]`).locator("#field"), plain = (v: string) => v.replace(/[ /]/g, "")
    // What is typed can land in the field before, because each one is another page. So look, and type again.
    await until(`the field ${name}`, async () => {
      await field.click({ timeout: 60_000 }); await field.fill(""); await field.pressSequentially(text, { delay: 15 })
      return plain(await field.inputValue()) === plain(text)
    })
  }
  if (save) await p.locator(CONSENT).click()
  await p.locator(SUBMIT).last().click()
}
/** The page of the simulated bank */
const bank = async (p: Page, answer: "Approve" | "Decline", amount: RegExp) => {
  await p.getByText("3DS Simulator").first().waitFor({ timeout: 90_000 }); assert.match(await p.locator("body").innerText(), amount)
  await p.locator("select").first().selectOption({ label: answer }); await p.locator("[type=submit]").filter({ visible: true }).last().click()
}
/** Says yes as often as the bank wants to hear it, until the plan runs. Saving a card asks even with a card that otherwise does not. */
const approve = async (p: Page) => {
  const active = p.getByRole("heading", { level: 1, name: "Your plan is active" }), asks = p.getByText("3DS Simulator").first(), on = p.getByRole("button", { name: "Continue to your bank" })
  for (let n = 0; n < 5; n++) {
    await active.or(asks).or(on).first().waitFor({ timeout: 90_000 })
    if (await active.isVisible()) return
    if (await on.isVisible()) { await on.click(); await asks.or(active).first().waitFor({ timeout: 90_000 }); continue }
    await bank(p, "Approve", /EUR/); await asks.waitFor({ state: "hidden", timeout: 90_000 })
  }
  assert.fail("the bank asks again and again")
}

try {
  const anna = await visit(101)
  // The switch in the form is off to begin with, and the form does not go on without it.
  const year = await order(anna, "year"); await shot(anna, "form"); await fill(anna, ASKS); await anna.getByText("This field is required").waitFor(); assert.equal(paid(year, 1), undefined); await shot(anna, "not-saved")
  step("the form insists on saving the card")

  // The bank asks twice: for saving the card, and for the first charge.
  await anna.locator(CONSENT).click(); await anna.locator(SUBMIT).last().click(); await bank(anna, "Approve", /(^|\s)0?\.00? EUR/); await heading(anna, "One more step at your bank"); assert.notEqual(paid(year, 1).state, "paid"); await shot(anna, "bank-again")
  await anna.getByRole("button", { name: "Continue to your bank" }).click(); await bank(anna, "Approve", /10\.00? EUR/); await heading(anna, "Your plan is active"); await shot(anna, "active")
  const first = paid(year, 1).tx; assert.equal((await transaction(first)).amount, 10)
  step("a yearly subscription starts after the bank was asked twice")

  // A year later nobody is there to be asked.
  await s.advance(366 * DAY); await until("the renewal", () => paid(year, 2)?.state === "paid")
  const second = paid(year, 2).tx; assert.notEqual(second, first); assert.equal((await transaction(second)).amount, 10)
  await sleep(3000); assert.equal(sql("SELECT count(*) n FROM payments WHERE contract = ? AND kind = 'renewal'", year)[0].n, 1)
  step("the saved card is charged once for the next year, without the bank")

  // Part of it goes back, and the card is forgotten.
  const { customer, card } = sql("SELECT customer, card FROM contracts WHERE id = ?", year)[0]
  await s.advance(100 * DAY); await signIn(anna, 101)
  const end = anna.getByRole("button", { name: /^End now and get/ }), euros = Number(/€([\d.]+)/.exec(await end.innerText())![1]); assert.ok(euros > 7 && euros < 7.5, `${euros} for the days left`)
  await end.click(); await anna.getByRole("dialog").getByRole("button", { name: "End now" }).click()
  await until("a part of it back", async () => Math.abs((await back(second)) - euros) < 0.001); assert.equal(await back(first), 0)
  const cards = async () => (await sumup(`/v0.1/customers/${customer}/payment-instruments`)) as { token: string; active: boolean }[]
  await until("the card is gone", async () => !(await cards()).some((c) => c.token === card && c.active))
  step("ending a renewed year gives back the days that are left, and removes the card")

  // The bank says no, and then a payment without the bank works. Both once.
  const ben = await visit(102)
  const no = await order(ben, "lifetime"); await fill(ben, ASKS); await bank(ben, "Decline", /25\.00? EUR/); await heading(ben, "The payment did not go through"); assert.notEqual(paid(no, 1).state, "paid"); await shot(ben, "declined")
  const life = await order(ben, "lifetime"); await fill(ben, EASY); await heading(ben, "Your plan is active"); const all = paid(life, 1).tx
  await ben.goto(`${site}/account`); await ben.getByRole("button", { name: /^Withdraw and/ }).click(); await ben.getByRole("dialog").getByRole("button", { name: "Confirm withdrawal" }).click()
  await until("all of it back", async () => (await back(all)) === 25); assert.equal(sql("SELECT state FROM contracts WHERE id = ?", life)[0].state, "ended")
  await until("our server knows it, too", () => sql("SELECT count(*) n FROM refunds WHERE state <> 'done'")[0].n === 0)
  step("lifetime: refused by the bank, then paid, then withdrawn from with everything back")

  // A renewal is declined. The price is changed behind the server's back, to one that fails in the sandbox.
  const month = await order(ben, "month"); await fill(ben, EASY, true); await approve(ben)
  sql("UPDATE contracts SET price = ? WHERE id = ?", FAILS, month); smtp.mails.length = 0
  await s.advance(32 * DAY); await until("the declined renewal", () => paid(month, 2)?.state === "failed")
  await until("the mail about it", () => smtp.mails.some((m) => /did not go through/.test(m.subject)))
  const c = sql("SELECT state, failing_since, retry_at FROM contracts WHERE id = ?", month)[0]; assert.equal(c.state, "active"); assert.ok(c.failing_since && c.retry_at)
  // The amount is fine again: the next try, three days later, goes through.
  sql("UPDATE contracts SET price = 100 WHERE id = ?", month)
  await s.advance(3 * DAY); await until("the next try", () => paid(month, 2)?.state === "paid"); assert.equal(sql("SELECT failing_since f FROM contracts WHERE id = ?", month)[0].f, null)
  step("a declined renewal keeps the plan, and is tried again three days later")

  // Commercial use in its place: the days that are left are taken off. After withdrawing, the subscription is back. Ben was signed out after a month.
  await signIn(ben, 102)
  const business = await order(ben, "commercial"); await fill(ben, EASY, true); await approve(ben); await shot(ben, "commercial")
  const { credit } = sql("SELECT credit FROM contracts WHERE id = ?", business)[0], bought = paid(business, 1).tx, cost = (2000 - credit) / 100
  assert.ok(credit > 0 && credit <= 100, `${credit} taken off`); assert.equal((await transaction(bought)).amount, cost)
  assert.equal(sql("SELECT state FROM contracts WHERE id = ?", month)[0].state, "ended")
  await ben.goto(`${site}/account`); await ben.getByRole("button", { name: /^Withdraw and/ }).click(); await ben.getByRole("dialog").getByRole("button", { name: "Confirm withdrawal" }).click()
  await until("the price of it back", async () => Math.abs((await back(bought)) - cost) < 0.001)
  assert.deepEqual(sql("SELECT state FROM contracts WHERE id IN (?, ?) ORDER BY state", business, month).map((c) => c.state), ["active", "ended"])
  step("commercial use in place of a subscription costs less by the days that are left, and goes back in full")

  assert.deepEqual(refused, [], "nothing that SumUp or the bank needs is blocked")
  assert.doesNotMatch(s.log.join(""), /sup_sk|@example/)
} catch (e) {
  for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) { await shot(p, `failed-${i}`).catch(() => {}); console.error(p.url().split("?")[0], (await p.locator("body").innerText({ timeout: 2000 }).catch(() => "")).slice(0, 600)) }
  console.error(refused, s.log.join("").slice(-1500))
  throw e
} finally { await browser.close(); await s.stop(); await Promise.all([github.close(), smtp.close()]) }
