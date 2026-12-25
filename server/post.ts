// Sends the mails that contracts.ts wrote down. They stay in the database until a mail server has taken them.
import { createTransport, type Transporter } from "nodemailer"
import type { Accounts } from "./accounts.ts"
import { complain } from "./limits.ts"

const MINUTE = 60_000, DAY = 86_400_000
/** After this nobody waits for it any more. */
const GIVE_UP_MS = 30 * DAY

type Mail = { id: number; recipient: string; subject: string; body: string; created_at: number; tries: number }

export class Post {
  #accounts: Accounts
  #from: string
  #host: string
  #way: Transporter
  constructor(accounts: Accounts, url: string, from: string, site: string) {
    this.#accounts = accounts
    this.#from = from
    this.#host = new URL(site).hostname
    // Options in the address win over these.
    this.#way = createTransport({ url, connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 30_000 } as Parameters<typeof createTransport>[0])
  }
  async deliver() {
    const { accounts, now } = { accounts: this.#accounts, now: Date.now() }
    const mails = accounts.books((q) => {
      q("DELETE FROM mails WHERE created_at < ?").run(now - GIVE_UP_MS)
      return q("SELECT * FROM mails WHERE next_at <= ? ORDER BY id LIMIT 20").all(now) as Mail[]
    })
    for (const m of mails) {
      if (!accounts.latest) return
      try {
        // The same ID for every try: should a mail go out twice, mailboxes can tell.
        await this.#way.sendMail({ from: this.#from, to: m.recipient, subject: m.subject, text: m.body, messageId: `<${m.id}.${m.created_at}@${this.#host}>` })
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
  close() { this.#way.close() }
}
