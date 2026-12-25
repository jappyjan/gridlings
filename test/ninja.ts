// A stand-in for Invoice Ninja, on this computer. It does what v5.13.49 does according to its source: numbers are unique, a draft that gets
// its whole amount as a payment is paid, also a negative one, and its own way to refund opens the invoice again.
import { createServer } from "node:http"

export const TOKEN = "ninja-secret-token"
type Client = { id: string; number: string; name: string; contacts: unknown[]; is_deleted: boolean }
export type Invoice = { id: string; number: string; client_id: string; date: string; amount: number; balance: number; status_id: string; is_deleted: boolean; public_notes: string; line_items: { notes: string; cost: number; quantity: number; product_key: string }[] }
export type Payment = { id: string; number: string; client_id: string; date: string; amount: number; applied: number; is_deleted: boolean; transaction_reference: string; idempotency_key: string }

export async function startNinja(port = 0) {
  const s = {
    url: "", clients: [] as Client[], invoices: [] as Invoice[], payments: [] as Payment[], asked: [] as string[], sent: [] as string[], mails: 0,
    down: false, slow: 0, token: TOKEN, /** done, but the answer never arrives */ lose: null as RegExp | null, /** says no to this number */ refuse: "", /** has a problem of its own with this number */ breaks: "",
    during: null as null | (() => unknown),
    /** What would look unpaid, or could remind somebody */
    get open() { return s.invoices.filter((i) => !i.is_deleted && (i.status_id !== "4" || i.balance !== 0)) },
    close: () => { http.closeAllConnections(); return new Promise((ok) => http.close(ok)) },
  }
  let last = 0
  const http = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x"), path = url.pathname, does = `${req.method} ${path}`
    let text = ""
    for await (const c of req) text += c
    s.asked.push(does); s.sent.push(req.url! + text)
    const json = (status: number, v: unknown) => { if (s.lose?.test(does)) { s.lose = null; return void res.destroy() } res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v)) }
    const no = (...fields: string[]) => json(422, { message: `The given data was invalid. ${text}`, errors: Object.fromEntries(fields.map((f) => [f, ["wrong"]])) })
    if (s.during) { const job = s.during; s.during = null; await job() }
    if (s.slow) await new Promise((r) => setTimeout(r, s.slow))
    if (s.down) return json(503, { message: "down" })
    if (req.headers["x-api-token"] !== s.token) return json(403, { message: "Invalid token" })
    const what = /^\/api\/v1\/(clients|invoices|payments)$/.exec(path)?.[1] as "clients" | "invoices" | "payments" | undefined
    if (!what) return json(404, { message: "No such page" })
    // Deleted and archived ones are listed, too.
    if (req.method === "GET") { const n = url.searchParams.get("number"); return json(200, { data: (s[what] as { number: string }[]).filter((x) => !n || x.number === n) }) }
    const b = JSON.parse(text), id = `x${++last}`
    if (s.breaks && b.number === s.breaks) return json(500, { message: "Server Error" })
    if (s.refuse && b.number === s.refuse) return no("number")
    if ((s[what] as { number: string }[]).some((x) => x.number === b.number)) return no("number")
    if (what === "clients") { const c = { id, number: b.number, name: b.name, contacts: b.contacts, is_deleted: false }; s.clients.push(c); return json(200, { data: c }) }
    if (!s.clients.some((c) => c.id === b.client_id && !c.is_deleted)) return no("client_id")
    if (!/^\d{4}-\d\d-\d\d$/.test(b.date)) return no("date")
    if (what === "invoices") {
      const amount = Math.round(b.line_items.reduce((n: number, l: { cost: number; quantity: number }) => n + l.cost * l.quantity, 0) * 100) / 100
      const i: Invoice = { id, number: b.number, client_id: b.client_id, date: b.date, amount, balance: 0, status_id: "1", is_deleted: false, public_notes: b.public_notes, line_items: b.line_items }
      s.invoices.push(i); return json(200, { data: i })
    }
    if (b.idempotency_key.length > 64 || s.payments.some((p) => p.idempotency_key === b.idempotency_key)) return no("idempotency_key")
    const [line] = b.invoices, i = s.invoices.find((x) => x.id === line.invoice_id)
    // Only a draft can be paid with a negative amount.
    if (!i || i.is_deleted || i.status_id === "4" || (i.status_id !== "1" && i.balance <= 0) || line.amount > i.amount || b.amount < line.amount) return no("invoices")
    if (b.email_receipt !== false) s.mails++
    i.balance = Math.round(((i.status_id === "1" ? i.amount : i.balance) - line.amount) * 100) / 100; i.status_id = i.balance ? "3" : "4"
    const p: Payment = { id, number: b.number, client_id: b.client_id, date: b.date, amount: b.amount, applied: line.amount, is_deleted: false, transaction_reference: b.transaction_reference, idempotency_key: b.idempotency_key }
    s.payments.push(p); json(200, { data: p })
  })
  await new Promise<void>((ok) => http.listen(port, "127.0.0.1", ok))
  s.url = `http://127.0.0.1:${(http.address() as { port: number }).port}`
  return s
}
export type FakeNinja = Awaited<ReturnType<typeof startNinja>>
