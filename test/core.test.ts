import assert from "node:assert/strict"
import { test } from "node:test"
import { unzipSync, strFromU8 } from "fflate"
import { CAVITY, clip, findSpots, LIP, lipHeights, type Size } from "../shared/clip.ts"
import { fileName, apply, applyAll, BadEdit, blank, changedPixels, cleanDoc, cleanOps, shorten, type Doc, type Op } from "../shared/doc.ts"
import { bodies, build, extrude, goesThrough, layout, outlineColours, report, type Mesh, type Model, type Part } from "../shared/solid.ts"
import { english } from "../shared/say.ts"
import { STARTERS } from "../shared/starters.ts"
import { to3mf } from "../shared/threemf.ts"
import "../server/words.ts"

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
/** Nearly full of colours, so that sockets reach edges of several colours */
function dense(seed: number): Doc {
  const d = noise(seed), n = 2 + (seed % 3), r = random(seed + 999)
  const cells = d.cells.replace(/./g, () => (r() < 0.06 ? "." : "kwry"[Math.floor(r() * n)]!))
  return { ...d, name: `Dense ${seed}`, cells, print: { ...d.print, back: seed % 4 ? "double" : "picture", pixel: +(0.8 + r() * 1.6).toFixed(2) } }
}

test("every part of every drawing is a watertight solid with the right volume", () => {
  let walls = 0
  const docs = [...Object.values(STARTERS), ...Array.from({ length: 150 }, (_, i) => noise(i + 1)), ...Array.from({ length: 60 }, (_, i) => dense(i + 1))]
  for (const d of docs) {
    const m = build(d)
    if (!m) continue
    if (m.front.parts.some((p) => p.name.endsWith("socket walls"))) walls++
    for (const p of bodies(m).flatMap((b) => b.parts)) {
      const v = solid(p, `${d.name}/${p.name}`)
      if (p.name.startsWith("Clip")) continue // tapered, so no simple volume
      assert.ok(v > 0 && Math.abs(v - p.area * (p.z1 - p.z0)) < 1e-3 * v, `${d.name}/${p.name}: ${v}`)
    }
  }
  assert.ok(walls > 10, `sockets at edges of several colours: ${walls}`)
})

test("pixels that touch only at a corner are joined in the plate", () => {
  const checker = (i: number, j: number) => (i + j) % 2 === 0, g = [0, 1, 2, 3]
  const joined = extrude(g, g, checker, 0, 1, 0.45), apart = extrude(g, g, checker, 0, 1, 0)
  solid(joined, "joined"); solid(apart, "apart")
  assert.ok(joined.area > apart.area)
})

test("colours go all the way through, fill the whole figure, and leave no plate behind", () => {
  const docs = [...Object.values(STARTERS), ...Array.from({ length: 150 }, (_, i) => noise(i + 1)), ...Array.from({ length: 60 }, (_, i) => dense(i + 1))]
  for (const d of docs) {
    if (!goesThrough(d)) continue
    const through = build(d), plated = build({ ...d, print: { ...d.print, coreHex: "#123456" } })
    if (!through || !plated) continue
    assert.deepEqual(through.front.size.map((v) => v.toFixed(3)), plated.front.size.map((v) => v.toFixed(3)))
    // Behind the relief, all colours together are exactly the plate, without gaps or overlaps.
    const top = plated.thick / (d.print.back === "double" ? 2 : 1), area = (m: Model, z: number) => m.front.parts.filter((p) => p.z0 < z && p.z1 > z).reduce((a, p) => a + p.area, 0)
    for (let z = (d.print.back === "picture" ? 2.5 : 0.5) * d.print.layer; z < top; z += d.print.layer) {
      assert.ok(Math.abs(area(through, z) - area(plated, z)) < 1e-6 * area(plated, z), `${d.name} at ${z}`)
    }
    for (const p of through.front.parts) assert.ok(d.palette.some((s) => s.hex === p.hex))
    if (!through.clips && outlineColours(d).length === new Set(d.cells.replaceAll(".", "")).size) assert.equal(through.front.parts.length, new Set(d.cells.replaceAll(".", "")).size, "one solid per colour")
  }
})

test("an outline of one colour is the colour of the hidden inside", () => {
  const d = STARTERS.mushroom!, black = "#1d1f24"
  assert.deepEqual(outlineColours(d), [black])
  for (const back of ["double", "picture"] as const) {
    const doc = { ...d, print: { ...d.print, back } }, m = build(doc)!, skin = back === "picture" ? 2 * d.print.layer : 0
    const inside = m.front.parts.filter((p) => p.z0 < skin + d.print.core - 0.1 && p.z1 > skin + 0.1)
    assert.deepEqual([...new Set(inside.map((p) => p.hex))], [black], back)
    assert.equal(report(doc).filament_changes, report({ ...doc, print: { ...doc.print, coreHex: black } }).filament_changes)
  }
  // The outline counts, not the darkest colour.
  const swap: Record<string, string> = { k: "r", r: "k" }, red = { ...d, cells: d.cells.replace(/[kr]/g, (k) => swap[k]!) }, hex = d.palette.find((s) => s.key === "r")!.hex
  assert.deepEqual(outlineColours(red), [hex])
  assert.equal(build(red)!.core, hex)
  assert.equal(build({ ...red, print: { ...red.print, back: "plain" } })!.core, black)
  // One pixel of another colour at the edge, or a hole that opens the inside, and the colours go through again.
  const edge = [...d.cells].findIndex((k, i) => k === "k" && d.cells[i - d.w] === "."), open = [...d.cells].findIndex((k) => k === "r")
  const put = (i: number, k: string) => ({ ...d, cells: d.cells.slice(0, i) + k + d.cells.slice(i + 1) })
  for (const other of [put(edge, "r"), put(open, ".")]) assert.ok(goesThrough(other) && report(other).filament_changes > report(d).filament_changes + 9)
  assert.deepEqual(outlineColours(blank()), [])
})

test("only colours that can be seen from the side go through, and every free side and the back keep their colour", () => {
  /** The colours of all parts that contain this point, found from their lower faces */
  const colours = (parts: Part[], x: number, y: number, z: number) => parts.filter((p) => p.z0 < z && p.z1 > z && Array.from({ length: p.triangles.length / 3 }, (_, i) => p.triangles.slice(i * 3, i * 3 + 3).map((n) => p.positions.slice(n * 3, n * 3 + 3))).some((t) => {
    if (t.some((c) => Math.abs(c[2]! - p.z0) > 1e-3)) return false
    const s = t.map((a, i) => { const b = t[(i + 1) % 3]!; return (b[0]! - a[0]!) * (y - a[1]!) - (b[1]! - a[1]!) * (x - a[0]!) })
    return s.every((v) => v > 0) || s.every((v) => v < 0)
  })).map((p) => p.hex)
  let hidden = 0
  for (const back of ["double", "picture"] as const) for (const doc of [...Object.values(STARTERS), ...Array.from({ length: 12 }, (_, i) => noise(i + 1)), ...Array.from({ length: 12 }, (_, i) => dense(i + 1))]) {
    const d = { ...doc, print: { ...doc.print, back } }, m = build(d), px = d.print.pixel, seen = outlineColours(d)
    if (!m || !goesThrough(d)) continue
    const top = m.thick / (back === "double" ? 2 : 1), hex = (x: number, y: number) => d.palette.find((s) => s.key === d.cells[y * d.w + x])!.hex
    if (new Set(d.palette.filter((s) => d.cells.includes(s.key)).map((s) => s.hex)).size > seen.length) hidden++
    const body = m.front.parts.filter((p) => p.z0 < top - 0.1 && p.z1 > (back === "picture" ? 2 * d.print.layer : 0) + 0.1)
    assert.deepEqual([...new Set(body.map((p) => p.hex))].sort(), [...seen].sort(), d.name)
    for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
      if (d.cells[y * d.w + x] === ".") continue
      const cx = (x + 0.5317) * px, cy = (d.h - y - 0.4659) * px
      if (back === "picture") assert.deepEqual(colours(m.front.parts, cx, cy, 0.05), [hex(x, y)], `${d.name}: back at ${x}, ${y}`)
      assert.deepEqual(colours(m.front.parts, cx, cy, top + 0.05), [hex(x, y)], `${d.name}: front at ${x}, ${y}`)
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const u = x + dx, v = y + dy
        if (u >= 0 && v >= 0 && u < d.w && v < d.h && d.cells[v * d.w + u] !== ".") continue
        for (const z of [0.05, 0.5, 1.1, top - 0.05]) assert.deepEqual(colours(m.front.parts, cx + dx * px * 0.4137, cy - dy * px * 0.4137, z), [hex(x, y)], `${d.name}: side of ${x}, ${y} at ${z}`)
      }
    }
  }
  assert.ok(hidden > 5, "some of them hide a colour")
})

test("saving filament puts a plate in the darkest colour behind the drawing", () => {
  const d = STARTERS.knight!, plated = apply(d, { t: "print", patch: { coreHex: "darkest" } }).doc
  assert.deepEqual(cleanOps([{ t: "print", patch: { coreHex: "darkest" } }]), [{ t: "print", patch: { coreHex: "darkest" } }])
  assert.throws(() => cleanOps([{ t: "print", patch: { baseHex: "darkest" } }]), BadEdit)
  assert.deepEqual(cleanDoc(plated), plated)
  assert.deepEqual([...new Set(build(plated)!.front.parts.filter((p) => p.z0 === 0).map((p) => p.hex))], ["#1d1f24"])
  assert.ok(report(plated).filament_changes < report(d).filament_changes / 2)
})

test("a colour that is part of a figure gets a bridge only where the figure touches at a corner", () => {
  const g = [0, 1, 2], art = (rows: string[]) => (key: string) => (i: number, j: number) => rows[1 - j]![i] === key
  const lone = art([".b", "a."]), full = art(["ba", "ab"]), all = (f: typeof lone) => (i: number, j: number) => f("a")(i, j) || f("b")(i, j)
  const area = (f: typeof lone, key: string) => { const m = extrude(g, g, f(key), 0, 1, 0.45, [], all(f)); solid(m, key); return m.area }
  assert.deepEqual([area(lone, "a").toFixed(4), area(lone, "b")], [(1 + 0.45 ** 2).toFixed(4), 1])
  assert.deepEqual([area(full, "a"), area(full, "b")], [2, 2])
})

const points = (m: Mesh) => Array.from({ length: m.positions.length / 3 }, (_, i) => m.positions.slice(i * 3, i * 3 + 3) as [number, number, number])

test("the tab fits the slot of its base with room to spare", () => {
  for (const back of ["double", "plain"] as const) {
    const d = { ...STARTERS.knight!, print: { ...STARTERS.knight!.print, back } }, m = build(d)!
    const xs = m.front.parts.flatMap(points).filter((p) => p[1] < m.foot.y - 0.1).map((p) => p[0])
    const tab = Math.max(...xs) - Math.min(...xs), room = d.print.gap + 0.05
    const slot = points(m.base!.parts[0]!).filter((p) => Math.abs(Math.abs(p[1]) - (m.thick / 2 + room)) < 1e-6).map((p) => Math.abs(p[0]))
    assert.ok(slot.some((x) => Math.abs(2 * x - (tab + 2 * room)) < 1e-6))
  }
})

test("the base grips the tab without play on printers that are off by a tenth or two", () => {
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-3
  for (const back of ["double", "picture"] as const) for (const pixel of [0.8, 1.2, 1.6, 2]) for (const baseDiameter of [25.6, 32, 51.2]) for (const layer of [0.12, 0.2, 0.28]) {
    const d = { ...STARTERS.knight!, print: { ...STARTERS.knight!.print, back, pixel, baseDiameter, layer } }, m = build(d)!, base = m.base!
    const what = `${back}, ${pixel} mm pixels, ${baseDiameter} mm base, ${layer} mm layers`, sy = m.thick / 2 + 0.15
    assert.equal(base.parts.length, 5, `${what}: has fingers`)
    // The deepest slab is a cross-section: read bump, root and thickness off its corners.
    const p = points(base.parts[1]!), bump = Math.min(...p.filter((q) => near(Math.abs(q[0]), 0.25) && q[1] > 0.4).map((q) => q[1]))
    const thick = (root: number) => Math.min(1.5, (0.035 * (root - 1) ** 2) / (1.5 * 0.55))
    const root = Array.from({ length: 11 }, (_, i) => 7.75 - i / 4).find((r) => p.some((q) => near(q[1], sy + thick(r)) && near(Math.abs(q[0]), r - 0.4)))
    assert.ok(root, `${what}: a pocket behind the fingers`)
    const arm = root - 1, finger = thick(root)
    assert.ok(finger >= 0.85, `${what}: two lines wide`)
    for (const off of [-0.2, 0, 0.2]) {
      const push = m.thick / 2 - bump + off // the fingers keep the tab in the middle
      assert.ok(push > 0.09, `${what}: still pressed with ${-off} mm more play per side`)
      assert.ok((1.5 * finger * push) / arm ** 2 < 0.0351, `${what}: bends without breaking`)
    }
    for (const part of base.parts) {
      const spots = (sx: number, sy: number) => points(part).map((q) => `${(q[0] * sx + 0).toFixed(3)},${(q[1] * sy + 0).toFixed(3)},${q[2]}`.replaceAll("-0.000", "0.000")).sort()
      assert.deepEqual(spots(1, -1), spots(1, 1), `${what}: front and back look the same`)
    }
    const top = points(base.parts[4]!).filter((q) => Math.abs(q[0]) < 0.3 && q[1] > 0.4)
    assert.ok(top.every((q) => q[1] > sy - 1e-3), `${what}: open at the top`)
  }
  const small = { ...STARTERS.knight!, print: { ...STARTERS.knight!.print, baseDiameter: 15 } }
  assert.equal(build(small)!.base!.parts.length, 1, "too small for fingers: a plain slot")
})

test("the halves line up: same outline, sockets face each other, a clip in each", () => {
  for (const d of Object.values(STARTERS).filter((x) => /[^.]/.test(x.cells))) {
    const m = build(d)!, W = d.w * d.print.pixel, at = (n: number) => n.toFixed(3)
    assert.ok(m.back && m.clips, d.name)
    // Turned round, every point of the back's lips meets a point of the front's.
    const depth = m.thick / 2 - 2 * d.print.layer, near = (parts: Part[]) => parts.filter((p) => p.z1 < depth + 1e-6)
    for (const z of [0, lipHeights(d.print.layer).mouth, lipHeights(d.print.layer).lip]) {
      const face = (parts: Part[], flip: boolean) => new Set(near(parts).filter((p) => Math.abs(p.z0 - z) < 1e-6).flatMap((q) => points(q).map((p) => `${q.hex},${at(flip ? W - p[0] : p[0])},${at(p[1])},${p[2]}`)))
      assert.deepEqual([...face(m.back.parts, true)].sort(), [...face(m.front.parts, false)].sort(), d.name)
    }
    const { size } = findSpots(d)!, lips = near(m.front.parts).filter((p) => p.z0 > 0 && p.z0 < 0.5).flatMap(points)
    for (const { x, y, turned } of m.clips.at) {
      const [rx, ry] = turned ? [LIP, size.length / 2] : [size.length / 2, LIP]
      for (const sx of [-1, 1]) for (const sy of [-1, 1])
        assert.ok(lips.some((p) => Math.hypot(p[0] - x - sx * rx, p[1] - y - sy * ry) < 1e-6), `${d.name}: a lip around every clip`)
    }
    assert.ok(m.clips.at.length >= 2, `${d.name}: one clip alone would let the halves turn`)
    assert.ok(Math.max(...layout(m).size) < 150, "fits an A1 mini")
  }
})

/** Reads a clip's sizes off its mesh. All per side, mm. */
function measure(size: Size, layer: number, depth: number, gap = 0.1) {
  const c = clip(size, layer, depth, gap), p = points({ positions: c.positions, triangles: c.triangles }), mid = c.height / 2
  const inner = p.filter((q) => q[1] > 0 && Math.abs(q[0] - c.length / 2) < 0.11).map((q) => q[1])
  const waist = p.filter((q) => Math.abs(q[2] - mid) < lipHeights(layer).lip - 0.2)
  return {
    height: c.height, length: c.length, head: Math.max(...p.map((q) => q[1])), waist: Math.max(...waist.map((q) => q[1])),
    closes: Math.min(...inner), end: Math.max(...p.filter((q) => q[2] === 0).map((q) => q[1])),
    thick: Math.max(...waist.map((q) => q[1])) - Math.min(...inner), arm: c.length - 0.85,
  }
}

test("clips go in, spring open and hold on printers that are off by a tenth or two", () => {
  for (const [size, loosest] of [[{ block: 8, length: 6.8, bite: 0.3 }, -0.15], [{ block: 6.4, length: 5.2, bite: 0.2 }, -0.1]] as const) {
    const c = measure(size, 0.2, 2)
    // e: how much tighter than drawn a clip sits in its socket, per side
    for (let e = loosest; e <= 0.2001; e += 0.05) {
      const bend = c.head + e - LIP, what = `${size.length} mm clip, ${e.toFixed(2)} mm off`
      assert.ok(bend >= 0.099, `${what}: the lip holds it`)
      assert.ok(bend <= c.closes, `${what}: the arms have room to bend`)
      assert.ok((3 * c.thick * bend) / (2 * c.arm ** 2) < 0.036, `${what}: bends without breaking`)
      assert.ok(c.end + e < LIP + 0.2, `${what}: finds the mouth`)
      assert.ok(c.length / 2 + e < size.length / 2 + 1e-6, `${what}: not too long`)
    }
    assert.ok(c.head < CAVITY && c.waist < LIP, "at rest, only the slope of the barb touches")
  }
})

test("clips work at every layer height, and the fit gap changes only the clips", () => {
  for (let layer = 0.08; layer < 0.321; layer += 0.01) {
    const d = apply(STARTERS.knight!, { t: "print", patch: { layer: +layer.toFixed(2) } }).doc, m = build(d)!, l = d.print.layer
    const [, lips, sockets] = m.front.parts, h = m.clips!.height / 2, { lip } = lipHeights(l)
    assert.ok(lips!.z1 - lips!.z0 > 0.28, `a solid lip at ${l}`)
    assert.ok(h <= sockets!.z1 - 0.19, `a clip never holds the halves apart at ${l}`)
    assert.ok(h >= lip + 0.65, `room for the barb and its slope at ${l}: ${h} ${lip}`)
    assert.ok(Math.abs(h / l - Math.round(h / l)) < 0.02, "the middle lies between two layers")
  }
  const soft = apply(STARTERS.knight!, { t: "print", patch: { gap: 0.3 } }).doc
  assert.deepEqual(build(soft)!.front, build(STARTERS.knight!)!.front)
  assert.ok(measure(findSpots(soft)!.size, 0.2, 2, 0.3).head < measure(findSpots(soft)!.size, 0.2, 2).head - 0.15)
})

test("the check finds loose pieces, and corner contact counts as attached", () => {
  const d: Doc = { ...blank(6, 4), cells: "k.....k.....kk...w.k...." }
  const r = report(d)
  assert.deepEqual(r.loose, [[5, 2]])
  assert.match(english(r.problems[0]!), /1 loose piece/)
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

test("a value at its limit can still be changed after rounding to layers led past it", () => {
  for (let l = 8; l <= 32; l++) for (const core of [0.4, 6]) {
    const layer = l / 100, start = applyAll(blank(), cleanOps([{ t: "print", patch: { core } }, { t: "swatch", swatch: { key: "k", name: "Black", hex: "#000", height: 6 } }])).doc
    const stuck = applyAll(start, cleanOps([{ t: "print", patch: { layer } }])).doc
    for (const op of [{ t: "print", patch: { gap: 0.2 } }, { t: "swatch", swatch: { ...stuck.palette[0]!, name: "Coal" } }, { t: "print", patch: { core: 3 } }]) {
      const { doc, inverse } = applyAll(stuck, cleanOps([op]))
      assert.notDeepEqual(doc, stuck)
      assert.deepEqual(applyAll(doc, cleanOps(inverse)).doc, stuck)
    }
    assert.deepEqual(cleanDoc(stuck), stuck)
  }
  for (const core of [0.2, 6.5]) assert.throws(() => apply(blank(), { t: "print", patch: { core } }), /0\.4 to 6/)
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

test("the name of a file is made of plain letters", () => {
  for (const [name, file] of [["Große Füße", "grosse-fusse"], ["Señor Búho", "senor-buho"], ["龍", "mini"]]) assert.equal(fileName({ ...blank(), name: name! }), `${file}.3mf`)
})
