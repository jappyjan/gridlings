// Sends the mails that contracts.ts wrote down. They stay in the database until a mail server has taken them.
import { createTransport, type Transporter } from "nodemailer"
import type { Accounts } from "./accounts.ts"
import { complain } from "./limits.ts"
import { asPdf, type Receipt } from "./receipt.ts"

const MINUTE = 60_000, DAY = 86_400_000

type Mail = { id: number; recipient: string; subject: string; body: string; created_at: number; tries: number; receipt: number | null }

export class Post {
  #accounts: Accounts
  #from: string
  #host: string
  #way: Transporter
  #receipt: (payment: number) => Receipt | null
  constructor(accounts: Accounts, url: string, from: string, site: string, receipt: (payment: number) => Receipt | null) {
    this.#receipt = receipt
    this.#accounts = accounts
    this.#from = from
    this.#host = new URL(site).hostname
    const { protocol, hostname } = new URL(url)
    // Options in the address win over these. Without encryption, no address and password leave this computer unless the owner says so there.
    this.#way = createTransport({ url, requireTLS: protocol === "smtp:" && !["localhost", "127.0.0.1", "[::1]"].includes(hostname), connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 30_000 } as Parameters<typeof createTransport>[0])
  }
  /** Everything that is due, also what is written meanwhile */
  async deliver() {
    const accounts = this.#accounts
    for (;;) {
      if (!accounts.latest) return
      const m = accounts.books((q) => q("SELECT * FROM mails WHERE next_at <= ? ORDER BY id LIMIT 1").get(Date.now()) as Mail | undefined)
      if (!m) return
      try {
        // The same ID for every try: should a mail go out twice, mailboxes can tell.
        await this.#way.sendMail({ from: this.#from, to: m.recipient, subject: m.subject, text: m.body, messageId: `<${m.id}.${m.created_at}@${this.#host}>`, attachments: await this.#attached(m) })
      } catch (e) {
        // Never the message itself: mail servers like to repeat the address.
        const { code, responseCode } = e as { code?: string; responseCode?: number }
        complain("mail", `A mail could not be sent, will try again (${[code, responseCode].filter(Boolean).join(" ") || "no reason given"}).`)
        accounts.books((q) => q("UPDATE mails SET tries = tries + 1, next_at = ? WHERE id = ?").run(Date.now() + Math.min(DAY / 4, MINUTE * 2 ** m.tries), m.id))
        // Without a mail server the others need not try.
        if (!responseCode || code === "EAUTH") return
        continue
      }
      accounts.books((q) => q("DELETE FROM mails WHERE id = ?").run(m.id))
    }
  }
  /** A receipt that cannot be made must not keep back the mail: it can still be downloaded. */
  async #attached(m: Mail) {
    try {
      const r = m.receipt === null ? null : this.#receipt(m.receipt)
      return r ? [{ filename: r.name, content: await asPdf(r), contentType: "application/pdf" }] : []
    } catch (e) { complain("receipt", `A receipt could not be attached to a mail (${(e as Error).name}).`); return [] }
  }
  close() { this.#way.close() }
}
