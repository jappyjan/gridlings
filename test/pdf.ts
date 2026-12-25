// Reads the text of the PDFs that server/papers.ts makes, page by page. Only what pdfkit writes with embedded fonts is understood.
import assert from "node:assert/strict"
import { inflateSync } from "node:zlib"

export function pdfText(pdf: Buffer): string[] {
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-")
  const raw = pdf.toString("latin1"), objects = new Map<string, { head: string; stream: string }>()
  for (const m of raw.matchAll(/(?:^|\n)(\d+) 0 obj\n([\s\S]*?)\nendobj/g)) {
    const i = m[2]!.indexOf("stream\n"), head = i < 0 ? m[2]! : m[2]!.slice(0, i), data = i < 0 ? "" : m[2]!.slice(i + 7, m[2]!.lastIndexOf("\nendstream"))
    objects.set(m[1]!, { head, stream: /FlateDecode/.test(head) ? inflateSync(Buffer.from(data, "latin1")).toString("latin1") : data })
  }
  const get = (id = "") => objects.get(id)!, ref = (head: string, key: string) => new RegExp(`/${key} (\\d+) 0 R`).exec(head)?.[1]
  const hex = (h: string) => Buffer.from(h, "hex").swap16().toString("utf16le")
  const letters = (font: string) => {
    const map = new Map<number, string>()
    for (const b of get(ref(get(font).head, "ToUnicode")).stream.matchAll(/beginbfrange\n([\s\S]*?)\nendbfrange/g)) for (const r of b[1]!.matchAll(/<(\w+)> <(\w+)> \[([^\]]*)\]/g))
      [...r[3]!.matchAll(/<([\w ]+)>/g)].forEach((x, i) => map.set(parseInt(r[1]!, 16) + i, hex(x[1]!.replaceAll(" ", "")))) // two letters can be one sign, as in "fi"
    return map
  }
  const pages = [...objects.values()].filter((o) => /\/Type \/Page\n/.test(o.head)).map(({ head }) => {
    const resources = get(ref(head, "Resources")).head, fonts = new Map([...resources.matchAll(/\/(F\d+) (\d+) 0 R/g)].map((f) => [f[1]!, letters(f[2]!)] as const))
    const lines: string[] = []
    let now = new Map<number, string>()
    // Each piece of text has a font first, then its letters.
    for (const t of get(ref(head, "Contents")).stream.matchAll(/\/(F\d+) [\d.]+ Tf|\[([^\]]*)\] TJ/g)) {
      if (t[1]) now = fonts.get(t[1])!
      else lines.push([...t[2]!.matchAll(/<(\w+)>/g)].flatMap((h) => h[1]!.match(/.{4}/g)!.map((c) => now.get(parseInt(c, 16)) ?? "\ufffd")).join(""))
    }
    return lines.join("\n")
  })
  assert.ok(pages.length > 0)
  return pages
}
