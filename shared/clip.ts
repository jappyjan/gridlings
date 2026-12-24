// The spring clips that hold two halves together, and the sockets they snap into.
//
// Printers miss a size by a tenth or two, so nothing here relies on an exact fit:
//
//      ___________        A clip is a U lying flat: two long arms that bend sideways, inside
//     |  _________\__     their layers, where printed plastic is springy. Near the open end
//     | |                 each arm carries a barb.
//     | |_________ __
//     |___________/       A socket is narrow at the mouth and wider inside. The mouth is on the
//                         print bed, so that undercut needs no support.
//
// Pushing a half on squeezes the arms together; behind the lip they spring open. From then on
// the lip holds the barb by its shape, not by friction. The underside of the barb slopes, so the
// spring keeps pulling the halves together however far it has to open to touch the lip.
import { at, EMPTY, type Doc } from "./doc.ts"

type Pt = [number, number]
/** A block of full pixels that holds one socket. x, y: its upper left pixel. */
export type Spot = { x: number; y: number; w: number; h: number; turned: boolean }
/** Sizes in mm. "Half" sizes count from the middle line of the clip. */
export type Size = { block: number; length: number; bite: number }

/** Plastic left around a socket */
export const WALL = 0.6
const BLOCK_WIDTH = 4.8
/** Half the width of the socket: behind the lip, and at the lip */
export const CAVITY = BLOCK_WIDTH / 2 - WALL, LIP = CAVITY - 0.35
/** Longer arms bend more easily, so the long clip can bite deeper. */
const SIZES: Size[] = [{ block: 8, length: 6.8, bite: 0.3 }, { block: 6.4, length: 5.2, bite: 0.2 }]
/** Two lines of a 0.4 mm nozzle */
const ARM = 0.85
/** Air at each end of a clip. The width centres it, so this only has to be enough. */
const END = 0.25
/** The fit gap the clip is drawn for */
const USUAL_GAP = 0.1

export const up = (mm: number, layer: number) => +(Math.ceil(mm / layer - 1e-6) * layer).toFixed(3)
const down = (mm: number, layer: number) => +(Math.floor(mm / layer + 1e-6) * layer).toFixed(3)

/** A half thinner than this has no room for clips. */
export const minHalf = (layer: number) => up(2.4, layer)

/** Heights above the face where the halves meet. The first layer bulges, so the mouth is wider there. */
export const lipHeights = (layer: number) => ({ mouth: up(0.2, layer), lip: up(0.6, layer) })
export const MOUTH = LIP + 0.2

/** Up to four places for clips, far apart, lying both ways if possible: each clip centres its halves across its arms. */
export function findSpots(d: Doc): { size: Size; spots: Spot[] } | null {
  const px = d.print.pixel, cells = (mm: number) => Math.ceil(mm / px - 1e-6)
  let best: { size: Size; spots: Spot[] } | null = null
  for (const size of SIZES) {
    const all: Spot[] = []
    for (const turned of [false, true]) {
      const [w, h] = turned ? [cells(BLOCK_WIDTH), cells(size.block)] : [cells(size.block), cells(BLOCK_WIDTH)]
      for (let y = 0; y + h <= d.h; y++) for (let x = 0; x + w <= d.w; x++) {
        let full = true
        for (let j = 0; full && j < h; j++) for (let i = 0; full && i < w; i++) full = at(d, x + i, y + j) !== EMPTY
        if (full) all.push({ x, y, w, h, turned })
      }
    }
    if (!all.length) continue
    const far = (a: Spot, b: Spot) => Math.max(Math.abs(a.x + a.w / 2 - b.x - b.w / 2), Math.abs(a.y + a.h / 2 - b.y - b.h / 2))
    const apart = (a: Spot, b: Spot) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y
    // Start near the middle of the topmost row, then keep adding the spot farthest from all others.
    const top = Math.min(...all.map((s) => s.y)), first = all.filter((s) => s.y === top), spots = [first[first.length >> 1]!]
    while (spots.length < 4) {
      const free = all.filter((s) => spots.every((c) => apart(s, c)))
      const other = free.filter((s) => s.turned !== spots.at(-1)!.turned), from = other.length ? other : free
      if (!from.length) break
      const gap = (s: Spot) => Math.min(...spots.map((c) => far(s, c)))
      spots.push(from.reduce((a, b) => (gap(b) > gap(a) + 1e-6 ? b : a)))
    }
    if (!best || (best.spots.length < 2 && spots.length > best.spots.length)) best = { size, spots }
  }
  return best
}

/** Middle of a spot in mm, y counting up from the lower edge of the canvas. */
export const centre = (d: Doc, s: Spot): Pt => [(s.x + s.w / 2) * d.print.pixel, (d.h - s.y - s.h / 2) * d.print.pixel]

/**
 * One clip as it is printed, open end to the right, centred on 0, 0. The two ends are alike, so it goes in either way.
 * `gap` is the fit gap: a larger one makes slimmer clips and leaves the sockets as they are, so
 * a printed figure never has to be printed again to change the fit.
 */
export function clip(size: Size, layer: number, depth: number, gap: number) {
  const { lip } = lipHeights(layer), half = down(Math.min(lip + 1.1, depth - 0.2), layer), T = size.length - 2 * END
  const ease = Math.min(0.2, Math.max(-0.1, gap - USUAL_GAP))
  const root = LIP - 0.2 - ease, tip = LIP - 0.05 - ease, barb = size.bite + 0.05
  const plain = (x: number) => root + ((tip - root) * x) / T
  // Distance from the middle plane, how far the barb stands out there, how far the whole outline draws back
  const levels: [number, number, number][] = [[lip - 0.25, 0, 0], [lip + 0.35, barb, 0], [lip + 0.5, barb, 0], [half, -0.1, 0.1]]
  const rings = [...levels.toReversed().map(([s, b, q]) => [half - s, b, q] as const), ...levels.map(([s, b, q]) => [half + s, b, q] as const)]
  const xb = T * 0.55, xf = T - 0.5
  const outline = (b: number, q: number): Pt[] => {
    const upper: Pt[] = [
      [ARM, root - ARM - 0.25], [ARM + 0.4, root - ARM], [T - q, tip - ARM],
      [T - q, tip + b - q], [xf, plain(xf) + b - q], [xb, plain(xb) - q], [q, root - q],
    ]
    return [...upper.toReversed().map(([x, y]): Pt => [x, -y]), ...upper]
  }
  const positions: number[] = [], triangles: number[] = [], n = 14
  for (const [z, b, q] of rings) for (const [x, y] of outline(b, q)) positions.push(x - T / 2, y, z)
  for (let k = 0; k + 1 < rings.length; k++) for (let c = 0; c < n; c++) {
    const a = k * n + c, b = k * n + ((c + 1) % n)
    triangles.push(a, b, b + n, a, b + n, a + n)
  }
  const cap = [[2, 3, 4], [1, 2, 4], [1, 4, 5], [0, 1, 5], [0, 5, 6], [0, 6, 7], [0, 7, 13], [13, 7, 8], [13, 8, 12], [12, 8, 9], [12, 9, 11], [11, 9, 10]]
  const t = (rings.length - 1) * n
  for (const [a, b, c] of cap as [number, number, number][]) triangles.push(a, c, b, t + a, t + b, t + c)
  const o = outline(0, 0), area = o.reduce((s, [x, y], i) => { const [u, v] = o[(i + 1) % n]!; return s + (x * v - u * y) / 2 }, 0)
  return { positions, triangles, area, height: 2 * half, length: T, width: 2 * (tip + barb) }
}
