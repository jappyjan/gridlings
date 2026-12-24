import assert from "node:assert/strict"
import { test } from "node:test"
import { unzipSync, strFromU8 } from "fflate"
import { apply, applyAll, BadEdit, blank, changedPixels, shorten, type Doc, type Op } from "../shared/doc.ts"
import { bodies, build, extrude, layout, report, type Mesh } from "../shared/solid.ts"
import { STARTERS } from "../shared/starters.ts"
import { to3mf } from "../shared/threemf.ts"

/** Closed, consistently oriented, no edge shared by more than two faces, no loose points. Returns the volume. */
function solid(m: Mesh, what: string): number {
  const edges = new Map<string, number>(), T = m.triangles, P = m.positions
  let vol = 0
  for (let i = 0; i < T.length; i += 3) {
    const t = [T[i]!, T[i + 1]!, T[i + 2]!]
    for (let k = 0; k < 3; k++) { const e = `${t[k]}>${t[(k + 1) % 3]}`; assert.ok(!edges.has(e), `${what}: edge used twice`); edges.set(e, 1) }
    const [a, b, c] = t.map((v) => P.slice(v * 3, v * 3 + 3)) as [number[], number[], number[]]
    vol += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6
  }
  for (const e of edges.keys()) assert.ok(edges.has(e.split(">").reverse().join(">")), `${what}: open edge`)
  return vol
}
const random = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
function noise(seed: number): Doc {
  const r = random(seed), w = 5 + Math.floor(r() * 14), h = 5 + Math.floor(r() * 14), d = blank(w, h)
  const cells = Array.from({ length: w * h }, () => (r() < 0.45 ? "." : "kwry"[Math.floor(r() * 4)])).join("")
  return { ...d, cells, print: { ...d.print, back: (["plain", "picture", "double"] as const)[seed % 3]!, stand: r() < 0.7 ? "base" : "none", pixel: +(0.8 + r()).toFixed(2) } }
}

test("every part of every drawing is a watertight solid with the right volume", () => {
  const docs = [...Object.values(STARTERS), ...Array.from({ length: 150 }, (_, i) => noise(i + 1))]
  for (const d of docs) {
    const m = build(d)
    if (!m) continue
    for (const p of bodies(m).flatMap((b) => b.parts)) {
      const v = solid(p, `${d.name}/${p.name}`)
      if (p.name.startsWith("Peg")) continue // tapered, so no simple volume
      assert.ok(v > 0 && Math.abs(v - p.area * (p.z1 - p.z0)) < 1e-3 * v, `${d.name}/${p.name}: ${v}`)
    }
  }
})

test("pixels that touch only at a corner are joined in the plate", () => {
  const checker = (i: number, j: number) => (i + j) % 2 === 0, g = [0, 1, 2, 3]
  const joined = extrude(g, g, checker, 0, 1, 0.45), apart = extrude(g, g, checker, 0, 1, 0)
  solid(joined, "joined"); solid(apart, "apart")
  assert.ok(joined.area > apart.area)
})

const points = (m: Mesh) => Array.from({ length: m.positions.length / 3 }, (_, i) => m.positions.slice(i * 3, i * 3 + 3) as [number, number, number])

test("the tab fits the slot of its base with room to spare", () => {
  for (const back of ["double", "plain"] as const) {
    const d = { ...STARTERS.knight!, print: { ...STARTERS.knight!.print, back } }, m = build(d)!
    const xs = points(m.front.parts[0]!).filter((p) => p[1] < m.foot.y - 0.1).map((p) => p[0])
    const tab = Math.max(...xs) - Math.min(...xs), room = d.print.gap + 0.05
    const slot = points(m.base!.parts[0]!).filter((p) => Math.abs(Math.abs(p[1]) - (m.thick / 2 + room)) < 1e-6).map((p) => Math.abs(p[0]))
    assert.ok(slot.some((x) => Math.abs(2 * x - (tab + 2 * room)) < 1e-6))
  }
})

test("the halves line up: same outline, sockets face each other, pegs fit in both", () => {
  for (const d of Object.values(STARTERS).filter((x) => /[^.]/.test(x.cells))) {
    const m = build(d)!, W = d.w * d.print.pixel, at = (n: number) => n.toFixed(3)
    assert.ok(m.back && m.pegs, d.name)
    // Turned round, every point of the back's mating face meets a point of the front's.
    const face = (parts: Mesh[], flip: boolean) => new Set(points(parts[0]!).filter((p) => p[2] === 0).map((p) => `${at(flip ? W - p[0] : p[0])},${at(p[1])}`))
    assert.deepEqual([...face(m.back.parts, true)].sort(), [...face(m.front.parts, false)].sort(), d.name)
    const peg = points(m.pegs.body.parts[0]!), wide = Math.max(...peg.map((p) => p[0])) - Math.min(...peg.map((p) => p[0]))
    for (const [x, y] of m.pegs.at) {
      const hole = points(m.front.parts[0]!).filter((p) => p[2] === 0 && Math.max(Math.abs(p[0] - x), Math.abs(p[1] - y)) < wide / 2 + d.print.gap + 1e-3)
      const side = Math.max(...hole.map((p) => p[0])) - Math.min(...hole.map((p) => p[0]))
      assert.ok(Math.abs(side - wide - 2 * d.print.gap) < 1e-6, `${d.name}: peg ${wide} in ${side}`)
    }
    assert.ok(m.pegs.length < 2 * m.front.parts[0]!.z1, "a peg never holds the halves apart")
    assert.ok(Math.max(...layout(m).size) < 150, "fits an A1 mini")
  }
})

test("the check finds loose pieces, and corner contact counts as attached", () => {
  const d: Doc = { ...blank(6, 4), cells: "k.....k.....kk...w.k...." }
  const r = report(d)
  assert.deepEqual(r.loose, [[5, 2]])
  assert.match(r.problems[0]!, /1 loose piece/)
})

test("undo restores the exact drawing, and leaves later work by others alone", () => {
  const d = STARTERS.goblin!
  const ops: Op[] = [
    { t: "px", cells: [[0, 0, "g"], [1, 0, "y"], [1, 0, "k"]] },
    { t: "size", w: 9, h: 9, ox: -4, oy: -7 },
    { t: "unswatch", key: "g" },
    { t: "print", patch: { layer: 0.16, back: "picture" } },
    { t: "name", name: "Bob" },
  ]
  const sorted = (x: Doc) => ({ ...x, palette: x.palette.toSorted((a, b) => (a.key < b.key ? -1 : 1)) })
  for (const op of ops) { const r = apply(d, op); assert.notDeepEqual(r.doc, d); assert.deepEqual(sorted(applyAll(r.doc, r.inverse).doc), sorted(d), op.t) }
  const mine = apply(blank(), { t: "px", cells: [[2, 2, "r"], [3, 2, "r"]] })
  const theirs = apply(mine.doc, { t: "px", cells: [[3, 2, "y"]] }).doc
  const undone = applyAll(theirs, mine.inverse).doc
  assert.deepEqual(changedPixels(blank(), undone), [[3, 2]])
})

test("bad edits are refused", () => {
  for (const op of [
    { t: "swatch", swatch: { key: "é", name: "x", hex: "#fff", height: 1 } },
    { t: "swatch", swatch: { key: "a", name: "x", hex: "red\"/><x", height: 1 } },
    { t: "size", w: 1e9, h: 4, ox: 0, oy: 0 }, { t: "print", patch: { pixel: NaN } }, { t: "print", patch: { back: "x" } }, { t: "nope" }, null,
  ]) assert.throws(() => apply(blank(), op as unknown as Op), BadEdit)
})

test("the standard 3MF names every colour and carries no slicer settings", () => {
  const d = { ...STARTERS.knight!, name: `Sir <"Bob"> & Co` }, files = unzipSync(to3mf(d)!)
  assert.deepEqual(Object.keys(files).filter((f) => f.startsWith("Metadata")), [])
  const xml = strFromU8(files["3D/3dmodel.model"]!)
  assert.equal(xml.match(/<base /g)!.length, 5)
  assert.ok(!xml.includes("<\"Bob"))
  const orca = unzipSync(to3mf(d, "h2s")!)
  assert.equal(JSON.parse(strFromU8(orca["Metadata/project_settings.config"]!)).filament_colour.length, 5)
  assert.equal(to3mf(blank()), null)
})

test("names are never cut in the middle of a character, and cannot turn the text around them", () => {
  assert.equal(shorten("a" + "\u{1f409}".repeat(40), 60), "a" + "\u{1f409}".repeat(29))
  assert.equal(shorten(" \u202eevil\n", 60), "evil")
})
