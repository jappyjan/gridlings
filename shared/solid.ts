// Pixels to watertight solids, plus the checks that say whether it will print.
import { CAVITY, centre, clip, findSpots, LIP, lipHeights, minHalf, MOUTH, WALL, type Size, type Spot } from "./clip.ts"
import { grip, inBump, ROOM } from "./grip.ts"
import { EMPTY, at, type Doc } from "./doc.ts"

export type Mesh = { positions: number[]; triangles: number[] }
export type Part = Mesh & { name: string; hex: string; z0: number; z1: number; area: number }
export type Body = { name: string; parts: Part[]; origin: [number, number]; size: [number, number, number] }

export const BASE_THICKNESS = 3
const MIN_TAB = 6
/** Distance between things on the print bed */
const APART = 8

// Point kinds per grid corner: the corner itself, its twin where it is split, bridge ends
// near either end of the edge going right (H) and up (V), and the cell's middle.
const CORNER = 0, TWIN = 1, H0 = 2, H1 = 3, V0 = 4, V1 = 5, MID = 6

/** A rectangular opening in the middle of a block of full cells: lower left cell, cells across and up, half its size in mm. */
export type Hole = { i: number; j: number; w: number; h: number; rx: number; ry: number }

/**
 * Extrudes a set of grid cells between two heights. `inside(i, j)`: j counts up.
 *
 * Where two cells touch only at a corner, `bridge` > 0 joins them with two small
 * triangles so the plastic holds together; otherwise the corner gets two separate
 * points, so no edge is ever shared by four faces.
 *
 * `filled`: all cells of the figure, if this is only one of its colours. Then a bridge goes only
 * where the figure itself touches at a corner, and belongs to the colour of the lower cell.
 */
export function extrude(xs: number[], ys: number[], inside: (i: number, j: number) => boolean, z0: number, z1: number, bridge: number, holes: Hole[] = [], filled = inside) {
  const nx = xs.length - 1, ny = ys.length - 1
  const within = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < ny
  const full = (i: number, j: number) => within(i, j) && inside(i, j)
  const any = (i: number, j: number) => within(i, j) && filled(i, j)
  const base = (i: number, j: number) => (j * (nx + 1) + i) * 8
  const points: [number, number][] = [], ids = new Map<number, number>()
  const point = (key: number, x: number, y: number) => {
    let n = ids.get(key)
    if (n === undefined) { ids.set(key, (n = points.length)); points.push([x, y]) }
    return n
  }
  const split = new Uint8Array((nx + 1) * (ny + 1))
  const polys: number[][] = []

  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const sw = full(i - 1, j - 1), se = full(i, j - 1), nw = full(i - 1, j), ne = full(i, j)
    if (!sw && !se && !nw && !ne) continue
    const a = any(i - 1, j - 1), b = any(i, j - 1)
    if (!bridge || a === b || a !== any(i, j) || b !== any(i - 1, j)) {
      if (sw === ne && se === nw && sw !== se) split[j * (nx + 1) + i] = 1
      continue
    }
    if (!sw && !se) continue
    const x = xs[i]!, y = ys[j]!, c = point(base(i, j), x, y)
    const e = () => point(base(i, j) + H0, x + bridge, y), w = () => point(base(i - 1, j) + H1, x - bridge, y)
    const n = () => point(base(i, j) + V0, x, y + bridge), s = () => point(base(i, j - 1) + V1, x, y - bridge)
    if (sw) polys.push([c, s(), e()], [c, n(), w()])
    else polys.push([c, e(), n()], [c, w(), s()])
  }

  let area = polys.length * bridge * bridge / 2
  const extra = (key: number) => { const n = ids.get(key); return n === undefined ? [] : [n] }
  holes.forEach((o, k) => {
    // Twins as for the cells below: the upper corners of the block may be split
    const corner = (i: number, j: number) => point(base(i, j) + (split[j * (nx + 1) + i] && j === o.j + o.h ? TWIN : CORNER), xs[i]!, ys[j]!)
    const across = (j: number) => Array.from({ length: o.w }, (_, i) => [corner(o.i + i, j), ...extra(base(o.i + i, j) + H0), ...extra(base(o.i + i, j) + H1)]).flat()
    const upward = (i: number) => Array.from({ length: o.h }, (_, j) => [corner(i, o.j + j), ...extra(base(i, o.j + j) + V0), ...extra(base(i, o.j + j) + V1)]).flat()
    const [l, r, b, t] = [o.i, o.i + o.w, o.j, o.j + o.h], cx = (xs[l]! + xs[r]!) / 2, cy = (ys[b]! + ys[t]!) / 2
    const inner = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([x, y], c) => point(-1 - k * 4 - c, cx + x * o.rx, cy + y * o.ry))
    const se = corner(r, b), ne = corner(r, t), nw = corner(l, t)
    const sides = [[...across(b), se], [...upward(r), ne], [...across(t), ne].reverse(), [...upward(l), nw].reverse()]
    sides.forEach((side, c) => {
      const a = inner[c]!
      for (let m = 0; m + 1 < side.length; m++) polys.push([a, side[m]!, side[m + 1]!])
      polys.push([a, side.at(-1)!, inner[(c + 1) % 4]!])
    })
    area += (xs[r]! - xs[l]!) * (ys[t]! - ys[b]!) - 4 * o.rx * o.ry
  })
  const cut = (i: number, j: number) => holes.some((o) => i >= o.i && j >= o.j && i < o.i + o.w && j < o.j + o.h)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!full(i, j) || cut(i, j)) continue
    area += (xs[i + 1]! - xs[i]!) * (ys[j + 1]! - ys[j]!)
    const at = (ci: number, cj: number) =>
      point(base(ci, cj) + (split[cj * (nx + 1) + ci] && j < cj ? TWIN : CORNER), xs[ci]!, ys[cj]!)
    const ring = [
      at(i, j), ...extra(base(i, j) + H0), ...extra(base(i, j) + H1),
      at(i + 1, j), ...extra(base(i + 1, j) + V0), ...extra(base(i + 1, j) + V1),
      at(i + 1, j + 1), ...extra(base(i, j + 1) + H1), ...extra(base(i, j + 1) + H0),
      at(i, j + 1), ...extra(base(i, j) + V1), ...extra(base(i, j) + V0),
    ]
    if (ring.length === 4) { polys.push([ring[0]!, ring[1]!, ring[2]!], [ring[0]!, ring[2]!, ring[3]!]); continue }
    const m = point(base(i, j) + MID, (xs[i]! + xs[i + 1]!) / 2, (ys[j]! + ys[j + 1]!) / 2)
    ring.forEach((a, k) => polys.push([m, a, ring[(k + 1) % ring.length]!]))
  }

  const N = points.length, positions: number[] = [], triangles: number[] = [], rim = new Set<number>()
  for (const z of [z0, z1]) for (const [x, y] of points) positions.push(x, y, z)
  for (const p of polys) {
    const [a, b, c] = p as [number, number, number]
    triangles.push(a + N, b + N, c + N, a, c, b)
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) if (!rim.delete(v * N + u)) rim.add(u * N + v)
  }
  for (const e of rim) {
    const a = Math.floor(e / N), b = e % N
    triangles.push(a, b, b + N, a, b + N, a + N)
  }
  return { positions, triangles, area }
}

const luma = (hex: string) => {
  const n = parseInt(hex.slice(1), 16)
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
}
export const usedColours = (d: Doc) => d.palette.filter((s) => d.cells.includes(s.key))

/** Best look: from the side, every pixel shows its own colour. */
export const bestLook = (d: Doc) => d.print.coreHex === "auto" && d.print.back !== "plain"

/** The colours of all pixels with a free side, most common first. No other colour can be seen from the side. */
export function outlineColours(d: Doc): string[] {
  const count = new Map<string, number>(), hex = new Map(d.palette.map((s) => [s.key, s.hex]))
  for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
    const h = hex.get(at(d, x, y))
    if (h && [at(d, x - 1, y), at(d, x + 1, y), at(d, x, y - 1), at(d, x, y + 1)].includes(EMPTY)) count.set(h, (count.get(h) ?? 0) + 1)
  }
  // Equal counts in a fixed order, so that a mirrored half gets the same colours
  return [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([h]) => h)
}

/** What is behind the relief: a chosen colour, the main colour of the outline for the best look, or the darkest colour in use */
export const coreColour = (d: Doc) =>
  d.print.coreHex.startsWith("#") ? d.print.coreHex
    : (bestLook(d) ? outlineColours(d)[0] : null) ?? usedColours(d).map((s) => s.hex).sort((a, b) => luma(a) - luma(b))[0] ?? "#1d1f24"

/**
 * The colours of the outline go all the way through, with no plate behind them. The others cannot be seen from
 * the side, so behind their relief is the main colour of the outline, which saves filament changes. If the outline
 * has only one colour, that makes a plate.
 */
export const goesThrough = (d: Doc) => bestLook(d) && outlineColours(d).length > 1

/** Whole-pixel tab under the feet that plugs into the base. */
function tabSpan(d: Doc): { row: number; from: number; to: number } | null {
  let row = d.h - 1
  while (row >= 0 && !/[^.]/.test(d.cells.slice(row * d.w, (row + 1) * d.w))) row--
  if (row < 0) return null
  const line = d.cells.slice(row * d.w, (row + 1) * d.w)
  let from = line.search(/[^.]/), to = d.w - 1
  while (line[to] === EMPTY) to--
  const { pixel, baseDiameter } = d.print, most = baseDiameter * 0.7
  while ((to - from + 1) * pixel < MIN_TAB && (to - from + 3) * pixel <= most) { from--; to++ }
  while ((to - from + 1) * pixel > most && to - from >= 2) { from++; to-- }
  return { row, from, to }
}

export type Model = {
  front: Body
  /** The mirrored half for the other side, printed face up like the front */
  back: Body | null
  /** All clips side by side as they are printed, and where the middle of each one goes, in front coordinates */
  clips: { body: Body; at: { x: number; y: number; turned: boolean }[]; height: number } | null
  base: Body | null
  /** Where a half stands, in its own print coordinates: x centre, y of the sole */
  foot: { x: number; y: number }
  /** Thickness of everything behind the relief, both halves together */
  thick: number
  core: string
}
type Pt = [number, number]

export const bodies = (m: Model): Body[] => [m.front, m.back, m.base, m.clips?.body].filter((b): b is Body => !!b)

function bounds(parts: Part[]) {
  const box = [Infinity, Infinity, 0, -Infinity, -Infinity, 0] as [number, number, number, number, number, number]
  for (const part of parts) for (let i = 0; i < part.positions.length; i += 3) for (let a = 0; a < 3; a++) {
    box[a] = Math.min(box[a]!, part.positions[i + a]!)
    box[a + 3] = Math.max(box[a + 3]!, part.positions[i + a]!)
  }
  return box
}
const body = (name: string, parts: Part[]): Body => {
  const b = bounds(parts)
  return { name, parts, origin: [b[0], b[1]], size: [b[3] - b[0], b[4] - b[1], b[5]] }
}
const mirrored = (d: Doc): Doc => ({
  ...d, cells: Array.from({ length: d.h }, (_, y) => [...d.cells.slice(y * d.w, (y + 1) * d.w)].reverse().join("")).join(""),
})

/** Everything lies face up at z = 0, ready to print. y = 0 is the lower edge of the canvas. */
export function build(d: Doc): Model | null {
  const p = d.print, tab = tabSpan(d)
  if (!tab) return null
  const px = p.pixel, core = coreColour(d), double = p.back === "double"
  const plate = double ? Math.max(p.core, minHalf(p.layer)) : p.core
  const found = double ? findSpots(d) : null
  // A socket stops two layers below the relief, so nothing shows through.
  const depth = plate - 2 * p.layer
  const thick = double ? 2 * plate : plate + (p.back === "picture" ? 2 * p.layer : 0)
  const make = (doc: Doc, name: string, spots: Spot[] = []) => half(doc, name, core, plate, found ? { size: found.size, spots, depth } : null)
  return {
    core, thick,
    foot: { x: ((tab.from + tab.to + 1) / 2) * px, y: (d.h - 1 - tab.row) * px },
    front: make(d, double ? `${d.name} front` : d.name, found?.spots),
    back: double ? make(mirrored(d), `${d.name} back`, found?.spots.map((s) => ({ ...s, x: d.w - s.x - s.w }))) : null,
    clips: found && clips(d, core, found.size, found.spots, depth),
    base: p.stand === "base" ? buildBase(d, (tab.to - tab.from + 1) * px, thick, core) : null,
  }
}

function half(d: Doc, name: string, core: string, plate: number, sockets: { size: Size; spots: Spot[]; depth: number } | null): Body {
  const p = d.print, px = p.pixel, tab = tabSpan(d)!, stand = p.stand === "base"
  const pad = stand ? Math.max(0, -tab.from, tab.to - d.w + 1) : 0
  const sole = d.h - 1 - tab.row
  // Grid rows count up from the sole; row 0 is the tab, which may be deeper than a pixel.
  const xs = Array.from({ length: d.w + 2 * pad + 1 }, (_, i) => (i - pad) * px)
  const ys = [sole * px - (BASE_THICKNESS - p.layer), ...Array.from({ length: d.h - sole + 1 }, (_, j) => (j + sole) * px)]
  const key = (i: number, j: number) => (j < 1 ? EMPTY : at(d, i - pad, d.h - sole - j))
  const isTab = (i: number, j: number) => stand && j === 0 && i - pad >= tab.from && i - pad <= tab.to
  const solid = (i: number, j: number) => key(i, j) !== EMPTY || isTab(i, j)
  const bridge = px * 0.45
  const skin = p.back === "picture" ? 2 * p.layer : 0
  const top = skin + plate
  const parts: Part[] = []
  type Cells = (i: number, j: number) => boolean
  const add = (label: string, hex: string, z0: number, z1: number, inside: Cells, b: number, holes: Hole[] = [], filled?: Cells, grid: [number[], number[]] = [xs, ys]) => {
    const m = extrude(...grid, inside, +z0.toFixed(3), +z1.toFixed(3), b, holes, filled)
    if (m.triangles.length) parts.push({ name: label, hex, z0, z1, ...m })
  }
  const { mouth, lip } = lipHeights(p.layer)
  const slabs = sockets ? ([["socket mouths", 0, mouth, MOUTH], ["socket lips", mouth, lip, LIP], ["sockets", lip, sockets.depth, CAVITY]] as const) : []
  const opening = (s: Spot, r: number): Hole => {
    const long = sockets!.size.length / 2
    return { i: s.x + pad, j: d.h - sole - s.y - s.h + 1, w: s.w, h: s.h, rx: s.turned ? r : long, ry: s.turned ? long : r }
  }
  const covers = (o: Hole, i: number, j: number) => i >= o.i && j >= o.j && i < o.i + o.w && j < o.j + o.h

  if (goesThrough(d)) {
    // The tab continues the colours of the feet, so that it does not break off where two colours meet.
    const feet = Array.from({ length: d.w }, (_, x) => x).filter((x) => at(d, x, tab.row) !== EMPTY)
    const under = (x: number) => at(d, feet.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a)), tab.row)
    const nx = xs.length - 1, ny = ys.length - 1
    const outline = outlineColours(d), used = usedColours(d), seen = new Set(used.filter((s) => outline.includes(s.hex)).map((s) => s.key))
    const main = used.find((s) => s.hex === outline[0])!.key
    const drawn = Array.from({ length: nx * ny }, (_, n) => { const i = n % nx, j = Math.floor(n / nx); return isTab(i, j) ? under(i - pad) : key(i, j) })
    /** The same behind the relief, where hidden colours give way to the main one */
    const behind = drawn.map((k) => (k === EMPTY || seen.has(k) ? k : main))
    const filled: Cells = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && drawn[j * nx + i] !== EMPTY
    const of = (keys: string[], k: string): Cells => (i, j) => keys[j * nx + i] === k

    // The block around a socket is in one colour as far as it cannot be seen. If more than one colour
    // of the outline reaches it, each keeps its piece of the wall.
    const blocks = (sockets?.spots ?? []).map((spot) => {
      const o = opening(spot, 0), cells = Array.from({ length: o.w * o.h }, (_, n) => [o.i + (n % o.w), o.j + Math.floor(n / o.w)] as const)
      const bare = cells.filter(([i, j]) => [key(i - 1, j), key(i + 1, j), key(i, j - 1), key(i, j + 1)].includes(EMPTY))
      const walls = new Set(bare.map(([i, j]) => behind[j * nx + i]!)), fill = walls.size === 1 ? [...walls][0]! : main
      for (const c of cells) if (!bare.includes(c)) behind[c[1] * nx + c[0]] = fill
      return { spot, fill, mixed: walls.size > 1, keys: new Set([fill, ...walls]) }
    })
    const mixed = blocks.filter((b) => b.mixed)
    /** The pieces of one colour in such a block: a grid of its own, with lines along the opening */
    const wall = (label: string, hex: string, k: string, z0: number, z1: number, o: Hole) => {
      const cut = (v: number[], from: number, n: number, r: number) => {
        const lines = Array.from({ length: n + 3 }, (_, c) => { const i = from - 1 + c; return v[i] ?? (i < 0 ? v[0]! + i * px : v.at(-1)! + (i - v.length + 1) * px) })
        const centre = (lines[1]! + lines[n + 1]!) / 2
        const all = [...lines, ...[centre - r, centre + r].filter((a) => lines.every((b) => Math.abs(a - b) > 1e-3))].sort((a, b) => a - b)
        const mids = all.slice(1).map((a, i) => (a + all[i]!) / 2)
        return { all, pixel: mids.map((m) => from - 1 + lines.findLastIndex((a) => a < m)), open: mids.map((m) => Math.abs(m - centre) < r) }
      }
      const x = cut(xs, o.i, o.w, o.rx), y = cut(ys, o.j, o.h, o.ry)
      add(`${label}, socket walls`, hex, z0, z1, (i, j) => covers(o, x.pixel[i]!, y.pixel[j]!) && !(x.open[i] && y.open[j]) && of(behind, k)(x.pixel[i]!, y.pixel[j]!),
        Math.min(bridge, WALL - 0.05), [], (i, j) => filled(x.pixel[i]!, y.pixel[j]!), [x.all, y.all])
    }

    const changed = new Set(drawn.flatMap((k, n) => (k === behind[n] ? [] : [k, behind[n]!])))
    for (const { key: k, name: label, hex, height } of used) {
      const mine = blocks.filter((b) => b.keys.has(k))
      if (!mine.length && !changed.has(k)) { add(label, hex, 0, top + height, of(drawn, k), bridge, [], filled); continue }
      if (skin) add(`${label} (back)`, hex, 0, skin, of(drawn, k), bridge, [], filled)
      const holes = mine.filter((b) => !b.mixed), rest: Cells = (i, j) => of(behind, k)(i, j) && !mixed.some((b) => covers(opening(b.spot, 0), i, j))
      // One solid where no opening is in the way: a drawing full of colours is large enough.
      const joined = mine.length > 0 && !holes.length
      if (joined) add(`${label} beside sockets`, hex, 0, top, rest, bridge, [], filled)
      for (const [what, z0, z1, r] of mine.length ? slabs : []) {
        if (holes.length) add(`${label}, ${what}`, hex, z0, z1, rest, bridge, holes.map((b) => opening(b.spot, r)), filled)
        for (const b of mine) if (b.mixed) wall(label, hex, k, z0, z1, opening(b.spot, r))
      }
      add(`${label} inside`, hex, mine.length ? sockets!.depth : skin, top, joined ? (i, j) => of(behind, k)(i, j) && !rest(i, j) : of(behind, k), bridge, [], filled)
      add(label, hex, top, top + height, (i, j) => key(i, j) === k, bridge, [], (i, j) => key(i, j) !== EMPTY)
    }
    return body(name, parts)
  }

  if (sockets) {
    for (const [what, z0, z1, r] of slabs) add(`Plate, ${what}`, core, z0, z1, solid, bridge, sockets.spots.map((s) => opening(s, r)))
    add("Plate", core, sockets.depth, top, solid, bridge)
  } else add("Plate", core, skin, top, solid, bridge)
  if (skin && stand) add("Tab", core, 0, skin, isTab, 0)
  for (const s of usedColours(d)) {
    if (skin) add(`${s.name} (back)`, s.hex, 0, skin, (i, j) => key(i, j) === s.key, 0)
    add(s.name, s.hex, top, top + s.height, (i, j) => key(i, j) === s.key, 0)
  }
  return body(name, parts)
}

function clips(d: Doc, hex: string, size: Size, spots: Spot[], depth: number) {
  const one = clip(size, d.print.layer, depth, d.print.gap), dx = one.length + 3, dy = one.width + 3
  const parts = spots.map((_, i): Part => ({
    name: `Clip ${i + 1}`, hex, z0: 0, z1: one.height, area: one.area, triangles: one.triangles,
    positions: one.positions.map((v, k) => (k % 3 === 0 ? v + (i % 2) * dx : k % 3 === 1 ? v + (i >> 1) * dy : v)),
  }))
  const at = spots.map((s) => { const [x, y] = centre(d, s); return { x, y, turned: s.turned } })
  return { body: body(`${d.name} clips`, parts), at, height: one.height }
}

/** A round base made of pixels, with a slot and the fingers that grip the tab in it. Centred on the origin. */
function buildBase(d: Doc, tabWidth: number, thick: number, core: string): Body {
  const px = d.print.pixel, r = d.print.baseDiameter / 2, n = Math.max(3, Math.round((2 * r) / px))
  const sx = tabWidth / 2 + d.print.gap + ROOM, sy = thick / 2 + d.print.gap + ROOM
  const pixelCentre = (v: number) => (Math.floor(v / px + n / 2) - n / 2 + 0.5) * px
  const covers = (x: number, y: number) => Math.hypot(pixelCentre(x), pixelCentre(y)) <= r
  const g = grip(sx, sy, d.print.gap, d.print.layer, BASE_THICKNESS, covers)
  const lines = (cuts: number[]) => {
    const own = cuts.toSorted((a, b) => a - b).filter((v, i, all) => !i || v - all[i - 1]! > 1e-3)
    const grid = Array.from({ length: n + 1 }, (_, i) => (i - n / 2) * px)
    return [...grid.filter((v) => own.every((c) => Math.abs(v - c) > 1e-3)), ...own].sort((a, b) => a - b)
  }
  const both = (cuts: number[]) => lines(cuts.flatMap((v) => [-v, v]))
  const xs = both([sx, ...(g?.xs ?? [])])
  const mid = (v: number[], i: number) => (v[i]! + v[i + 1]!) / 2
  const parts = (g?.levels ?? [{ z0: 0, z1: BASE_THICKNESS, bump: 0 }]).filter((l) => l.z1 - l.z0 > 1e-3).map(({ z0, z1, bump }, k): Part => {
    const ys = both([sy, sy - bump, ...(g?.ys ?? [])])
    const inside = (i: number, j: number) => {
      const x = mid(xs, i), y = mid(ys, j)
      if (Math.abs(x) < sx && Math.abs(y) < sy) return inBump(x, y, sy, bump)
      return !g?.empty(x, y) && covers(x, y)
    }
    return { name: k ? `Base, step ${k + 1}` : "Base", hex: d.print.baseHex === "auto" ? core : d.print.baseHex, z0, z1, ...extrude(xs, ys, inside, z0, z1, 0) }
  })
  return body(`${d.name} base`, parts)
}

/** Side by side in rows, lower left corner at 0, 0. A row is as wide as a 180 mm bed allows. */
export function layout(m: Model): { places: { body: Body; x: number; y: number }[]; size: Pt } {
  const all = bodies(m), widest = Math.max(165, ...all.map((b) => b.size[0]))
  const lines: { list: Body[]; w: number; h: number }[] = []
  for (const b of all) {
    const line = lines.at(-1)
    if (line && line.w + APART + b.size[0] <= widest) { line.list.push(b); line.w += APART + b.size[0]; line.h = Math.max(line.h, b.size[1]) }
    else lines.push({ list: [b], w: b.size[0], h: b.size[1] })
  }
  const W = Math.max(...lines.map((l) => l.w)), H = lines.reduce((h, l) => h + l.h, APART * (lines.length - 1))
  const places: { body: Body; x: number; y: number }[] = []
  let y = H
  for (const l of lines) {
    let x = (W - l.w) / 2
    y -= l.h
    for (const b of l.list) { places.push({ body: b, x, y: y + (l.h - b.size[1]) / 2 }); x += b.size[0] + APART }
    y -= APART
  }
  return { places, size: [W, H] }
}

export type Report = {
  /** Finished size in mm: width, height standing up, thickness */
  size_mm: [number, number, number]
  filaments: string[]
  layers: number
  /** Lower bound for a single-nozzle printer with a filament changer */
  filament_changes: number
  grams: number
  /** Must fix / should know */
  problems: string[]
  notes: string[]
  /** Pixels that would fall off, as [x, y] */
  loose: [number, number][]
}

/** Lower bound: in every layer, each filament is loaded once. */
export function filamentChanges(d: Doc, m: Model): number {
  const all = bodies(m).flatMap((b) => b.parts), layers = Math.round(Math.max(...bodies(m).map((b) => b.size[2])) / d.print.layer)
  let changes = 0
  for (let l = 0; l < layers; l++) {
    const z = (l + 0.5) * d.print.layer
    changes += Math.max(0, new Set(all.filter((q) => q.z0 < z && q.z1 > z).map((q) => q.hex)).size - 1)
  }
  return changes
}

export function report(d: Doc, m: Model | null = build(d)): Report {
  if (!m) return { size_mm: [0, 0, 0], filaments: [], layers: 0, filament_changes: 0, grams: 0, problems: ["Nothing is drawn yet."], notes: [], loose: [] }
  const p = d.print, all = bodies(m).flatMap((b) => b.parts)
  const filaments = [...new Set(all.map((q) => q.hex))]
  const layers = Math.round(Math.max(...bodies(m).map((b) => b.size[2])) / p.layer)
  const grams = all.reduce((g, q) => g + q.area * (q.z1 - q.z0), 0) * 0.00124

  // Pieces that touch, corners included (corners are bridged). The tab joins the feet above it.
  const tab = tabSpan(d)!, seen = new Uint8Array(d.w * d.h), pieces: [number, number][][] = []
  let cornerOnly = 0
  const isFoot = (x: number, y: number) => p.stand === "base" && y === tab.row && x >= tab.from && x <= tab.to && at(d, x, y) !== EMPTY
  for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
    const a = at(d, x, y) !== EMPTY, b = at(d, x + 1, y) !== EMPTY, c = at(d, x, y + 1) !== EMPTY, e = at(d, x + 1, y + 1) !== EMPTY
    if (a === e && b === c && a !== b) cornerOnly++
    if (!a || seen[y * d.w + x]) continue
    const piece: [number, number][] = [[x, y]]
    seen[y * d.w + x] = 1
    let feetDone = false
    for (const [cx, cy] of piece) {
      const next: [number, number][] = []
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) next.push([cx + dx, cy + dy])
      if (!feetDone && isFoot(cx, cy)) { feetDone = true; for (let fx = tab.from; fx <= tab.to; fx++) next.push([fx, cy]) }
      for (const [u, v] of next) if (at(d, u, v) !== EMPTY && !seen[v * d.w + u]) { seen[v * d.w + u] = 1; piece.push([u, v]) }
    }
    pieces.push(piece)
  }
  pieces.sort((a, b) => b.length - a.length)
  const loose = pieces.slice(1).flat()
  const problems: string[] = [], notes: string[] = []
  if (loose.length) problems.push(`${pieces.length - 1} loose ${pieces.length === 2 ? "piece is" : "pieces are"} not attached to the mini (${loose.length} px).`)
  if (p.pixel < 0.8) problems.push(`Pixels of ${p.pixel} mm are too fine for a 0.4 mm nozzle. Use 0.8 mm or more.`)
  if (p.stand === "base") {
    let sum = 0, n = 0
    for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) if (at(d, x, y) !== EMPTY) { sum += (x + 0.5) * p.pixel; n++ }
    if (Math.abs(sum / n - m.foot.x) > p.baseDiameter * 0.35) problems.push("The mini leans past the edge of its base. Move the feet under the body or use a larger base.")
    if ((tab.to - tab.from + 1) * p.pixel < 3) notes.push("The tab for the base is narrow. A larger base allows a wider tab.")
  }
  if (cornerOnly) notes.push(`${cornerOnly} ${cornerOnly === 1 ? "corner joint gets" : "corner joints get"} a small bridge so pixels that touch only diagonally hold together.`)
  if (filaments.length > 4) notes.push(`${filaments.length} filaments: more than one 4-slot AMS holds.`)
  const own = goesThrough(d) ? outlineColours(d) : [m.core]
  if (usedColours(d).some((s) => s.height < 2 * p.layer - 1e-6 && !own.includes(s.hex))) notes.push("A colour only one layer high may let the colour behind it show through.")
  if (p.back === "double") notes.push(m.clips
    ? `Two halves: press ${m.clips.at.length === 1 ? "the clip" : `each of the ${m.clips.at.length} clips`} into one half until it snaps in, then push the other half on.`
    : "The figure is too slim for clips. Glue the two halves together, or choose a one-piece back.")
  if (Math.max(...layout(m).size) > 175) notes.push("This needs a print bed larger than 180 mm.")
  const relief = m.front.size[2] - (p.back === "double" ? m.thick / 2 : m.thick)
  const tabDepth = m.base ? BASE_THICKNESS - p.layer : 0
  return {
    size_mm: [m.front.size[0], m.front.size[1] - tabDepth + (m.base ? BASE_THICKNESS : 0), m.thick + relief * (p.back === "double" ? 2 : 1)].map((v) => +v.toFixed(1)) as Report["size_mm"],
    filaments, layers, filament_changes: filamentChanges(d, m), grams: +grams.toFixed(1), problems, notes, loose,
  }
}
