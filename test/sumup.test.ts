// How we talk to SumUp: what counts as an answer, and that a connection that breaks takes only its own request with it.
import assert from "node:assert/strict"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { test } from "node:test"
import { SumUp } from "../server/sumup.ts"
import { Refused, Unsure } from "../server/till.ts"

const paid = { id: "c1", checkout_reference: "GL-1", amount: 20, currency: "EUR", merchant_code: "M1", status: "PAID", transaction_id: "t1" }
async function talk(answer: (req: IncomingMessage, res: ServerResponse) => unknown, f: (s: SumUp) => Promise<unknown>) {
  const server = createServer(answer); await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok))
  const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try { await f(new SumUp({ key: "sup_sk_secret", merchant: "M1", api, script: `${api}/sdk.js` })) } finally { server.closeAllConnections(); await new Promise((ok) => server.close(ok)) }
}
const json = (res: ServerResponse, status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body))

test("each request has a connection of its own, and arrives whole", async () => {
  const seen: { version: string; port?: number; connection?: string; key?: string; body: string }[] = []
  await talk(async (req, res) => {
    let body = ""; for await (const c of req) body += c
    seen.push({ version: req.httpVersion, port: req.socket.remotePort, connection: req.headers.connection, key: req.headers.authorization, body })
    json(res, 200, req.method === "PUT" ? { next_step: { url: "https://bank.example/3ds", method: "POST", payload: { a: 1 } } } : paid)
  }, async (s) => {
    assert.deepEqual(await s.look("c1"), { state: "paid", reference: "GL-1", amount: 2000, currency: "EUR", ours: true, transaction: "t1" })
    assert.deepEqual(await s.charge("c1", "žofia", "card", true), { url: "https://bank.example/3ds", method: "POST", fields: { a: "1" } })
    await s.look("c1")
  })
  assert.equal(new Set(seen.map((r) => r.port)).size, 3)
  for (const r of seen) assert.deepEqual([r.version, r.connection, r.key], ["1.1", "close", "Bearer sup_sk_secret"])
  assert.equal(JSON.parse(seen[1]!.body).customer_id, "žofia")
})

test("only a clear no is a no: anything that breaks, moves or fails leaves it open, and names no secret", async () => {
  const cases: [string, (res: ServerResponse) => unknown, typeof Unsure | typeof Refused][] = [
    ["no answer", (res) => res.destroy(), Unsure],
    ["half an answer", (res) => { res.writeHead(200, { "content-length": 500 }); res.write('{"id":'); setTimeout(() => res.destroy(), 20) }, Unsure],
    ["somewhere else", (res) => res.writeHead(307, { location: "/elsewhere?token=sup_sk_secret" }).end(), Unsure],
    ["broken", (res) => json(res, 502, {}), Unsure], ["too many", (res) => json(res, 429, {}), Unsure], ["no", (res) => json(res, 400, { error_code: "INVALID" }), Refused],
  ]
  for (const [name, how, kind] of cases) {
    let asked = 0
    await talk((req, res) => { asked++; req.resume(); how(res) }, async (s) => {
      await assert.rejects(s.charge("c1", "customer", "card", true), (e: Error) => { assert.ok(e instanceof kind, `${name}: ${e}`); assert.doesNotMatch(e.message, /secret|c1|127/); return true })
    })
    assert.equal(asked, 1, `${name}: a charge is never sent again by itself`)
  }
})
