// A stand-in for SumUp, on this computer: its API and its payment form. It answers like the real one did on 25 December 2026
// (saving a card, charging it, refunds, removing it) and like its documentation says for the rest. No money, no real card.
import { randomUUID } from "node:crypto"
import { createServer } from "node:http"

export const KEY = "sup_sk_test_secret", MERCHANT = "MTEST1"
type Checkout = { id: string; checkout_reference: string; amount: number; currency: string; merchant_code: string; status: "PENDING" | "PAID" | "FAILED" | "EXPIRED"; purpose: string; customer_id?: string; valid_until?: string; redirect_url?: string; return_url?: string; token?: string; tx?: string }

export async function startSumUp(port = 0) {
  const checkouts = new Map<string, Checkout>(), customers = new Set<string>(), cards = new Map<string, { customer: string; active: boolean }>()
  /** Everything that was really charged, and what went back (in cents) */
  const charges: { id: string; reference: string; amount: number; type: string; back: number[] }[] = [], asked: string[] = []
  /** What goes wrong. lose: it is done, but the answer never arrives. down: nothing is done. */
  const s = {
    url: "", checkouts, customers, cards, charges, asked, down: false, decline: false, bank: false, refuseRefunds: false,
    /** Runs in the middle of a request, once: whatever happens at that very moment */
    during: null as null | { at: RegExp; job: () => unknown }, mandate: "active", /** How a refund shows, and in which of the two lists */ events: "both" as "both" | "detail" | "none", failedRefunds: 0,
    lose: null as RegExp | null, wrong: {} as Partial<Checkout>,
    /** As the form does it once somebody has filled it in */
    pay(checkout: string, how: { save?: boolean; decline?: boolean } = {}) {
      const c = checkouts.get(checkout)!
      if (c.status === "PAID" || c.status === "EXPIRED") return false
      if (how.decline) { c.status = "FAILED"; return false }
      c.status = "PAID"
      if (c.purpose === "SETUP_RECURRING_PAYMENT") { if (how.save) { c.token = randomUUID(); cards.set(c.token, { customer: c.customer_id!, active: true }) } }
      else charge(c, "ECOM")
      return true
    },
    close: () => { http.closeAllConnections(); return new Promise((ok) => http.close(ok)) },
  }
  const charge = (c: Checkout, type: string) => { c.status = "PAID"; c.tx = randomUUID(); charges.push({ id: c.tx, reference: c.checkout_reference, amount: Math.round(c.amount * 100), type, back: [] }) }
  const show = (c: Checkout) => ({
    ...c, token: undefined, tx: undefined, ...s.wrong, ...(c.token && { payment_instrument: { token: c.token }, mandate: { type: "recurrent", status: s.mandate, merchant_code: MERCHANT } }),
    transactions: c.tx ? [{ id: c.tx, transaction_code: "T1", amount: c.amount, currency: c.currency, status: "SUCCESSFUL" }] : [], ...(c.tx && { transaction_id: c.tx }),
  })
  const form = `window.SumUpCard = { mount(o) {
    const box = document.getElementById(o.id), base = IMPORT
    box.innerHTML = '<div lang="en" data-stand-in><p data-locale="' + o.locale + '">Stand-in for SumUp</p><label>Card number <input value="4111 1111 1111 1111"></label><label>Name on card <input value="Anna Example"></label><label><input type="checkbox" id="save"> Save for future payments</label><button type="button" id="pay">Pay</button> <button type="button" id="no">Pay with a card that is declined</button></div>'
    const go = async (decline) => { o.onResponse("sent", {}); const r = await fetch(base + "/form", { method: "POST", body: JSON.stringify({ checkout: o.checkoutId, save: box.querySelector("#save").checked, decline }) }).then((r) => r.json()); o.onResponse(r.ok ? "success" : "fail", r) }
    box.querySelector("#pay").onclick = () => go(false); box.querySelector("#no").onclick = () => go(true); o.onLoad?.()
    return { unmount() { box.replaceChildren() } }
  } }`
  const http = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x"), path = url.pathname, does = `${req.method} ${path}`
    let text = ""
    for await (const c of req) text += c
    const lost = s.lose?.test(does)
    if (lost) s.lose = null
    const json = (status: number, v?: unknown) => lost ? void res.destroy() : void res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*" }).end(v === undefined ? "" : JSON.stringify(v))
    if (path === "/gateway/ecom/card/v2/sdk.js") return void res.writeHead(200, { "content-type": "text/javascript" }).end(form.replace("IMPORT", JSON.stringify(s.url)))
    // Browsers ask first when a test gives them headers of its own.
    if (req.method === "OPTIONS") return void res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }).end()
    if (path === "/form") { const b = JSON.parse(text); return json(200, { ok: s.pay(b.checkout, b) }) }
    if (path === "/bank") return void res.writeHead(200, { "content-type": "text/html" }).end(`<h1>Stand-in for the bank</h1><p><a href="/bank/yes?id=${new URLSearchParams(text).get("id")}">Approve</a></p>`)
    if (path === "/bank/yes") { const c = checkouts.get(url.searchParams.get("id")!)!; charge(c, "ECOM"); return void res.writeHead(302, { location: `${c.redirect_url}&checkout_id=${c.id}` }).end() }
    asked.push(does)
    if (s.during?.at.test(does)) { const { job } = s.during; s.during = null; await job() }
    if (s.down) return json(503, { message: "down" })
    if (req.headers.authorization !== `Bearer ${KEY}`) return json(401, { status: 401, title: "Unauthorized" })
    const body = text ? JSON.parse(text) : {}
    if (does === "POST /v0.1/customers") { const had = customers.has(body.customer_id); customers.add(body.customer_id); return had ? json(409, { error_code: "CUSTOMER_ALREADY_EXISTS" }) : json(201, body) }
    if (does === "POST /v0.1/checkouts") {
      if (!body.checkout_reference || body.checkout_reference.length > 64 || typeof body.amount !== "number" || body.merchant_code !== MERCHANT || (body.purpose && !customers.has(body.customer_id))) return json(400, { error_code: "MISSING" })
      if ([...checkouts.values()].some((c) => c.checkout_reference === body.checkout_reference)) return json(409, { error_code: "DUPLICATED_CHECKOUT" })
      if (Date.parse(body.valid_until) <= Date.now()) return json(400, { error_code: "INVALID", param: "valid_until" })
      const c: Checkout = { purpose: "CHECKOUT", ...body, id: randomUUID(), status: "PENDING" }
      checkouts.set(c.id, c)
      return json(201, show(c))
    }
    if (does === "GET /v0.1/checkouts") return json(200, [...checkouts.values()].filter((c) => c.checkout_reference === url.searchParams.get("checkout_reference")).map(show))
    const c = checkouts.get(/^\/v0\.1\/checkouts\/([^/]+)$/.exec(path)?.[1] ?? "")
    if (c && req.method === "GET") return json(200, show(c))
    if (c && req.method === "DELETE") { if (c.status === "PAID" || c.status === "EXPIRED") return json(409, { error_code: "CHECKOUT_PROCESSED" }); c.status = "EXPIRED"; return json(200, show(c)) }
    if (c && req.method === "PUT") {
      const card = cards.get(body.token)
      if (c.status !== "PENDING") return json(409, { error_code: "CHECKOUT_PROCESSED" })
      if (!card?.active || card.customer !== body.customer_id || c.customer_id !== body.customer_id || body.credentials_on_file?.usage !== "recurring") return json(400, { error_code: "INVALID", param: "token" })
      if (s.bank && body.credentials_on_file?.initiator === "customer") return json(202, { next_step: { url: `${s.url}/bank`, method: "POST", redirect_url: c.redirect_url, mechanism: ["iframe", "browser"], payload: { id: c.id } } })
      if (s.decline) { c.status = "FAILED"; return json(200, show(c)) }
      charge(c, body.credentials_on_file?.initiator === "merchant" ? "RECURRING" : "ECOM")
      return json(200, show(c))
    }
    const refund = /^\/v1\.0\/merchants\/MTEST1\/payments\/([^/]+)\/refunds$/.exec(path)?.[1], paid = charges.find((t) => t.id === (refund ?? url.searchParams.get("id")))
    if (refund && req.method === "POST") {
      if (!paid) return json(404, { title: "Not Found" })
      const left = paid.amount - paid.back.reduce((a, b) => a + b, 0), n = body.amount ?? left
      if (s.refuseRefunds) return json(409, { title: "Conflict" }) // seen on 25 December 2026, right after a payment
      if (!Number.isInteger(n) || n <= 0 || n > left) return json(422, { title: "Unprocessable Entity" })
      paid.back.push(n)
      return json(201, {})
    }
    // It stays SUCCESSFUL. Only the events tell of a refund.
    if (does === "GET /v2.1/merchants/MTEST1/transactions" && paid) {
      const refunds = [...paid.back.map((n) => ({ status: "REFUNDED", amount: n / 100 })), ...Array.from({ length: s.failedRefunds }, () => ({ status: "FAILED", amount: paid.amount / 100 }))]
      return json(200, {
        id: paid.id, amount: paid.amount / 100, status: "SUCCESSFUL",
        ...(s.events === "both" && { events: [{ type: "PAYOUT", status: "PENDING", amount: paid.amount / 100 }, ...refunds.map((r) => ({ type: "REFUND", ...r }))] }),
        ...(s.events !== "none" && { transaction_events: refunds.map((r) => ({ event_type: "REFUND", ...r })) }),
      })
    }
    const card = /^\/v0\.1\/customers\/([^/]+)\/payment-instruments\/([^/]+)$/.exec(path)
    if (card && req.method === "DELETE") { const k = cards.get(card[2]!); if (!k || k.customer !== card[1]) return json(404, { error_code: "NOT_FOUND" }); k.active = false; res.writeHead(204).end(); return }
    json(404, { error_code: "NOT_FOUND" })
  })
  await new Promise<void>((ok) => http.listen(port, "127.0.0.1", ok))
  s.url = `http://127.0.0.1:${(http.address() as { port: number }).port}`
  return s
}
export type FakeSumUp = Awaited<ReturnType<typeof startSumUp>>
