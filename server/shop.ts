// What the pages about paid plans ask for. The prices, the country and who somebody is are checked here and in
// billing.ts, whatever the page showed.
import { cleanEmail, cleanNumber } from "./contracts.ts"
import type { Account } from "./accounts.ts"
import type { Ask } from "./api.ts"
import { notices, orders, Refusal, strangersMail, tooMany, work } from "./limits.ts"
import { asPdf } from "./receipt.ts"
import { asText, terms } from "../shared/terms.ts"
import { siteTerms } from "./settings.ts"

const DAY = 86_400_000
/** Typed by a person: one paragraph or more, without anything that only confuses */
const typed = (v: unknown, most: number) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, most) : "")

/** The same in one line, so that nothing typed looks like another line of the mail it is in */
const line = (v: unknown, most: number) => typed(v, most).replace(/\s+/g, " ")

/** False if it is not for us. Without anything ever sold, nothing is. */
export async function handleShop(ask: Ask, mustBeSignedIn: (ask: Ask) => Account): Promise<boolean> {
  const { billing, accounts, req, res, who, path, readJson, send } = ask, does = `${req.method} ${path}`
  if (!/^\/api\/(plan|orders|cancel|withdraw)(\/|$)/.test(path) || !billing.here) return false
  const limited = (cost: number) => { if (!work.take(who, cost)) throw new Refusal(429, tooMany(who)) }
  const file = (text: string, name: string) => void res.writeHead(200, {
    "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", "content-disposition": `attachment; filename="${name}.txt"`,
  }).end(text)

  // ---- without signing in ----

  if (does === "POST /api/cancel" || does === "POST /api/withdraw") {
    limited(1)
    const b = (await readJson(16_384)) ?? {}, cancels = does === "POST /api/cancel"
    if (!typed(b.contract, 100)) throw new Refusal(400, "Enter the contract number. It is in the mail that confirmed your order.")
    const contract = line(b.contract, 100), name = line(b.name, 200), cause = cancels && b.type === "cause" ? typed(b.reason, 4000) : ""
    if (!cancels && !name) throw new Refusal(400, "Enter your name.")
    if (cancels && b.type === "cause" && !cause) throw new Refusal(400, "Enter the reason why you cancel for good cause.")
    let wanted: number | undefined
    if (cancels && b.until) {
      wanted = Date.parse(`${typed(b.until, 10)}T00:00:00Z`)
      if (!(wanted > Date.now() - DAY && wanted < Date.now() + 1100 * DAY)) throw new Refusal(400, "Enter an end date from today on, within the next three years, or choose the earliest possible one.")
    }
    if (!cleanEmail(b.email)) throw new Refusal(400, "Enter the email address that our mails about your plan go to, like name@example.com.")
    // Only forms that are complete count: typing errors must not keep anybody from cancelling.
    if (!notices.take(who)) throw new Refusal(429, `Too many messages from your address (${who}). Try again in ten minutes, or write to the owner of this site by email: that counts just the same.`, 600)
    const { at } = billing.notice({ what: cancels ? "cancellation" : "withdrawal", contract, email: b.email, ...(cancels ? { cause, wanted, now: b.now === true } : { name }) },
      () => strangersMail.take(String(b.email).trim().toLowerCase()))
    // The same for everybody. Whether there is such a contract is only told by mail, to the address that belongs to it.
    send(200, { at, contract, email: typed(b.email, 254) })
    return true
  }

  // ---- signed in ----

  const me = mustBeSignedIn(ask)
  if (does === "GET /api/plan") { limited(1); send(200, billing.info(me)); return true }
  const download = /^\/api\/plan\/(receipt|contract)\/([\w-]{1,40})$/.exec(path)
  if (download && req.method === "GET") {
    limited(1)
    const [, kind, id = ""] = download, none = new Refusal(404, "There is no such document in your account.")
    const receipt = accounts.books((q) => {
      const p = kind === "receipt" ? billing.contracts.payment(q, Number(id) || 0) : undefined, c = billing.contracts.get(q, p?.contract ?? cleanNumber(id))
      if (!c || c.account !== me.id) throw none
      if (kind === "contract") return void file(c.confirmation ?? asText(terms({ operator: accounts.operator, terms: siteTerms() })), `gridlings-${c.id}`)
      if (!p || !p.amount || (p.state !== "paid" && p.state !== "extra")) throw none
      return billing.contracts.receipt(q, p)
    })
    if (receipt) {
      const pdf = await asPdf(receipt)
      res.writeHead(200, { "content-type": "application/pdf", "content-length": pdf.length, "x-content-type-options": "nosniff", "content-disposition": `attachment; filename="${receipt.name}"` }).end(pdf)
    }
    return true
  }
  if (req.method !== "POST") return false
  const order = /^\/api\/orders\/([\w-]{1,40})\/check$/.exec(path)?.[1]
  if (order) { limited(0.5); send(200, await billing.check(me, order)); return true }
  if (does === "POST /api/plan/card/check") { limited(0.5); send(200, await billing.checkCard(me)); return true }
  if (does === "POST /api/orders" || does === "POST /api/plan/card") {
    if (!orders.take(who) || !orders.take(me.id)) throw new Refusal(429, tooMany(who))
    const body = (await readJson(4096)) ?? {}
    send(200, does === "POST /api/orders" ? await billing.order(me, body) : await billing.changeCard(me))
    return true
  }
  const b = (await readJson(4096)) ?? {}
  limited(2)
  if (does === "POST /api/plan/cancel") send(200, { endsAt: billing.cancel(me) })
  else if (does === "POST /api/plan/end-now") send(200, { refund: billing.endNow(me) })
  else if (does === "POST /api/plan/withdraw") send(200, { refund: billing.withdraw(me, b.contract) })
  else if (does === "POST /api/plan/email") send(200, { email: billing.email(me, b.email) })
  else return false
  return true
}
