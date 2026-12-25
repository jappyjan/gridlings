// Sends the mails that contracts.ts wrote down. They stay in the database until a mail server has taken them.
import { createTransport, type Transporter } from "nodemailer"
import type { Accounts } from "./accounts.ts"
import { complain, Refusal } from "./limits.ts"
import { withFiles } from "./letters.ts"
import type { Paper } from "./papers.ts"

const MINUTE = 60_000, DAY = 86_400_000

type Mail = { id: number; recipient: string; subject: string; body: string; created_at: number; tries: number; receipt: number | null }

export class Post {
  #accounts: Accounts
  #from: string
  #host: string
  #way: Transporter
  #site: string
  #papers: (payment: number, body: string) => Paper[]
  #pdf: (paper: Paper) => Promise<Buffer>
  constructor(accounts: Accounts, url: string, from: string, site: string, papers: (payment: number, body: string) => Paper[], pdf: (paper: Paper) => Promise<Buffer>) {
    this.#site = site
    this.#papers = papers
    this.#pdf = pdf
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
        await this.#way.sendMail({ from: this.#from, to: m.recipient, subject: m.subject, messageId: `<${m.id}.${m.created_at}@${this.#host}>`, ...(await this.#content(m)) })
      } catch (e) {
        // Never the message itself: mail servers like to repeat the address.
        const { code, responseCode } = e as { code?: string; responseCode?: number }
        complain("mail", `A mail could not be sent, will try again (${e instanceof Refusal ? "too busy to make its PDFs" : [code, responseCode].filter(Boolean).join(" ") || "no reason given"}).`)
        accounts.books((q) => q("UPDATE mails SET tries = tries + 1, next_at = ? WHERE id = ? AND created_at = ?").run(Date.now() + Math.min(DAY / 4, MINUTE * 2 ** m.tries), m.id, m.created_at))
        // Without a mail server the others need not try. An address that nodemailer itself refuses says nothing about the server,
        // and must not keep back the mails of everybody else.
        const onlyThis = e instanceof Refusal || code === "EENVELOPE" || code === "EMESSAGE"
        if (!onlyThis && (!responseCode || code === "EAUTH")) return
        continue
      }
      // Another server may have sent it meanwhile, and a new mail then got its number.
      accounts.books((q) => q("DELETE FROM mails WHERE id = ? AND created_at = ?").run(m.id, m.created_at))
    }
  }
  /** A PDF that cannot be made must not keep back the mail. The mail then says where it is, and does not claim to bring it. */
  async #content(m: Mail) {
    if (m.receipt === null) return { text: m.body }
    const made: Paper[] = [], missing: Pick<Paper, "what">[] = [], attachments: { filename: string; content: Buffer; contentType: string }[] = []
    let papers: Paper[] = [], lost = false
    try { papers = this.#papers(m.receipt, m.body) } catch (e) { lost = true; this.#sorry(e) }
    for (const p of papers) try {
      attachments.push({ filename: p.file, content: await this.#pdf(p), contentType: "application/pdf" })
      made.push(p)
    } catch (e) {
      // Only busy: in a minute it may work.
      if (e instanceof Refusal && m.tries < 3) throw e
      missing.push(p); this.#sorry(e)
    }
    return { text: withFiles(m.body, this.#site, made, missing, lost), attachments }
  }
  #sorry(e: unknown) { complain("papers", `A PDF could not be made for a mail, which goes out without it (${(e as Error)?.name}).`) }
  close() { this.#way.close() }
}
