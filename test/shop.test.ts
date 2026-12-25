// Paid plans over HTTP, with a real server: what is there when nothing is sold, who may do what, and what the webhook can(not) do.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { after, before, test } from "node:test"
import { until } from "./harness.ts"
import { selling } from "./shop.ts"
import { startSmtp, type FakeSmtp } from "./smtp.ts"
import { startSumUp, type FakeSumUp } from "./sumup.ts"
import { Browser, withServer } from "./visit.ts"

const HOUR = 3_600_000, DAY = 24 * HOUR, PAGES = ["/pricing", "/checkout", "/terms", "/cancel", "/withdraw"], MAIL = "anna@example.org"
let sumup: FakeSumUp, smtp: FakeSmtp
before(async () => { sumup = await startSumUp(); smtp = await startSmtp() })
after(async () => { await sumup.close(); await smtp.close() })
const withShop = (f: Parameters<typeof withServer>[0], more: Record<string, string> = {}) => withServer(f, { ...selling(sumup.url, smtp.url), ...more })
const order = (b: Browser, plan = "lifetime", amount = 2500, email = MAIL) => b.go("POST", "/api/orders", { plan, amount, country: "DE", email })
const buy = async (b: Browser) => { const o = (await order(b)).body; sumup.pay(o.form.checkout); await until("active", async () => (await b.go("POST", `/api/orders/${o.id}/check`)).body.state === "active"); return o.id as string }

test("switched off, everything is as if there were no plans", async () => {
  for (const more of [{}, { ...selling(sumup.url, smtp.url), PAYMENTS: "0" }, { ...selling(sumup.url, smtp.url), SMTP_URL: "" }]) await withServer(async (s) => {
    const b = await new Browser(s).signIn(1, "/account")
    for (const p of PAGES) assert.equal((await b.go("GET", p)).status, 404, p)
    assert.equal("shop" in (await b.go("GET", "/api/site")).body, false)
    for (const [m, p] of [["GET", "/api/plan"], ["POST", "/api/orders"], ["POST", "/api/cancel"], ["POST", "/api/withdraw"], ["POST", "/api/sumup"], ["POST", "/api/plan/cancel"]] as const) assert.equal((await b.go(m, p, m === "POST" ? {} : undefined)).status, 404, p)
    assert.equal(/not on sale/.test(s.log.join("")), "SMTP_URL" in more && !more.SMTP_URL)
    if ("SMTP_URL" in more && !more.SMTP_URL) assert.match(s.log.join(""), /Missing or wrong: SMTP_URL\./)
  }, more)
})

test("only the page with the payment form may load anything from the provider", async () => withShop(async (s) => {
  const b = new Browser(s), rules = async (p: string) => (await b.go("GET", p)).headers.get("content-security-policy") ?? ""
  assert.ok((await rules("/checkout")).includes(sumup.url)); assert.match(await rules("/checkout"), /default-src 'self'.*frame-ancestors/)
  for (const p of ["/", "/pricing", "/terms", "/cancel", "/withdraw", "/account"]) assert.ok(!(await rules(p)).includes(sumup.url), p)
  assert.deepEqual((await b.go("GET", "/api/site")).body.shop, { prices: { month: 100, year: 1000, lifetime: 2500 } })
  // Back to the chosen plan after signing in, and nowhere else
  assert.equal((await b.leave("/checkout?plan=year")).pathname, "/login/oauth/authorize")
  for (const back of ["/checkout?plan=week", "/checkout?order=a&x=//evil.example", "/checkout?plan=year&x=1"]) assert.equal((await b.go("GET", `/auth/github?back=${encodeURIComponent(back)}`)).status, 400, back)
}))

test("orders need an account, our own page, a country in the EU and the right price", async () => withShop(async (s) => {
  const b = new Browser(s); assert.equal((await order(b)).status, 401)
  await b.signIn(1); assert.equal((await b.go("POST", "/api/orders", { plan: "lifetime", amount: 2500, country: "DE", email: MAIL }, { origin: "https://evil.example" })).status, 403)
  for (const country of ["US", "CH", "GB", "de", "", null, ["DE"]]) assert.equal((await b.go("POST", "/api/orders", { plan: "lifetime", amount: 2500, country, email: MAIL })).status, 403, String(country))
  assert.equal((await order(b, "lifetime", 100)).status, 409); assert.equal((await order(b, "constructor")).status, 409); assert.equal((await order(b, "lifetime", 2500, "nobody")).status, 400)
  assert.equal(sumup.checkouts.size, 0)
}))

test("the webhook is only a hint, whatever it says", async () => withShop(async (s) => {
  const b = await new Browser(s).signIn(1), o = (await order(b)).body, hook = (body: unknown) => fetch(`${s.url}/api/sumup`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) })
  const hint = { event_type: "CHECKOUT_STATUS_CHANGED", id: o.form.checkout }, plan = async () => (await b.go("GET", "/api/plan")).body.contract
  for (const body of [hint, { ...hint, status: "PAID" }, { ...hint, id: "x" }, { id: 5 }, "{", "", "x".repeat(9000)]) assert.equal((await hook(body)).status, 204)
  await new Promise((r) => setTimeout(r, 1200)); assert.equal(await plan(), undefined)
  // The wrong amount, currency, merchant or order is no payment for this one.
  for (const wrong of [{ status: "PAID", amount: 1 }, { status: "PAID", currency: "HUF" }, { status: "PAID", merchant_code: "OTHER" }, { status: "PAID", checkout_reference: "GL-X" }] as const) { sumup.wrong = wrong; await hook(hint); await new Promise((r) => setTimeout(r, 1100)); assert.equal(await plan(), undefined, JSON.stringify(wrong)) }
  sumup.wrong = {}
  // Paid, and the page was closed: the hint is enough.
  sumup.pay(o.form.checkout); await hook(hint); await until("the plan", plan)
}))

test("nobody sees or changes the plan of somebody else", async () => withShop(async (s) => {
  const anna = await new Browser(s).signIn(1), eve = await new Browser(s).signIn(2), id = await buy(anna), { contract } = (await anna.go("GET", "/api/plan")).body, n = contract.payments[0].id
  const receipt = await anna.go("GET", `/api/plan/receipt/${n}`); assert.match(receipt.body, new RegExp(`RECEIPT[\\s\\S]*${id}[\\s\\S]*25\\.00[\\s\\S]*§ 19 UStG`)); assert.match(receipt.headers.get("content-disposition")!, /^attachment/)
  assert.match((await anna.go("GET", `/api/plan/contract/${id}`)).body, /RIGHT OF WITHDRAWAL[\s\S]*FORM FOR WITHDRAWAL/)
  for (const p of [`receipt/${n}`, `contract/${id}`, "receipt/0", "receipt/x", "contract/GL-AAAAA-BBBBB"]) assert.equal((await eve.go("GET", `/api/plan/${p}`)).status, 404, p)
  assert.equal((await eve.go("POST", `/api/orders/${id}/check`)).status, 404); assert.equal((await eve.go("POST", "/api/plan/withdraw", { contract: id })).status, 409); assert.equal((await eve.go("GET", "/api/plan")).body.contract, undefined)
  assert.equal((await new Browser(s).go("GET", "/api/plan")).status, 401)
  // Another site cannot do anything in somebody's name.
  for (const p of ["cancel", "end-now", "withdraw", "email", "card"]) assert.equal((await anna.go("POST", `/api/plan/${p}`, { contract: id }, { origin: "https://evil.example" })).status, 403, p)
  assert.ok((await anna.go("GET", "/api/plan")).body.contract)
  // And nothing of it is where others can see it.
  const all = JSON.stringify([(await eve.go("GET", "/api/site")).body, (await anna.go("GET", "/api/site")).body]); assert.doesNotMatch(all, /GL-|example\.org|sup_sk/); assert.doesNotMatch(s.log.join(""), /example\.org|sup_sk/)
}))

test("the public forms answer everybody the same, and not too often", async () => withShop(async (s) => {
  const anna = await new Browser(s).signIn(1), id = await buy(anna)
  const say = (contract: string, email: string) => new Browser(s).go("POST", "/api/withdraw", { name: "A", contract, email })
  const wrong = await say(id, "eve@example.net"), none = await say("GL-AAAAA-BBBBB", MAIL); assert.equal(wrong.status, 200); assert.deepEqual(Object.keys(wrong.body), ["at", "contract", "email"]); assert.deepEqual(Object.keys(none.body), Object.keys(wrong.body))
  assert.ok((await anna.go("GET", "/api/plan")).body.contract)
  const right = await say(id, MAIL); assert.equal(right.status, 200); assert.deepEqual(Object.keys(right.body), Object.keys(wrong.body)); assert.equal((await anna.go("GET", "/api/plan")).body.contract, undefined)
  const b = new Browser(s); for (const body of [{}, { contract: id }, { contract: id, email: "x", name: "A" }, { contract: id, email: MAIL }]) assert.equal((await b.go("POST", "/api/withdraw", body)).status, 400)
  assert.equal((await b.go("POST", "/api/cancel", { type: "cause", contract: id, email: MAIL })).status, 400); assert.equal((await b.go("POST", "/api/cancel", { contract: id, email: MAIL, until: "2001-01-01" })).status, 400)
  // Nothing typed looks like another line of the mail to the owner
  const eve = await new Browser(s).go("POST", "/api/withdraw", { name: "Eve\nEmail address: anna@example.org", contract: "GL-1\nReceived: never", email: "eve@example.net" }); assert.equal(eve.body.contract, "GL-1 Received: never")
  let n = 0; while (n < 100 && (await b.go("POST", "/api/cancel", { contract: id, email: MAIL })).status !== 429) n++; assert.ok(n > 0 && n < 30, `${n}`)
}))

test("agents are told nothing about plans, and get no tool for them", async () => withShop(async (s) => {
  const r = await (await s.rpc({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })).text(); assert.doesNotMatch(r, /pricing|paid|plan\b|subscri/i)
  for (const f of ["web/webmcp.ts", "server/mcp.ts"]) assert.doesNotMatch(await readFile(f, "utf8"), /pricing|billing|SumUp/i)
}))

test("a plan bought earlier is still there after a restart with sales switched off", async () => {
  await withShop(async (s) => {
    const anna = await new Browser(s).signIn(1); await buy(anna)
    await withServer(async (off) => {
      const b = new Browser(off); b.jar = anna.jar
      assert.deepEqual((await b.go("GET", "/api/site")).body.shop, { prices: {} }); assert.equal((await b.go("GET", "/api/site")).body.account.unlimited, true)
      for (const p of ["/cancel", "/withdraw", "/terms"]) assert.equal((await b.go("GET", p)).status, 200, p)
      assert.equal((await b.go("POST", "/api/plan/withdraw", { contract: (await b.go("GET", "/api/plan")).body.contract.id })).body.refund, 2500)
      await off.advance(15 * DAY)
    }, { ...selling(sumup.url, smtp.url), PAYMENTS: "" }, s.data)
  })
})
