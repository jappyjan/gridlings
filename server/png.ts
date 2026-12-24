import { crc32, deflateSync } from "node:zlib"
import { at, EMPTY, swatchOf, type Doc } from "../shared/doc.ts"

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]

/** Front view: higher colours get a light upper-left edge and a dark lower-right one. */
export function toPng(d: Doc): Buffer {
  const s = Math.max(6, Math.floor(640 / Math.max(d.w, d.h))), w = d.w * s, h = d.h * s, edge = Math.max(1, Math.round(s / 8))
  const raw = Buffer.alloc((w * 3 + 1) * h)
  const height = (x: number, y: number) => { const k = at(d, x, y); return k === EMPTY ? -2 : swatchOf(d, k)!.height }
  for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
    const k = at(d, x, y), me = height(x, y)
    const base = k === EMPTY ? ((x + y) % 2 ? [38, 92, 78] : [33, 84, 71]) : rgb(swatchOf(d, k)!.hex)
    const light = { l: me > height(x - 1, y), t: me > height(x, y - 1), r: me > height(x + 1, y), b: me > height(x, y + 1) }
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
      const up = k !== EMPTY && ((light.l && i < edge) || (light.t && j < edge)), down = k !== EMPTY && ((light.r && i >= s - edge) || (light.b && j >= s - edge))
      const o = (y * s + j) * (w * 3 + 1) + 1 + (x * s + i) * 3
      for (let c = 0; c < 3; c++) raw[o + c] = down ? base[c]! * 0.6 : up ? base[c]! + (255 - base[c]!) * 0.35 : base[c]!
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head.set([8, 2], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))])
}
