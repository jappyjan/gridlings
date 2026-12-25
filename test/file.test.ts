// A mini as a file: the same drawing comes back, and nothing that is wrong gets in.
import assert from "node:assert/strict"
import { test } from "node:test"
import { inflateSync } from "node:zlib"
import { toPng } from "../server/png.ts"
import { applyAll, BadEdit, blank, cleanDoc, fromFile, toFile, type Doc } from "../shared/doc.ts"
import { fromPicture, isPng, toPicture } from "../shared/picture.ts"
import { STARTERS } from "../shared/starters.ts"
import "../server/words.ts"

const through = (d: Doc) => fromFile(JSON.parse(toFile(d)))

test("a mini comes back from its file exactly as it was", () => {
  for (const d of [...Object.values(STARTERS), blank(64, 4)]) assert.deepEqual(through(d), d)
  // Every layer height rounds the other heights in its own way, also above the largest that can be entered
  for (let layer = 0.08; layer <= 0.32; layer += 0.01) {
    const { doc } = applyAll(STARTERS.knight!, [{ t: "print", patch: { layer: +layer.toFixed(2), core: 6 } }, { t: "swatch", swatch: { key: "z", name: "High", hex: "#fff", height: 6 } }, { t: "swatch", swatch: { key: "q", name: "Low", hex: "#000", height: 0 } }])
    assert.deepEqual(through(doc), doc)
    const thin = applyAll(STARTERS.knight!, [{ t: "print", patch: { layer: +layer.toFixed(2), core: 0.4 } }]).doc
    assert.deepEqual(through(thin), thin)
  }
  // Several times over, as anybody can do it with the print settings
  for (const from of [0.16, 0.2, 0.32]) for (const to of [0.08, 0.12, 0.28, 0.32]) {
    const { doc } = applyAll(STARTERS.knight!, [{ t: "print", patch: { layer: from } }, { t: "swatch", swatch: { key: "z", name: "High", hex: "#fff", height: 6 } }, { t: "print", patch: { layer: to } }, { t: "print", patch: { layer: from } }, { t: "print", patch: { layer: to } }])
    assert.deepEqual(through(doc), doc, `${from} ${to}`)
  }
  assert.deepEqual(Object.keys(JSON.parse(toFile({ ...blank(), secret: "x" } as Doc)).mini).sort(), ["cells", "h", "name", "palette", "print", "w"])
})

test("a wrong drawing is refused with a reason", () => {
  const good = JSON.parse(JSON.stringify(STARTERS.knight)), colour = good.palette[0]
  for (const [change, why] of [
    [{ w: 65 }, /Width/], [{ h: 3 }, /Height/], [{ w: 18.5 }, /Width/], [{ cells: good.cells.slice(1) }, /number of pixels/], [{ cells: "?" + good.cells.slice(1) }, /not in the list/],
    [{ cells: 5 }, /number of pixels/], [{ palette: [...good.palette, colour] }, /same key/], [{ palette: "k" }, /list/], [{ palette: Array(17).fill(colour) }, /at most 16/],
    [{ palette: [{ ...colour, hex: "red" }] }, /hex/], [{ palette: [{ ...colour, height: 7 }] }, /height/], [{ palette: [{ ...colour, height: 0 }] }, /height/], [{ palette: [{ ...colour, key: "ab" }] }, /key/], [{ palette: [null] }, /key/],
    [{ print: undefined }, /print settings/], [{ print: { ...good.print, layer: 5 } }, /Layer/], [{ print: { ...good.print, back: "x" } }, /Back/], [{ print: { ...good.print, core: "3" } }, /Plate/], [{ print: { ...good.print, core: null } }, /Plate/], [{ name: 5 }, /Name/],
  ] as [object, RegExp][]) assert.throws(() => cleanDoc({ ...good, ...change }), (e) => e instanceof BadEdit && why.test(e.message), JSON.stringify(change).slice(0, 80))
  for (const f of [null, [], 5, "x", { format: "gridlings-mini" }, { format: "other", version: 1 }]) assert.throws(() => fromFile(f), /not a Gridlings file/)
  assert.throws(() => fromFile({ format: "gridlings-mini", version: 2, mini: good }), /newer version/)
  assert.throws(() => fromFile({ format: "gridlings-mini", version: 1 }), /damaged/)
})

test("a picture carries the mini, and shows it", () => {
  const odd = { ...STARTERS.knight!, name: "Ritter Jürgen 🗡" }
  for (const d of [...Object.values(STARTERS), blank(64, 4), odd]) {
    const made = toPicture(d)
    assert.ok(isPng(made))
    assert.deepEqual(fromFile(JSON.parse(fromPicture(made)!)), d)
    // Another program put something before and after it
    assert.deepEqual(fromFile(JSON.parse(fromPicture(new Uint8Array(Buffer.concat([made, Buffer.from("more")])))!)), d)
  }
  // The pixels, as any other program would read them
  const d = odd, made = Buffer.from(toPicture(d)), s = Math.floor(1024 / Math.max(d.w, d.h)), w = d.w * s
  assert.deepEqual([made.readUInt32BE(16), made.readUInt32BE(20)], [w, d.h * s])
  const part = (type: string) => { const i = made.indexOf(type); return made.subarray(i + 4, i + 4 + made.readUInt32BE(i - 4)) }
  const raw = inflateSync(part("IDAT")), colours = part("PLTE")
  assert.equal(raw.length, (w + 1) * d.h * s)
  for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
    const k = d.cells[y * d.w + x]!, i = raw[(y * s + s - 1) * (w + 1) + 1 + x * s]!
    if (k === ".") assert.equal(i, 0)
    else assert.equal("#" + colours.subarray(i * 3, i * 3 + 3).toString("hex"), d.palette.find((c) => c.key === k)!.hex)
  }
  assert.throws(() => toPicture({ ...d, w: 65 }), BadEdit)
})

test("a full mini fits in its picture, and a picture without one or a damaged one is told apart", () => {
  const keys = "abcdefghijklmnop", big: Doc = { ...blank(64, 64, "ü".repeat(60)), palette: [...keys].map((key, i) => ({ key, name: "ü".repeat(60), hex: `#0000${(i + 16).toString(16)}`, height: 1 })), cells: Array.from({ length: 4096 }, (_, i) => keys[(i * 7919 + (i >> 3)) % 16]).join("") }
  assert.deepEqual(fromFile(JSON.parse(fromPicture(toPicture(big))!)), big)
  const made = Buffer.from(toPicture(STARTERS.knight!)), at = made.indexOf("tEXtgridlings")
  const damaged = new Uint8Array(made)
  damaged[at + 60]! ^= 1
  assert.throws(() => fromPicture(damaged), /damaged/)
  assert.equal(fromPicture(new Uint8Array(made.subarray(0, at + 40))), null)
  const other = new Uint8Array(made)
  other[at + 4]! ^= 1
  assert.equal(fromPicture(other), null)
  assert.equal(fromPicture(toPng(STARTERS.knight!)), null)
  assert.equal(isPng(new TextEncoder().encode(toFile(STARTERS.knight!))), false)
})
