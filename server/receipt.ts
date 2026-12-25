// A receipt as one page of PDF, to download and to attach to a mail.
import type PDFKit from "pdfkit"

export type Receipt = {
  number: string; name: string; seller: string[]
  rows: [string, string][]
  /** What it comes to. Whatever follows is about money that went back. */
  total: [string, string]; back: [string, string][]
  notes: string[]
}

const INK = "#17332c", GREEN = "#1f5c4d", PALE = "#5b6f69", LEFT = 64, RIGHT = 531, WIDTH = RIGHT - LEFT
/** Every PDF reader has Helvetica, but only with the letters of western Europe. Others lose their accents, or become a question mark. */
const plain = (s: string) => [...s.normalize("NFC")].map((c) => (fits(c) ? c : ([...c.normalize("NFD")].filter(fits).join("") || "?"))).join("")
const fits = (c: string) => /^[ -~\u00a0-\u00ff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]$/.test(c)

export async function asPdf(r: Receipt): Promise<Buffer> {
  // Only once somebody has bought something, because it takes some memory.
  const { default: Document } = await import("pdfkit")
  const d = new Document({ size: "A4", margins: { top: 64, bottom: 48, left: LEFT, right: 64 }, lang: "en", displayTitle: true, info: { Title: plain(`Receipt ${r.number}`), Author: plain(r.seller[0] ?? "Gridlings"), Creator: "Gridlings" } })
  const parts: Buffer[] = [], done = new Promise<Buffer>((ok, fail) => { d.on("data", (b: Buffer) => parts.push(b)); d.on("end", () => ok(Buffer.concat(parts))); d.on("error", fail) })
  const rule = () => { d.moveTo(LEFT, d.y).lineTo(RIGHT, d.y).lineWidth(0.75).strokeColor("#c9d3cf").stroke(); d.y += 12 }
  const row = ([k, v]: [string, string], bold = false, size = 10.5) => {
    const y = d.y, font = bold ? "Helvetica-Bold" : "Helvetica"
    d.font(font).fontSize(size).fillColor(bold ? INK : PALE).text(plain(k), LEFT, y, { width: 180 })
    const under = d.y
    d.font(font).fillColor(INK).text(plain(v), LEFT + 190, y, { width: WIDTH - 190, align: bold ? "right" : "left" })
    d.y = Math.max(under, d.y) + 7
  }
  d.rect(0, 0, d.page.width, 10).fill(GREEN)
  d.font("Helvetica-Bold").fontSize(13).fillColor(GREEN).text("Gridlings", LEFT, 56)
  d.fontSize(26).fillColor(INK).text("Receipt", LEFT, 100)
  d.font("Helvetica").fontSize(10.5).fillColor(PALE).text(plain(r.number), LEFT, 132)
  // On the right, from the top: who sold it
  if (r.seller.length) d.fontSize(9.5).fillColor(INK).text(plain(r.seller.join("\n")), 330, 56, { width: RIGHT - 330, align: "right", lineGap: 2 })
  d.y = Math.max(d.y, 150) + 28
  rule(); r.rows.forEach((x) => row(x))
  d.y += 5; rule(); row(r.total, true, 14); r.back.forEach((x) => row(x, true))
  d.y += 5; rule()
  d.font("Helvetica").fontSize(9.5).fillColor(PALE)
  for (const n of r.notes) d.text(plain(n), LEFT, d.y, { width: WIDTH }).moveDown(0.4)
  d.end()
  return done
}
