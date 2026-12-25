// A stand-in for a mail server, on this computer. It delivers nothing and remembers everything.
import { createServer, type Socket } from "node:net"

export type Mail = { to: string; subject: string; text: string; raw: string; files: { name: string; type: string; data: Buffer }[] }
const decode = (raw: string): Mail => {
  // With files it is several parts: the text first.
  const edge = /^content-type: multipart\/mixed;\s*boundary="([^"]+)"/im.exec(raw)?.[1]
  if (edge) {
    const [head = "", text = "", ...files] = raw.split(new RegExp(`(?:^|\r\n)--${edge.replace(/[^\w]/g, "\\$&")}(?:--)?(?:\r\n|$)`)).filter((p, i) => !i || p.trim())
    const whole = decode(`${head.replace(/^content-type: [\s\S]*?\r\n(?=\S|$)/im, "").trimEnd()}\r\n${text}`)
    return { ...whole, raw, files: files.map((f) => ({ name: /filename="?([^"\r\n]+?)"?\r?$/im.exec(f)?.[1] ?? "", type: /^content-type: ([^;\r\n]+)/im.exec(f)?.[1] ?? "", data: Buffer.from(f.slice(f.indexOf("\r\n\r\n") + 4), "base64") })) }
  }
  const i = raw.indexOf("\r\n\r\n"), head = raw.slice(0, i).replace(/\r\n[ \t]+/g, " "), field = (k: string) => new RegExp(`^${k}: (.*)$`, "im").exec(head)?.[1] ?? "", how = field("content-transfer-encoding").toLowerCase()
  const bytes = (q: string) => Buffer.from(q.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8")
  const body = raw.slice(i + 4), text = how === "base64" ? Buffer.from(body, "base64").toString("utf8") : how === "quoted-printable" ? bytes(body) : body
  const subject = field("subject").replace(/=\?utf-8\?(q|b)\?(.*?)\?=\s*/gi, (_, k, v) => (k.toLowerCase() === "b" ? Buffer.from(v, "base64").toString("utf8") : bytes(v.replaceAll("_", " "))))
  return { to: field("to"), subject, text: text.replaceAll("\r\n", "\n"), raw, files: [] }
}
export async function startSmtp(port = 0) {
  const s = { url: "", mails: [] as Mail[], down: false, close: () => { for (const o of open) o.destroy(); return new Promise((ok) => net.close(ok)) } }, open = new Set<Socket>()
  const net = createServer((o) => {
    open.add(o); o.on("close", () => open.delete(o)); o.on("error", () => {})
    if (s.down) return void o.destroy()
    let data: string | null = null, rest = ""
    const say = (t: string) => o.write(t + "\r\n")
    say("220 test")
    o.on("data", (d) => {
      rest += d.toString("latin1")
      for (;;) {
        if (data !== null) {
          const end = rest.indexOf("\r\n.\r\n")
          if (end < 0) return
          s.mails.push(decode(Buffer.from(rest.slice(0, end).replace(/^\.\./gm, "."), "latin1").toString("utf8"))); rest = rest.slice(end + 5); data = null
          say("250 ok"); continue
        }
        const i = rest.indexOf("\r\n")
        if (i < 0) return
        const line = rest.slice(0, i).toUpperCase(); rest = rest.slice(i + 2)
        if (line.startsWith("DATA")) { data = ""; say("354 go on") } else if (line.startsWith("QUIT")) { say("221 bye"); o.end() } else say("250 ok")
      }
    })
  })
  await new Promise<void>((ok) => net.listen(port, "127.0.0.1", ok))
  s.url = `smtp://127.0.0.1:${(net.address() as { port: number }).port}`
  return s
}
export type FakeSmtp = Awaited<ReturnType<typeof startSmtp>>
