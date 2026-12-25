// Buying, cancelling and withdrawing in a real browser, with stand-ins for GitHub, SumUp and the mail server, and a
// throwaway data folder. Run `pnpm build` first. SHOTS=<folder> also saves screenshots.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { chromium, type BrowserContext, type Page } from "playwright"
import { settings, startGitHub } from "./github.ts"
import { startServer } from "./harness.ts"
import { pdfText } from "./pdf.ts"
import { selling } from "./shop.ts"
import { startSmtp } from "./smtp.ts"
import { startSumUp } from "./sumup.ts"

const DAY = 86_400_000, MAIL = "anna@example.org"
const [github, sumup, smtp] = await Promise.all([startGitHub(), startSumUp(), startSmtp()])
const s = await startServer((url) => ({ ...settings(github, url.replace("127.0.0.1", "localhost")), ...selling(sumup.url, smtp.url) }), { clock: true }), site = s.url.replace("127.0.0.1", "localhost")
const browser = await chromium.launch(), step = (t: string) => console.log("✔", t), errors: string[] = []
const shot = async (p: Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, name + ".png"), fullPage: true }) }
const context = (width = 1200, height = 860) => browser.newContext({ viewport: { width, height }, acceptDownloads: true })
const page = async (c: BrowserContext) => {
  const p = await c.newPage()
  p.on("pageerror", (e) => errors.push(e.message))
  // Also whatever the content security policy refuses
  p.on("console", (m) => { if (m.type() === "error" && !/WebSocket|ERR_CONNECTION|Failed to load resource/.test(m.text())) errors.push(m.text()) })
  return p
}
const until = async (what: string, f: () => unknown) => { for (let i = 0; i < 300; i++) { if (await (async () => f())().catch(() => false)) return; await new Promise((r) => setTimeout(r, 50)) } assert.fail(what) }
const heading = (p: Page, text: string) => p.getByRole("heading", { level: 1, name: text }).waitFor({ timeout: 15_000 })
const sql = (text: string, ...args: (string | number)[]) => { const db = new DatabaseSync(join(s.data, "gridlings.db"), { timeout: 5000 }); try { return db.prepare(text).all(...args) as any[] } finally { db.close() } }
const fits = async (p: Page) => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${p.url()} does not scroll sideways`)
/** Next to the form, not somewhere over the page */
const inForm = async (p: Page, text: string) => { const e = p.locator(".paper .heed").getByText(text); await e.waitFor(); assert.equal(await e.evaluate((x) => getComputedStyle(x).position), "static") }
const signIn = async (p: Page, user: number) => p.getByRole("link", { name: `Continue as user ${user}` }).click()
const order = async (p: Page, plan: string, email = MAIL) => {
  await p.goto(`${site}/checkout?plan=${plan}`)
  await p.getByLabel("Country where you live").selectOption("AT"); await p.getByLabel("Email address").fill(email)
  await p.getByRole("button", { name: "Order with obligation to pay" }).click()
}
const save = async (p: Page, on = true) => { await p.getByLabel("Save for future payments").setChecked(on); await p.getByRole("button", { name: "Pay", exact: true }).click() }
const mail = async (subject: RegExp, to = MAIL) => { let m: (typeof smtp.mails)[number] | undefined; await until(`a mail ${subject}`, () => (m = smtp.mails.find((x) => subject.test(x.subject) && x.to === to))); smtp.mails.splice(smtp.mails.indexOf(m!), 1); return m! }

try {
  const annas = await context(), anna = await page(annas), ben = await page(await context())
  const links = async (p: Page, on: boolean) => { for (const name of ["Pricing", "Terms", "Cancel contracts here", "Withdraw from contract here"]) await until(`${name} ${on}`, async () => (await p.locator("footer").getByRole("link", { name, exact: true }).count()) === (on ? 1 : 0)) }
  await anna.goto(`${site}/pricing`); await heading(anna, "Pricing"); await links(anna, true); await shot(anna, "1-pricing")
  for (const path of ["/", "/imprint", "/gallery", "/privacy", "/terms", "/cancel"]) { await anna.goto(site + path); await links(anna, true) }
  assert.match(await anna.goto(`${site}/terms`).then(() => anna.locator(".text").innerText().catch(() => "")), /./)
  await shot(anna, "terms")
  await anna.goto(`${site}/pricing`)
  // Nothing is chosen for anybody, and the way leads through signing in and back to the plan.
  await anna.getByRole("link", { name: "Choose monthly" }).click(); await signIn(anna, 101)
  await heading(anna, "Order a plan"); assert.equal(anna.url(), `${site}/checkout?plan=month`)
  await anna.goto(`${site}/checkout?card`); await anna.getByText("You have no subscription that renews").waitFor(); await anna.goto(`${site}/checkout?order=GL-AAAAA-BBBBB`); await anna.getByText("no such order").waitFor(); await anna.locator("#app").getByRole("link", { name: "Your account" }).waitFor(); await anna.goto(`${site}/checkout?plan=month`)
  step("the pricing page leads through signing in to the chosen plan")

  // A form that is not filled in says so, and nothing is ordered.
  await anna.getByRole("button", { name: "Order with obligation to pay" }).click()
  assert.equal(await anna.evaluate(() => document.activeElement?.id), "country"); assert.match(await anna.locator("#country-wrong").innerText(), /Choose your country/); assert.match(await anna.locator("#email-wrong").innerText(), /name@example\.com/)
  assert.equal(await anna.evaluate(() => new Set(["country", "email"].map((id) => getComputedStyle(document.getElementById(id)!).borderColor)).size), 1); assert.equal(await anna.locator("#email").evaluate((e) => getComputedStyle(e).borderWidth), "2px", "what is wrong is marked")
  const country = anna.getByLabel("Country where you live"); assert.equal(await country.locator("option").count(), 29)
  await country.selectOption("other"); await inForm(anna, "not available in your country"); await until("not here", async () => /not available in your country yet/.test(await anna.locator(".heed").innerText())); assert.equal(await anna.getByRole("button", { name: "Order with obligation to pay" }).isVisible(), false); await shot(anna, "checkout-not-listed")
  await country.selectOption("DE"); await anna.getByLabel("Email address").fill(MAIL)
  assert.match(await anna.locator(".sum").innerText(), /€1 a month[\s\S]*every month until you cancel[\s\S]*anna@example\.org[\s\S]*withdraw within 14 days[\s\S]*§\s19 UStG[\s\S]*Terms[\s\S]*Withdrawal notice[\s\S]*Order with obligation to pay/)
  assert.equal(sumup.checkouts.size, 0); await shot(anna, "2-checkout")
  await anna.keyboard.press("Enter") // from the email field
  await heading(anna, "Save your card"); await inForm(anna, "must be on in this form"); await shot(anna, "3-checkout-card")
  assert.match(anna.url(), /\/checkout\?order=GL-/)
  // Without the tick there is no subscription, and no charge.
  await save(anna, false); await heading(anna, "Your card was not saved"); assert.equal(sumup.charges.length, 0)
  await anna.getByRole("button", { name: "Try again" }).click(); await heading(anna, "Order a plan"); await until("the focus is on the new page", () => anna.evaluate(() => document.activeElement?.tagName === "H1")); assert.equal(await anna.getByLabel("Email address").inputValue(), MAIL); assert.equal(await country.inputValue(), "DE")
  step("a form that is not complete, a country that is not listed and a card that is not saved cost nothing")

  // An own mini that ran out of time is open in another tab. It can be changed as soon as the plan starts.
  const drawing = await page(annas); await drawing.goto(site); await drawing.getByRole("button", { name: /Knight/ }).click(); await drawing.waitForURL("**/m/**"); await drawing.locator(".life").getByText("in your gallery").waitFor()
  sql("UPDATE minis SET kept_at = kept_at - ?", 95 * DAY); await drawing.reload()
  await drawing.locator(".life").getByText("Read-only").waitFor(); await drawing.locator(".life").getByRole("link", { name: "See the plans" }).waitFor(); await shot(drawing, "hint-locked")
  await ben.goto(drawing.url()); await ben.locator("#my-name").fill("Ben"); await ben.keyboard.press("Enter"); await ben.locator(".board").waitFor(); assert.equal(await ben.getByRole("link", { name: "See the plans" }).isVisible(), false, "visitors see no sales text")

  // With the bank in between, on a page of its own
  sumup.bank = true
  await anna.getByRole("button", { name: "Order with obligation to pay" }).click(); await heading(anna, "Save your card"); await save(anna)
  await heading(anna, "One more step at your bank"); assert.equal(sumup.charges.length, 0); await shot(anna, "checkout-bank")
  await anna.getByRole("button", { name: "Continue to your bank" }).click(); await anna.getByRole("link", { name: "Approve" }).click()
  await heading(anna, "Your plan is active"); await shot(anna, "4-checkout-done"); assert.equal(sumup.charges.length, 1); sumup.bank = false
  await until("the open mini can be changed", async () => !/Read-only/.test(await drawing.locator(".life").innerText())); assert.equal(await drawing.getByRole("link", { name: "See the plans" }).isVisible(), false)
  const number = /GL-\w{5}-\w{5}/.exec((await mail(/order/i)).text)![0]
  await anna.reload(); await heading(anna, "Your plan is active"); assert.equal(sumup.charges.length, 1)
  step("a subscription starts after the bank agreed, and unlocks a mini that is open elsewhere")

  await anna.goto(`${site}/account`); const plan = anna.locator(".plan")
  await until("the plan", async () => /Monthly subscription, €1 a month[\s\S]*Next charge\s*€1 on/.test(await plan.innerText())); await shot(anna, "5-account")
  const [receipt] = await Promise.all([anna.waitForEvent("download"), plan.getByRole("link", { name: /Download PDF: the receipt/ }).click()]); assert.match(pdfText(await readFile((await receipt.path())!)).join(), /Receipt[\s\S]*€1\.00/); assert.match(receipt.suggestedFilename(), /^gridlings-receipt-GL-.*\.pdf$/)
  const [contract] = await Promise.all([anna.waitForEvent("download"), plan.getByRole("link", { name: /Download the contract/ }).click()]); assert.match(pdfText(await readFile((await contract.path())!)).join(), new RegExp(`Contract[\\s\\S]*${number}[\\s\\S]*Form for withdrawal`)); assert.equal(contract.suggestedFilename(), `gridlings-contract-${number}.pdf`)
  // No file: the page says why, and the same link works again afterwards.
  const link = plan.getByRole("link", { name: /Download the contract/ }), says = anna.locator("p.status")
  await anna.route("**/api/plan/contract/*", (r) => r.fulfill({ status: 429, json: { error: "Too many requests. Wait a moment." } }), { times: 1 }); await link.click(); await says.getByText("Too many requests. Wait a moment.").waitFor(); await shot(anna, "account-no-file")
  await anna.route("**/api/plan/contract/*", (r) => r.abort(), { times: 1 }); await link.click(); await says.getByText("The download failed.").waitFor()
  await Promise.all([anna.waitForEvent("download"), link.click()]); assert.equal(await says.innerText(), "")
  await plan.getByRole("button", { name: "Change", exact: true }).click(); await plan.getByRole("textbox", { name: "Email address" }).fill("new@example.org"); await anna.keyboard.press("Enter")
  await until("the new address", async () => /new@example\.org/.test(await plan.locator("dl").innerText())); await mail(/address/)
  // Another card
  await plan.getByRole("link", { name: "Use another card" }).click(); await anna.getByRole("button", { name: "Enter another card" }).click(); await heading(anna, "Save your card"); await save(anna); await heading(anna, "Your new card is saved")
  await until("the old card is gone", () => [...sumup.cards.values()].filter((c) => c.active).length === 1); assert.equal(sumup.charges.length, 1)
  step("the account page shows the plan, receipts, and changes the address and the card")

  // Upgrading takes off what was not used
  await anna.goto(`${site}/account`); await plan.getByRole("link", { name: "Buy lifetime for €24" }).click(); await until("credit", async () => /€24 once[\s\S]*Taken off\s*€1 of €25/.test(await anna.locator(".sum").innerText()))
  await anna.getByLabel("Country where you live").selectOption("DE"); await anna.getByRole("button", { name: "Order with obligation to pay" }).click(); await heading(anna, "Pay"); await shot(anna, "checkout-pay")
  await anna.getByRole("button", { name: "Pay with a card that is declined" }).click(); await heading(anna, "The payment did not go through"); await shot(anna, "checkout-declined")
  await anna.getByRole("button", { name: "Try again" }).click(); await anna.getByRole("button", { name: "Order with obligation to pay" }).click(); await heading(anna, "Pay"); await anna.getByRole("button", { name: "Pay", exact: true }).click(); await heading(anna, "Your plan is active")
  await anna.goto(`${site}/account`); await plan.getByRole("button", { name: "Withdraw and get everything back" }).click(); await anna.getByRole("dialog").getByText("Your subscription then goes on until").waitFor(); assert.doesNotMatch(await anna.getByRole("dialog").innerText(), /read-only/); await shot(anna, "account-withdraw-lifetime"); await anna.getByRole("dialog").getByRole("button", { name: "Confirm withdrawal" }).click()
  await until("withdrawn", async () => /get back €24/.test(await anna.locator("main, #app").first().innerText())); await until("the subscription is back", async () => /Ends on/.test(await plan.innerText()))
  await until("refunded", () => sumup.charges.at(-1)!.back[0] === 2400); await shot(anna, "account-after-withdrawal")
  step("lifetime instead of a subscription, and back")

  // Without signing in: a wrong pair and the right one get the same page
  const answers: string[] = []
  for (const [contract, email] of [["GL-AAAAA-BBBBB", "eve@example.net"], [number, "new@example.org"]] as const) {
    await ben.goto(`${site}/withdraw`); await ben.getByLabel("Your name").fill("Anna Example"); await ben.getByLabel("Contract number").fill(contract); await ben.getByLabel("Email address").fill(email)
    if (contract === number) await shot(ben, "7-withdraw")
    await ben.getByRole("button", { name: "Confirm withdrawal" }).click(); await heading(ben, "We received your withdrawal")
    answers.push((await ben.locator("#app").innerText()).replace(contract, "").replace(email, "").replace(/Received\s*.*/, ""))
  }
  assert.equal(answers[0], answers[1]); await shot(ben, "8-withdraw-done")
  const [saved] = await Promise.all([ben.waitForEvent("download"), ben.getByRole("button", { name: "Save as text" }).click()]); assert.match(await readFile((await saved.path())!, "utf8"), new RegExp(`Received: .*[\\s\\S]*${number}`))
  await until("everything went back", () => sumup.charges[0]!.back[0] === 100)
  await order(ben, "month").catch(() => {}); await ben.getByRole("link", { name: "Sign in with GitHub" }).waitFor(); await ben.getByRole("link", { name: "Sign in with GitHub" }).click(); await signIn(ben, 102)
  await order(ben, "year", "ben@example.org"); await heading(ben, "Save your card"); await save(ben); await heading(ben, "Your plan is active"); const bens = /GL-\w{5}-\w{5}/.exec(await ben.locator("#app").innerText())![0]
  // Only with the keyboard, and with what the page knows already
  await ben.goto(`${site}/cancel`); await until("filled in", async () => (await ben.getByLabel("Contract number").inputValue()) === bens); await shot(ben, "6-cancel")
  await ben.getByRole("radio", { name: "Ordinary cancellation" }).focus(); await ben.keyboard.press("ArrowDown"); await ben.getByRole("textbox", { name: "Reason" }).waitFor(); await ben.keyboard.press("Tab"); await ben.keyboard.type("I do not print any more")
  await ben.getByRole("button", { name: "Cancel now" }).focus(); await ben.keyboard.press("Enter"); await heading(ben, "We received your cancellation"); assert.match(await ben.locator("#app").innerText(), /For good cause[\s\S]*I do not print any more[\s\S]*Ends on/); await shot(ben, "cancel-done")
  assert.equal(await ben.evaluate(() => document.activeElement?.tagName), "H1"); await mail(/cancellation/, "ben@example.org")
  step("cancelling and withdrawing work without signing in, and do not tell who has a contract")

  // The whole gallery is full
  const cara = await page(await context()); await cara.goto(`${site}/gallery`); await cara.getByRole("link", { name: "Sign in with GitHub" }).click(); await signIn(cara, 101); await heading(cara, "Your gallery")
  const me = sql("SELECT id FROM accounts WHERE github_id = 101")[0].id; for (let i = 0; i < 20; i++) sql("INSERT INTO minis (id, owner, kept_at, changed_at) VALUES (?, ?, ?, ?)", `full${i}`, me, Date.now(), Date.now())
  await cara.reload(); await cara.getByRole("link", { name: "See the plans" }).waitFor(); await cara.goto(site); await cara.locator(".keeping").getByRole("link", { name: "See the plans" }).waitFor(); await shot(cara, "hint-home")
  // Deleting the account says what becomes of the plan
  await ben.goto(`${site}/account`); await ben.getByRole("button", { name: "Delete my account" }).click(); await ben.getByRole("dialog").getByText("you get back €10").waitFor(); await shot(ben, "account-delete"); await ben.getByRole("dialog").getByRole("button", { name: "Delete my account" }).click(); await heading(ben, "Your account was deleted")
  await until("everything went back", () => sumup.charges.at(-1)!.back[0] === 1000)
  step("hints for a full gallery, and what deleting an account means for a plan")

  // On a phone
  const phones = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), phone = await page(phones)
  await phones.addCookies(await cara.context().cookies()); await order(phone, "year"); await heading(phone, "Save your card"); await fits(phone); await save(phone); await heading(phone, "Your plan is active")
  for (const [path, title, name] of [["/pricing", "Pricing"], ["/account", "Your account"], ["/cancel", "Cancel a contract"], ["/withdraw", "Withdraw from a contract"], ["/terms", "Terms for paid plans"], ["/privacy", "Privacy"]].map(([p, t]) => [p!, t!, `phone${p!.replace("/", "-")}`] as const)) {
    await phone.goto(site + path); await heading(phone, title); if (path === "/account") await phone.locator(".plan").waitFor(); await fits(phone); await shot(phone, name)
    // Everything has a name for screen readers.
    assert.deepEqual(await phone.evaluate(() => [...document.querySelectorAll<HTMLInputElement>("input, select, textarea")].filter((i) => !i.labels?.length && !i.ariaLabel).map((i) => i.outerHTML)), [])
  }
  await phone.goto(`${site}/account`); await phone.getByRole("button", { name: /Withdraw and/ }).click(); await phone.getByRole("dialog").getByRole("button", { name: "Confirm withdrawal" }).click(); await until("withdrawn", async () => /get back €10/.test(await phone.locator("#app").innerText()))
  await phone.goto(`${site}/checkout?plan=lifetime`); await phone.getByLabel("Email address").waitFor(); await fits(phone); await shot(phone, "phone-checkout")
  step("everything fits a phone")

  assert.deepEqual(errors, [])
  // Who has paid never reads that nothing was charged, also if neither the server nor the page can reach SumUp.
  const dora = await page(await context()); await dora.goto(`${site}/account`); await dora.getByRole("link", { name: "Sign in with GitHub" }).click(); await signIn(dora, 102); await order(dora, "lifetime", "dora@example.org"); await heading(dora, "Pay")
  const doras = dora.url(); await dora.goto("about:blank"); sumup.pay([...sumup.checkouts.values()].at(-1)!.id); sumup.down = true
  await dora.route("**/sdk.js", (r) => r.abort()); await dora.goto(doras); await dora.getByText("do not pay again").waitFor(); assert.doesNotMatch(await dora.locator("#app").innerText(), /Nothing was charged/i); await shot(dora, "checkout-unsure")
  sumup.down = false; await dora.unroute("**/sdk.js"); await dora.reload(); await heading(dora, "Your plan is active")
  await dora.goto(`${site}/account`); await dora.getByRole("button", { name: /Withdraw and/ }).click(); await dora.getByRole("dialog").getByRole("button", { name: "Confirm withdrawal" }).click(); await until("dora has it back", () => sumup.charges.at(-1)!.back[0] === 2500)
  await dora.goto(doras); await heading(dora, "This plan has ended"); errors.length = 0 // the form that was blocked on purpose
  step("somebody who paid is not told that nothing was charged, and an old link does not say that a plan runs")

  assert.equal(sumup.charges.filter((c) => c.amount === c.back.reduce((a, b) => a + b, 0)).length, sumup.charges.length, "every purchase of this test went back in full")

  // A renewal is declined: every page says what is due and when.
  await order(dora, "month", "dora@example.org"); await heading(dora, "Save your card"); await save(dora); await heading(dora, "Your plan is active")
  sumup.decline = true; sql("UPDATE contracts SET paid_until = ? WHERE state = 'active' AND email = 'dora@example.org'", Date.now() - 1000); await s.advance(61_000)
  await until("it was declined", () => sql("SELECT failing_since f FROM contracts WHERE state = 'active' AND email = 'dora@example.org'")[0].f)
  await dora.goto(`${site}/account`); await dora.getByText("We then charge it at once").waitFor(); await shot(dora, "account-declined")
  await dora.getByRole("button", { name: "Cancel subscription" }).click(); await dora.getByRole("dialog").getByText("ends at once. You owe nothing").waitFor(); await shot(dora, "account-declined-cancel"); await dora.getByRole("dialog").getByRole("button", { name: "Keep subscription" }).click()
  await dora.getByRole("link", { name: "Use another card" }).click(); await dora.getByText("we charge the €1 that is due to it").waitFor(); await shot(dora, "card-due"); assert.doesNotMatch(await dora.locator("#app").innerText(), /Nothing is charged/); sumup.decline = false
  await dora.getByRole("button", { name: "Enter another card" }).click(); await dora.getByText("Right after it, we charge the €1 that is due").waitFor(); const had = sumup.charges.length; await save(dora); await heading(dora, "Your new card is saved"); await dora.getByText("We are charging the €1 that is due").waitFor(); await until("charged", () => sumup.charges.length === had + 1)
  step("after a declined renewal, the pages say that a new card is charged at once")

  // Commercial use in place of the subscription, and later in front of lifetime
  const mine = dora.locator(".plan"), sum = () => dora.locator(".sum").innerText(), pick = async () => { await dora.getByLabel("Country where you live").selectOption("DE"); await dora.getByRole("button", { name: "Order with obligation to pay" }).click() }
  const takeBack = async () => { await dora.goto(`${site}/account`); await dora.getByRole("button", { name: /Withdraw and/ }).click(); await dora.getByRole("dialog").getByRole("button", { name: "Confirm withdrawal" }).click(); await dora.getByText("You have withdrawn").waitFor() }
  await dora.goto(`${site}/pricing`); await dora.getByText("€19 for the first year").waitFor(); await dora.getByText("After the first year it is €20 a year").waitFor(); await dora.getByText("are for private use").waitFor(); await shot(dora, "pricing-commercial-instead")
  await dora.getByRole("link", { name: "Choose commercial" }).click(); await heading(dora, "Order a plan"); assert.match(await sum(), /€19 now, then €20 a year[\s\S]*You may sell what you make here[\s\S]*every year until you cancel[\s\S]*€1 of €20[\s\S]*Your subscription so far ends[\s\S]*another year for €20/); await shot(dora, "checkout-commercial")
  await pick(); await heading(dora, "Save your card"); await dora.getByText("we charge the first €19").waitFor(); await save(dora); await heading(dora, "Your plan is active"); await dora.getByText("You may now sell what you make here").waitFor(); assert.equal(sumup.charges.at(-1)!.amount, 1900)
  await dora.goto(`${site}/account`); await until("the plan", async () => /Yearly subscription for commercial use, €20 a year[\s\S]*Next charge\s*€20 on/.test(await mine.innerText())); assert.equal(await mine.getByRole("link", { name: /Buy lifetime|Add commercial/ }).count(), 0); await shot(dora, "account-commercial")
  await dora.goto(`${site}/checkout?plan=lifetime`); await dora.getByText("includes what the other plans give").waitFor()
  await takeBack(); await dora.goto(`${site}/checkout?plan=lifetime`); await pick(); await heading(dora, "Pay"); await dora.getByRole("button", { name: "Pay", exact: true }).click(); await heading(dora, "Your plan is active")
  await dora.goto(`${site}/pricing`); await dora.getByText("You can add this to lifetime after").waitFor(); assert.equal(await dora.getByRole("link", { name: "Choose commercial" }).count(), 0); await dora.goto(`${site}/checkout?plan=commercial`); await dora.getByText("You can still withdraw from lifetime").waitFor()
  sql("UPDATE contracts SET started_at = started_at - ? WHERE plan = 'lifetime' AND state = 'active'", 20 * DAY)
  await dora.goto(`${site}/account`); await mine.getByRole("link", { name: "Add commercial use for €20 a year" }).click(); await until("lifetime waits", async () => /€20 a year[\s\S]*Your lifetime plan waits/.test(await sum())); await pick(); await heading(dora, "Save your card"); await save(dora); await heading(dora, "Your plan is active")
  await dora.goto(`${site}/account`); await until("lifetime is still there", async () => /Your other plans[\s\S]*Lifetime, €25 once[\s\S]*It waits/.test(await mine.innerText())); await shot(dora, "account-commercial-lifetime")
  await dora.getByRole("button", { name: "Cancel subscription" }).click(); await dora.getByRole("dialog").getByText("Your lifetime plan then goes on").waitFor(); assert.doesNotMatch(await dora.getByRole("dialog").innerText(), /read-only/); await shot(dora, "account-commercial-cancel"); await dora.getByRole("dialog").getByRole("button", { name: "Keep subscription" }).click()
  await takeBack(); await until("lifetime is back", async () => /Lifetime[\s\S]*Nothing renews/.test(await mine.innerText()))
  await dora.goto(`${site}/terms#commercial`); await until("the terms open at the right place", () => dora.evaluate(() => Math.abs(document.getElementById("commercial")!.getBoundingClientRect().top) < 40)); await shot(dora, "terms-commercial")
  assert.deepEqual(errors, [])
  step("commercial use takes the place of a subscription, and lifetime waits behind it")
  assert.doesNotMatch(s.log.join(""), /@example|sup_sk|failed, will try/)
} catch (e) {
  for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) { console.error(i, p.url(), (await p.locator("body").innerText().catch(() => "")).slice(0, 500)); }
  console.error(errors, s.log.join("").slice(-1500))
  throw e
} finally { await browser.close(); await s.stop(); await Promise.all([github.close(), sumup.close(), smtp.close()]) }
