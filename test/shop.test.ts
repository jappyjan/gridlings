// Paid plans over HTTP, with a real server: what is there when nothing is sold, who may do what, and what the webhook can(not) do.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after, before, test } from "node:test"
import { SHOP } from "../shared/lang/shop.ts"
import { LANGS, sayIn, type Lang, type Said } from "../shared/say.ts"
import { FILE } from "../server/database.ts"
import { TEXTS as PUBLIC } from "../server/pages.ts"
import { until } from "./harness.ts"
import { startNinja, TOKEN } from "./ninja.ts"
import { pdfText } from "./pdf.ts"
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
  // The page of the buyer's bank opens in a frame, and can be anywhere. Scripts still come from SumUp only.
  assert.match(await rules("/checkout"), /frame-src 'self' https: /); assert.doesNotMatch(await rules("/checkout"), /script-src[^;]* https: /); assert.doesNotMatch(await rules("/"), /https:/)
  for (const p of ["/", "/pricing", "/terms", "/cancel", "/withdraw", "/account"]) assert.ok(!(await rules(p)).includes(sumup.url), p)
  assert.deepEqual((await b.go("GET", "/api/site")).body.shop, { prices: { month: 100, year: 1000, lifetime: 2500, commercial: 2000 } })
  // Back to the chosen plan after signing in, and nowhere else
  assert.equal((await b.leave("/checkout?plan=year")).pathname, "/login/oauth/authorize")
  for (const back of ["/checkout?plan=week", "/checkout?order=a&x=//evil.example", "/checkout?plan=year&x=1"]) assert.equal((await b.go("GET", `/auth/github?back=${encodeURIComponent(back)}`)).status, 400, back)
}))

test("the pages about plans speak the language of the person, are not for search engines, and are sent compressed", async () => withShop(async (s) => {
  const get = (p: string, lang: Lang) => fetch(s.url + p, { headers: { "accept-language": lang, "accept-encoding": "br" } }), map = await (await fetch(s.url + "/sitemap.xml")).text()
  for (const lang of LANGS) for (const p of PAGES) {
    const r = await get(p, lang), text = await r.text(); assert.equal(r.status, 200, p); assert.equal(r.headers.get("content-encoding"), "br", p)
    assert.match(text, new RegExp(`<html lang="${lang}"`), p); assert.match(r.headers.get("x-robots-tag") ?? "", /noindex/, p); assert.doesNotMatch(text, /rel="(canonical|alternate)"/, p); assert.ok(!map.includes(p), p)
    assert.match(r.headers.get("cache-control")!, /no-(cache|store)/, p)
  }
  for (const lang of LANGS) { const start = await (await get(lang === "en" ? "/" : `/${lang}`, lang)).text(); for (const p of ["/pricing", "/terms", "/cancel", "/withdraw"]) assert.match(start, new RegExp(`href="${p}"`), `${lang} ${p}`) }
  for (const p of ["/de/pricing", "/fr/terms"]) assert.equal((await get(p, "en")).status, 404, p)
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
  const asked = sumup.asked.length
  for (const body of [hint, { ...hint, status: "PAID" }, { ...hint, id: "x" }, { id: 5 }, "{", "", "x".repeat(9000)]) assert.equal((await hook(body)).status, 204)
  await new Promise((r) => setTimeout(r, 1200)); assert.equal(await plan(), undefined); assert.ok(sumup.asked.length > asked, "it did look")
  // The wrong amount, currency, merchant or order is no payment for this one.
  for (const wrong of [{ status: "PAID", amount: 1 }, { status: "PAID", currency: "HUF" }, { status: "PAID", merchant_code: "OTHER" }, { status: "PAID", checkout_reference: "GL-X" }] as const) { sumup.wrong = wrong; await hook(hint); await new Promise((r) => setTimeout(r, 1100)); assert.equal(await plan(), undefined, JSON.stringify(wrong)) }
  sumup.wrong = {}
  // Paid, and the page was closed: the hint is enough.
  sumup.pay(o.form.checkout); await hook(hint); await until("the plan", plan)
}))

test("nobody sees or changes the plan of somebody else", async () => withShop(async (s) => {
  const anna = await new Browser(s).signIn(1), eve = await new Browser(s).signIn(2), id = await buy(anna), { contract } = (await anna.go("GET", "/api/plan")).body, n = contract.payments[0].id
  const receipt = await anna.go("GET", `/api/plan/receipt/${n}`); assert.equal(receipt.headers.get("content-type"), "application/pdf"); assert.equal(receipt.headers.get("content-disposition"), `attachment; filename="gridlings-receipt-${id}-F1-1.pdf"`)
  const pdf = async (path: string) => pdfText(Buffer.from(await (await fetch(`${s.url}/api/plan/${path}`, { headers: { cookie: anna.cookie } })).arrayBuffer())).join("\n")
  assert.match(await pdf(`receipt/${n}`), new RegExp(`Receipt[\\s\\S]*${id}[\\s\\S]*€25\\.00[\\s\\S]*§\\s19 UStG`)); assert.match(await pdf(`contract/${id}`), /Right of withdrawal[\s\S]*Form for withdrawal/)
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

test("a subscription is cancelled over HTTP, and in a renewed year ended at once with money back", async () => withShop(async (s) => {
  const b = await new Browser(s).signIn(1), o = (await order(b, "year", 1000)).body; sumup.pay(o.form.checkout, { save: true })
  await until("active", async () => (await b.go("POST", `/api/orders/${o.id}/check`)).body.state === "active")
  assert.equal((await b.go("POST", "/api/plan/end-now", {})).status, 409)
  const { next } = (await b.go("GET", "/api/plan")).body.contract, r = await b.go("POST", "/api/plan/cancel", {}); assert.equal(r.status, 200); assert.equal(r.body.endsAt, next.at)
  const { contract } = (await b.go("GET", "/api/plan")).body; assert.equal(contract.endsAt, next.at); assert.equal((await b.go("GET", "/api/site")).body.account.unlimited, true); assert.equal(sumup.charges.at(-1)!.back.length, 0)
  const db = new DatabaseSync(join(s.data, "gridlings.db"), { timeout: 5000 }); db.exec("UPDATE contracts SET period = 2; UPDATE payments SET period = 2 WHERE kind = 'first'"); db.close()
  const end = await b.go("POST", "/api/plan/end-now", {}); assert.deepEqual(end.body, { refund: 1000 }); assert.equal((await b.go("GET", "/api/plan")).body.contract, undefined); await until("the refund", () => sumup.charges.at(-1)!.back[0] === 1000)
}))

test("orders and mail to strangers have a limit", async () => withShop(async (s) => {
  const b = await new Browser(s).signIn(1), seen: number[] = []; for (let i = 0; i < 14; i++) seen.push((await order(b, "lifetime", 1)).status)
  assert.ok(seen.slice(0, 12).every((c) => c === 409)); assert.equal(seen[13], 429)
  for (let i = 0; i < 4; i++) assert.equal((await new Browser(s).go("POST", "/api/withdraw", { name: "A", contract: "GL-AAAAA-BBBBB", email: "stranger@example.net" })).status, 200)
  const about = (to: string) => smtp.mails.filter((m) => m.to === to && (to !== "owner@example.org" || m.text.includes("stranger@example.net"))).length
  await until("the mails to the owner", () => about("owner@example.org") === 4); assert.equal(about("stranger@example.net"), 2)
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

test("what the server refuses can be read in every language, and no answer about a plan is stored", async () => withShop(async (s) => {
  const b = await new Browser(s).signIn(1), no = [
    await order(b, "lifetime", 100), await order(b, "x"), await order(b, "lifetime", 2500, "nobody"), await b.go("POST", "/api/orders", { plan: "year", amount: 1000, country: "US", email: MAIL }), await b.go("POST", "/api/orders/GL-AAAAA-BBBBB/check"),
    await b.go("POST", "/api/plan/cancel", {}), await b.go("POST", "/api/plan/end-now", {}), await b.go("POST", "/api/withdraw", {}), await b.go("POST", "/api/cancel", { type: "cause", contract: "GL-A", email: MAIL }), await b.go("GET", "/api/plan/receipt/7"),
  ]
  for (const r of no) {
    const { error, say } = r.body as { error: string; say: Said }; assert.ok(r.status >= 400 && say, JSON.stringify(r.body)); assert.equal(sayIn("en", say), error)
    assert.equal(new Set(LANGS.map((l) => sayIn(l, say))).size, 4, error); assert.ok(LANGS.every((l) => say[0] in SHOP[l] || !say[0].startsWith("shopNo.")))
  }
  await buy(b); for (const p of ["/api/plan", "/api/site"]) assert.match((await b.go("GET", p)).headers.get("cache-control") ?? "", /no-store/, p)
}))
test("downloads: what was agreed and not today's terms, refunds, paid twice, and nothing for what was not paid", async () => {
  const sumup = await startSumUp(), smtp = await startSmtp(), env = selling(sumup.url, smtp.url)
  try {
    await withServer(async (s) => {
      const b = await new Browser(s).signIn(1), order = async (plan: string, amount: number) => (await b.go("POST", "/api/orders", { plan, amount, country: "DE", email: MAIL })).body
      const text = async (b: Browser, path: string) => { const r = await fetch(`${b.s.url}/api/plan/${path}`, { headers: { cookie: b.cookie } }); return { status: r.status, text: r.ok ? pdfText(Buffer.from(await r.arrayBuffer())).join("\n") : "" } }
      const late = await order("lifetime", 2500), o = await order("lifetime", 2500); sumup.pay(o.form.checkout); await until("active", async () => (await b.go("POST", `/api/orders/${o.id}/check`)).body.state === "active")
      const before = (await text(b, `contract/${o.id}`)).text; assert.match(before, /Test Operator/)
      const db = () => new DatabaseSync(join(s.data, FILE), { timeout: 5000 }), d = db(), id = d.prepare("SELECT id FROM payments WHERE contract = ?").get(o.id)!.id
      assert.equal((await text(b, `receipt/${d.prepare("SELECT id FROM payments WHERE contract = ?").get(late.id)!.id}`)).status, 404, "never paid"); assert.equal((await text(b, `contract/${late.id}`)).status, 404, "never agreed")
      d.exec(`UPDATE payments SET state = 'extra', paid_at = 5, tx = 't' WHERE contract = '${late.id}'`); assert.equal((await text(b, `receipt/${d.prepare("SELECT id FROM payments WHERE contract = ?").get(late.id)!.id}`)).status, 200, "paid twice"); d.close()
      assert.equal((await b.go("POST", "/api/plan/withdraw", { contract: o.id })).status, 200); await until("the refund", async () => /\nRefunded on .*\n€25\.00/.test((await text(b, `receipt/${id}`)).text))
      await withServer(async (now) => { const c = new Browser(now); c.jar = b.jar; assert.equal((await text(c, `contract/${o.id}`)).text, before) }, { ...env, OPERATOR_NAME: "Somebody Else", FREE_DAYS: "7", PRICE_LIFETIME: "99" }, s.data)
    }, env)
  } finally { await sumup.close(); await smtp.close() }
})

test("the pages know of copies in the bookkeeping, also after that was switched off", async () => {
  const n = await startNinja()
  try {
    await withShop(async (s) => {
      const b = await new Browser(s).signIn(1), says = async (at: typeof s) => (await new Browser(at).go("GET", "/api/site")).body.shop.copied
      await buy(b); assert.equal(await says(s), undefined)
      await withServer(async (on) => { assert.equal(await says(on), true); await until("the copy", () => n.payments.length === 1) }, { ...selling(sumup.url, smtp.url), INVOICE_NINJA_URL: n.url, INVOICE_NINJA_TOKEN: TOKEN }, s.data)
      await withServer(async (off) => assert.equal(await says(off), true), selling(sumup.url, smtp.url), s.data)
    })
  } finally { await n.close() }
})

test("a contract is downloaded in its own language whatever the browser speaks, and no PDF is stored", async () => withShop(async (s) => {
  const b = await new Browser(s).signIn(1), o = (await b.go("POST", "/api/orders", { plan: "lifetime", amount: 2500, country: "DE", email: MAIL, lang: "de" })).body; sumup.pay(o.form.checkout)
  await until("active", async () => (await b.go("POST", `/api/orders/${o.id}/check`)).body.state === "active")
  const { payments } = (await b.go("GET", "/api/plan")).body.contract
  for (const [path, title] of [[`contract/${o.id}`, "Vertrag"], [`receipt/${payments[0].id}`, "Beleg"]] as const) {
    const r = await fetch(`${s.url}/api/plan/${path}`, { headers: { cookie: b.cookie, "accept-language": "fr" } }), text = pdfText(Buffer.from(await r.arrayBuffer())).join("\n")
    assert.ok(text.startsWith(`Gridlings\n${title}`), text.slice(0, 80)); assert.match(r.headers.get("cache-control") ?? "", /no-store/)
  }
}))

test("what a page may load is exactly this", async () => withShop(async (s) => {
  const rules = async (p: string) => (await fetch(s.url + p)).headers.get("content-security-policy"), from = new URL(sumup.url).origin
  const usual = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-ancestors 'self'"
  for (const p of ["/", "/de", "/fr/guides/pixel-art-to-3d-print", "/pricing", "/account", "/nothing"]) assert.equal(await rules(p), usual, p)
  const pay = Object.fromEntries((await rules("/checkout"))!.split("; ").map((r) => { const [name, ...what] = r.split(" "); return [name!, what] }))
  for (const name of ["script-src", "connect-src"]) assert.deepEqual(pay[name], ["'self'", from], name)
  assert.deepEqual(pay["frame-ancestors"], ["'self'"]); assert.deepEqual(pay["default-src"], ["'self'"])
}))

test("the start page says what is free, and names prices only while something is sold", async () => {
  const start = async (url: string, lang: Lang) => (await (await fetch(url + (lang === "en" ? "/" : `/${lang}`))).text()).replace(/&#39;|&#x27;/g, "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&")
  const price = { en: ["€1", "€20"], de: ["1\u00a0€", "20\u00a0€"], fr: ["1\u00a0€", "20\u00a0€"], es: ["1\u00a0€", "20\u00a0€"] }
  await withShop(async (s) => { for (const lang of LANGS) {
    const text = await start(s.url, lang), costs = /<p class="storage">(.*?)<\/p>/s.exec(text)?.[1] ?? ""
    assert.ok(text.includes(PUBLIC[lang].free.title) && text.includes(PUBLIC[lang].free.says), lang); assert.ok(costs.includes(PUBLIC[lang].free.storagePrivate), `${lang}: ${costs}`)
    for (const p of price[lang]) assert.ok(costs.includes(p), `${lang} ${p}: ${costs}`); assert.match(costs, /href="\/pricing"/); assert.doesNotMatch(costs, /[{}\[\]]|undefined/)
  } })
  await withServer(async (s) => { for (const lang of LANGS) { const text = await start(s.url, lang); assert.ok(text.includes(PUBLIC[lang].free.says), lang); assert.doesNotMatch(text, /class="storage"|\/pricing|€/, lang) } })
})
