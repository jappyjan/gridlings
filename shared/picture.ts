// A mini as a picture: a normal PNG of the drawing that also carries the drawing itself,
// in a text chunk that picture viewers skip. Opening the picture brings the mini back.
import { strFromU8, strToU8, zlibSync } from "fflate"
import { BadEdit, EMPTY, LARGEST_FILE, toFile, type Doc } from "./doc.ts"

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10], KEYWORD = "gridlings"
/** In bytes. One from here takes about 10 KB, but another program may have saved it again in its own way. */
export const LARGEST_PICTURE = 8 * 1024 * 1024

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n })
const crc32 = (b: Uint8Array) => { let c = -1; for (const v of b) c = CRC[(c ^ v) & 255]! ^ (c >>> 8); return ~c >>> 0 }

const join = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
type Chunk = [type: string, data: Uint8Array]
const chunk = ([type, data]: Chunk) => {
  const body = join([strToU8(type), data]), out = new Uint8Array(body.length + 8), view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(body, 4)
  view.setUint32(body.length + 4, crc32(body))
  return out
}
/** `colours`: 2 for red, green and blue, 3 for numbers from a palette, one byte each. `rows`: compressed, each row after a zero. */
export function png(w: number, h: number, colours: 2 | 3, rows: Uint8Array, before: Chunk[] = []) {
  const head = new Uint8Array(13), view = new DataView(head.buffer)
  view.setUint32(0, w)
  view.setUint32(4, h)
  head.set([8, colours], 8)
  return join([Uint8Array.from(SIGNATURE), ...([["IHDR", head], ...before, ["IDAT", rows], ["IEND", new Uint8Array()]] as Chunk[]).map(chunk)])
}

/** The drawing on a transparent background, with large pixels. Throws if anything is wrong with it, like toFile(). */
export function toPicture(d: Doc) {
  // Plain ASCII, as this kind of chunk has no other letters that every program reads the same way.
  const inside = JSON.stringify(JSON.parse(toFile(d))).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))
  const s = Math.floor(1024 / Math.max(d.w, d.h)), w = d.w * s, h = d.h * s, rows = new Uint8Array((w + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const key = d.cells[Math.floor(y / s) * d.w + Math.floor(x / s)]!
    if (key !== EMPTY) rows[y * (w + 1) + 1 + x] = d.palette.findIndex((c) => c.key === key) + 1
  }
  const palette = ["#000000", ...d.palette.map((c) => c.hex)].flatMap((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)))
  return png(w, h, 3, zlibSync(rows, { level: 9 }), [["PLTE", Uint8Array.from(palette)], ["tRNS", new Uint8Array(1)], ["tEXt", strToU8(`${KEYWORD}\0${inside}`)]])
}

export const isPng = (b: Uint8Array) => SIGNATURE.every((v, i) => b[i] === v)

/** The text for fromFile() that is in a PNG, or null if there is none. */
export function fromPicture(b: Uint8Array): string | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength), start = KEYWORD + "\0"
  for (let at = SIGNATURE.length; at + 12 <= b.length; ) {
    const size = view.getUint32(at), end = at + 8 + size
    if (end + 4 > b.length) break
    if (strFromU8(b.subarray(at + 4, at + 8), true) === "tEXt" && strFromU8(b.subarray(at + 8, Math.min(end, at + 8 + start.length)), true) === start) {
      if (size > LARGEST_FILE || view.getUint32(end) !== crc32(b.subarray(at + 4, end))) throw new BadEdit("The drawing in this picture is damaged.")
      return strFromU8(b.subarray(at + 8 + start.length, end), true)
    }
    at = end + 4
  }
  return null
}
