// The receipt and the contract as PDF, to download and to attach to mails. What they say comes from letters.ts.
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type PDFKit from "pdfkit"
import { fill, type Lang } from "../shared/say.ts"

type Pair = [string, string]
/** `title`: what kind of document it is. `what`: as a sentence calls it. `page`: how its pages are numbered */
type Common = { lang: Lang; title: string; page: string; number: string; what: string; file: string; seller: string[]; rows: Pair[]; notes: string[] }
export type Receipt = Common & { kind: "receipt"; /** What it comes to. Whatever follows is about money that went back. */ total: Pair; back: Pair[] }
export type Agreement = Common & { kind: "contract"; heading: string; sections: { title: string; body: string[] }[] }
export type Paper = Receipt | Agreement

const INK = "#17332c", GREEN = "#1f5c4d", PALE = "#5b6f69", LEFT = 64, RIGHT = 531, WIDTH = RIGHT - LEFT, BOTTOM = 64
// Latin, Greek and Cyrillic letters. The fonts every PDF reader has know only those of western Europe.
let fonts: Promise<Buffer[]> | undefined
const load = () => (fonts ??= Promise.all(["Regular", "Bold"].map((w) => readFile(join(import.meta.dirname, "fonts", `NotoSans-${w}.ttf`)))).catch((e) => { fonts = undefined; throw e }))

export async function asPdf(paper: Paper): Promise<Buffer> {
  // Only once somebody has bought something, because it takes some memory.
  const [{ default: Document }, [regular, bold]] = await Promise.all([import("pdfkit"), load()])
  const title = `${paper.title} ${paper.number}`
  const d = new Document({ size: "A4", margins: { top: 64, bottom: BOTTOM, left: LEFT, right: 595.28 - RIGHT }, font: regular as unknown as string, bufferPages: true, lang: paper.lang, displayTitle: true, info: { Title: title, Author: paper.seller[0] ?? "Gridlings", Creator: "Gridlings" } })
  const parts: Buffer[] = [], done = new Promise<Buffer>((ok, fail) => { d.on("data", (b: Buffer) => parts.push(b)); d.on("end", () => ok(Buffer.concat(parts))); d.on("error", fail) })
  d.registerFont("text", regular!).registerFont("bold", bold!)
  write(d, paper)
  d.end()
  return done
}

function write(d: PDFKit.PDFDocument, p: Paper) {
  d.font("text")
  const { font } = (d as unknown as { _font: { font: { hasGlyphForCodePoint(c: number): boolean } } })._font
  const fits = (c: string) => font.hasGlyphForCodePoint(c.codePointAt(0)!)
  /** A letter the font does not have loses its accents, or becomes a question mark. */
  const plain = (s: string) => [...s.normalize("NFC")].map((c) => (c === "\n" || fits(c) ? c : [...c.normalize("NFD")].filter(fits).join("") || "?")).join("")
  const rule = () => { d.moveTo(LEFT, d.y).lineTo(RIGHT, d.y).lineWidth(0.75).strokeColor("#c9d3cf").stroke(); d.y += 12 }
  const row = ([k, v]: Pair, strong = false, size = 10) => {
    const y = d.y
    d.font(strong ? "bold" : "text").fontSize(size).fillColor(strong ? INK : PALE).text(plain(k), LEFT, y, { width: 180 })
    const under = d.y
    d.fillColor(INK).text(plain(v), LEFT + 190, y, { width: WIDTH - 190, align: strong ? "right" : "left" })
    d.y = Math.max(under, d.y) + 6
  }
  const paragraph = (text: string, color = INK) => {
    d.font("text").fontSize(9.5).fillColor(color)
    // Something to fill in, or an address, stays in one piece.
    if (text.includes("\n") && d.y + d.heightOfString(plain(text), { width: WIDTH, lineGap: 1.5 }) > d.page.height - BOTTOM) d.addPage()
    d.text(plain(text), LEFT, d.y, { width: WIDTH, lineGap: 1.5 })
    d.y += 6
  }
  /** Never alone at the end of a page: some lines of what it is about must fit below it, or all of what stays in one piece. */
  const heading = (text: string, size: number, next = "", whole = false) => {
    d.y += 8
    const here = d.font("bold").fontSize(size).heightOfString(plain(text), { width: WIDTH }), below = Math.min(whole || next.trim().includes("\n") ? 400 : 48, d.font("text").fontSize(9.5).heightOfString(plain(next), { width: WIDTH, lineGap: 1.5 }))
    if (d.y + here + 4 + below > d.page.height - BOTTOM) d.addPage()
    d.font("bold").fontSize(size).fillColor(INK).text(plain(text), LEFT, d.y, { width: WIDTH }); d.y += 4
  }

  d.rect(0, 0, d.page.width, 10).fill(GREEN)
  d.font("bold").fontSize(13).fillColor(GREEN).text("Gridlings", LEFT, 54)
  d.fontSize(25).fillColor(INK).text(p.title, LEFT, 92)
  d.font("text").fontSize(10.5).fillColor(PALE).text(p.number, LEFT, 128)
  // On the right, from the top: who sells it, each line on its own
  d.fontSize(9.5).fillColor(INK); d.y = 56
  for (const line of p.seller) d.text(plain(line) || " ", 330, d.y, { width: RIGHT - 330, align: "right", lineGap: 1 })
  d.y = Math.max(d.y, 146) + 22
  rule(); p.rows.forEach((x) => row(x))
  d.y += 5; rule()
  if (p.kind === "receipt") {
    row(p.total, true, 14); p.back.forEach((x) => row(x, true))
    d.y += 5; rule()
    p.notes.forEach((n) => paragraph(n, PALE))
  } else {
    p.notes.forEach((n) => paragraph(n))
    if (p.heading) heading(p.heading, 14, `\n\n\n${p.sections[0]?.body[0] ?? ""}`)
    for (const s of p.sections) {
      // The form comes last, and is to be cut out or filled in as a whole.
      const form = s === p.sections.at(-1)
      heading(s.title, 11, form ? s.body.join("\n\n") : s.body[0], form)
      s.body.forEach((b) => paragraph(b))
    }
  }

  // Which contract a page belongs to, also once it is printed
  const { count } = d.bufferedPageRange()
  if (count > 1) for (let i = 0; i < count; i++) {
    d.switchToPage(i)
    d.page.margins.bottom = 0 // or writing down here starts another page
    d.font("text").fontSize(8.5).fillColor(PALE).text(p.number, LEFT, d.page.height - 42, { width: WIDTH / 2, lineBreak: false }).text(fill(p.page, { page: i + 1, count }, p.lang), LEFT + WIDTH / 2, d.page.height - 42, { width: WIDTH / 2, align: "right" })
  }
}
