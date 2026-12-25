// The drawing, and the only ways to change it. Browser, server and agents all
// go through apply(), so every copy of a drawing ends up identical.
import { decimal, english, sayIn, spoken, type Key, type Reason, type Said } from "./say.ts"

export const EMPTY = "."
export const MAX_SIDE = 64
export const MIN_SIDE = 4
export const MAX_COLOURS = 16

export type Swatch = { key: string; name: string; hex: string; height: number }
export type Print = {
  /** Side of one pixel, mm */
  pixel: number
  /** Thickness of everything behind the relief, mm */
  core: number
  /** Layer height, mm. Every height is a whole number of layers. */
  layer: number
  /**
   * "double": two halves with full relief, joined back to back with spring clips.
   * "picture": one piece, the drawing is printed flat into its back.
   * "plain": one piece, the back is one filament.
   */
  back: "double" | "picture" | "plain"
  /** Air on each side of the tab in the base, mm. More than usual also makes the base grip and the clips softer. */
  gap: number
  stand: "base" | "none"
  baseDiameter: number
  /** "auto" uses the filament of the plate, or the main colour of the outline if there is none. */
  baseHex: string
  /**
   * "auto": every colour at the edge of the figure goes all the way through. Behind the others is the main colour
   * of the outline, because it cannot be seen there. With a plain back it is the same as "darkest".
   * "darkest", or a colour: a solid plate of it behind the drawing, which needs far fewer filament changes.
   */
  coreHex: string
}
export type Doc = { name: string; w: number; h: number; cells: string; palette: Swatch[]; print: Print }

/** x, y, new key, and optionally: only if the pixel still has this key. */
export type Px = [x: number, y: number, key: string, onlyIf?: string]
export type Op =
  | { t: "px"; cells: Px[] }
  | { t: "swatch"; swatch: Swatch }
  | { t: "unswatch"; key: string }
  | { t: "size"; w: number; h: number; ox: number; oy: number }
  | { t: "print"; patch: Partial<Print> }
  | { t: "name"; name: string }
  /**
   * Name, print settings and colours exactly as given, also with heights that no other edit could give, and only those
   * that change: what is not named here may have been changed by others since. `order` of the colours, those not in it
   * last; `drop`: the ones that go; a setting that is null goes, too. Only the server makes these, see change() in
   * server/rooms.ts; cleanOps() refuses them.
   */
  | { t: "look"; name?: string; print: { [K in keyof Print]?: Print[K] | null }; swatches: Swatch[]; order: string[]; drop: string[] }

export const DEFAULT_PRINT: Print = {
  pixel: 1.6, core: 1.6, layer: 0.2, back: "double", gap: 0.1, stand: "base",
  baseDiameter: 25.6, baseHex: "auto", coreHex: "auto",
}

export const blank = (w = 16, h = 24, name = "Untitled mini"): Doc => ({
  name, w, h, cells: EMPTY.repeat(w * h),
  palette: [
    { key: "k", name: "Black", hex: "#1d1f24", height: 0.4 },
    { key: "w", name: "White", hex: "#f2f0e8", height: 0.8 },
    { key: "r", name: "Red", hex: "#c8372d", height: 0.8 },
    { key: "y", name: "Yellow", hex: "#f0b323", height: 1 },
  ],
  print: { ...DEFAULT_PRINT },
})

export const at = (d: Doc, x: number, y: number) =>
  x < 0 || y < 0 || x >= d.w || y >= d.h ? EMPTY : d.cells[y * d.w + x]!
export const rows = (d: Doc) => Array.from({ length: d.h }, (_, y) => d.cells.slice(y * d.w, (y + 1) * d.w))
export const swatchOf = (d: Doc, key: string) => d.palette.find((s) => s.key === key)

/** Something was refused. `why` says it in the language of whoever reads it; as an error of the program it is English. */
export class BadEdit extends Error {
  why: Reason
  constructor(...said: Said) { super(); this.why = said }
  get message() { return english(this.why) }
}
/** For a reason that is there already, or one that only agents get to see: those are plain English. */
export const because = (why: Reason): BadEdit => {
  const e = new BadEdit("no.notApplied")
  e.why = why
  return e
}
const bad = (...said: Said): never => { throw new BadEdit(...said) }
/** What a text about a wrong value calls it */
type What = Extract<Key, `what.${string}`>
const named = (what: What) => ({ say: [what] as const })

const num = (v: unknown, lo: number, hi: number, what: What) =>
  typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : bad("bad.range", { what: named(what), lo, hi })
const int = (v: unknown, lo: number, hi: number, what: What) =>
  Number.isInteger(num(v, lo, hi, what)) ? (v as number) : bad("bad.whole", { what: named(what) })
/** Rounding a limit to whole layers can lead past it, by half a layer at most. That still counts as the limit, or nothing
 * could be changed any more once it is stored. */
const sized = (v: unknown, lo: number, hi: number, what: What) =>
  num(typeof v !== "number" ? v : v > hi && v <= hi + 0.16 ? hi : lo > 0 && v < lo && v >= lo - 0.16 ? lo : v, lo, hi, what)
/** At most `most` characters, none cut in half, and none that turn the text around them. */
export const shorten = (v: string, most: number) =>
  v.slice(0, 1000).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, most).replace(/[\ud800-\udbff]$/, "")
const text = (v: unknown, what: What) =>
  typeof v === "string" ? shorten(v, 60) : bad("bad.text", { what: named(what) })
const oneOf = <T extends string>(v: unknown, all: readonly T[], what: What): T =>
  all.includes(v as T) ? (v as T) : bad("bad.oneOf", { what: named(what), all: all.join(", ") })

export const hexColour = (v: unknown, what: What = "what.colour"): string => {
  const m = typeof v === "string" && /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim())
  if (!m) return bad("bad.hex", { what: named(what) })
  const s = m[1]!.toLowerCase()
  return "#" + (s.length === 3 ? [...s].map((c) => c + c).join("") : s)
}
export const colourKey = (v: unknown): string =>
  typeof v === "string" && /^[A-Za-z0-9]$/.test(v) ? v : bad("bad.key")

/** A height as people read it: with a second decimal only if the layers need one. */
export const heightText = (mm: number, layer: number) => sayIn(spoken(), ["mm", { n: decimal(mm.toFixed(layer % 0.1 > 0.001 && layer % 0.1 < 0.099 ? 2 : 1)) }])
export const snap = (mm: number, layer: number) => +(Math.max(1, Math.round(mm / layer)) * layer).toFixed(3)

const cleanSwatch = (s: Swatch, layer: number): Swatch => ({
  key: colourKey(s?.key), name: text(s.name, "what.colourName") || "Colour",
  hex: hexColour(s.hex), height: snap(sized(s.height, 0, 6, "what.colourHeight"), layer),
})
const cleanPrint = (p: Print): Print => {
  const layer = num(p.layer, 0.08, 0.32, "what.layer")
  return {
    layer,
    pixel: num(p.pixel, 0.4, 5, "what.pixel"),
    core: snap(sized(p.core, 0.4, 6, "what.plate"), layer),
    back: oneOf(p.back, ["double", "picture", "plain"], "what.back"),
    gap: num(p.gap, 0, 0.5, "what.gap"),
    stand: oneOf(p.stand, ["base", "none"], "what.stand"),
    baseDiameter: num(p.baseDiameter, 15, 110, "what.baseDiameter"),
    baseHex: p.baseHex === "auto" ? "auto" : hexColour(p.baseHex, "what.baseColour"),
    coreHex: p.coreHex === "auto" || p.coreHex === "darkest" ? p.coreHex : hexColour(p.coreHex, "what.plateColour"),
  }
}
const MOST_PIXELS = MAX_SIDE * MAX_SIDE * 2
const isKey = (v: unknown): v is string => typeof v === "string" && (v === EMPTY || /^[A-Za-z0-9]$/.test(v))
const onCanvas = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < MAX_SIDE

/** Edits from outside, rebuilt from the fields we know, so nothing else is stored or passed on. */
export function cleanOps(ops: unknown): Op[] {
  if (!Array.isArray(ops)) return bad("bad.edits")
  if (ops.length > 200) bad("bad.manyEdits")
  return ops.map((op): Op => {
    switch (op?.t) {
      case "px": {
        if (!Array.isArray(op.cells) || op.cells.length > MOST_PIXELS) bad("bad.manyPixels")
        const cells: Px[] = []
        for (const c of op.cells) {
          if (!Array.isArray(c)) bad("bad.pixel")
          const [x, y, key, onlyIf] = c
          // apply() would skip these: skip, don't fail.
          if (!onCanvas(x) || !onCanvas(y) || !isKey(key) || (onlyIf != null && !isKey(onlyIf))) continue
          cells.push(onlyIf == null ? [x, y, key] : [x, y, key, onlyIf])
        }
        return { t: "px", cells }
      }
      case "swatch": {
        const s = op.swatch
        return { t: "swatch", swatch: { key: colourKey(s?.key), name: text(s.name, "what.colourName"), hex: hexColour(s.hex), height: sized(s.height, 0, 6, "what.colourHeight") } }
      }
      case "unswatch": return { t: "unswatch", key: colourKey(op.key) }
      case "size": return {
        t: "size", w: int(op.w, MIN_SIDE, MAX_SIDE, "what.width"), h: int(op.h, MIN_SIDE, MAX_SIDE, "what.height"),
        ox: int(op.ox, -MAX_SIDE, MAX_SIDE, "what.offset"), oy: int(op.oy, -MAX_SIDE, MAX_SIDE, "what.offset"),
      }
      case "print": {
        const patch: Record<string, unknown> = {}
        for (const k of Object.keys(DEFAULT_PRINT)) {
          const v = op.patch != null && Object.hasOwn(op.patch, k) ? op.patch[k] : undefined
          if (v === undefined) continue
          // apply() checks the ranges and choices. Colours are the only values it would tidy up first.
          patch[k] = (k === "baseHex" || k === "coreHex") && v !== "auto" && !(k === "coreHex" && v === "darkest") ? hexColour(v) : typeof v === "string" ? v.slice(0, 20) : num(v, -1e3, 1e3, "what.print")
        }
        return { t: "print", patch: patch as Partial<Print> }
      }
      case "name": return { t: "name", name: text(op.name, "what.name") }
      default: return bad("bad.unknownEdit")
    }
  })
}

// ---- a mini as a file ----

const FORMAT = "gridlings-mini", VERSION = 1
/** In bytes. A full one takes about 8 KB, or twice that when nicely indented. */
export const LARGEST_FILE = 64 * 1024

/** What the 3MF of a mini is called */
export const fileName = (d: Doc) =>
  (d.name.replaceAll("ß", "ss").normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "mini") + ".3mf"

/** Without history, names of people or anything else about the mini. */
export const toFile = (d: Doc) => JSON.stringify({ format: FORMAT, version: VERSION, mini: cleanDoc(d) }, null, 1) + "\n"

/** The drawing from a file, checked from top to bottom. */
export function fromFile(f: any): Doc {
  if (f?.format !== FORMAT || typeof f.version !== "number") return bad("file.none")
  if (f.version > VERSION) bad("file.newer")
  if (f.version !== VERSION) bad("file.version")
  try { return cleanDoc(f.mini) } catch (e) { throw e instanceof BadEdit ? new BadEdit("file.damaged", { why: typeof e.why === "string" ? e.why : { say: e.why } }) : e }
}

/**
 * A whole drawing from outside, rebuilt from the fields we know. It stays as it is, or is refused:
 * edits would round heights to whole layers, but opening a file must not change it.
 */
export function cleanDoc(d: any): Doc {
  if (!d || typeof d !== "object") return bad("file.noDrawing")
  const w = int(d.w, MIN_SIDE, MAX_SIDE, "what.width"), h = int(d.h, MIN_SIDE, MAX_SIDE, "what.height")
  if (!d.print || typeof d.print !== "object") bad("file.noPrint")
  const print = cleanPrint({ ...d.print, core: Math.max(0.4, Math.min(d.print.core, 6)) }), { layer } = print
  /** Rounding to layers, also several times, may have gone a little past what can be entered. */
  const exact = (v: unknown, lo: number, what: What) => num(v, lo, 6.5, what)
  print.core = exact(d.print.core, Math.min(0.4, snap(0.4, layer)), "what.plate")
  if (!Array.isArray(d.palette) || d.palette.length > MAX_COLOURS) bad("file.colours", { n: MAX_COLOURS })
  const palette = (d.palette as any[]).map((s): Swatch => ({ ...cleanSwatch({ ...s, height: 1 }, layer), height: exact(s?.height, layer / 2, "what.colourHeight") }))
  const keys = new Set(palette.map((s) => s.key))
  if (keys.size < palette.length) bad("file.sameKey")
  if (typeof d.cells !== "string" || d.cells.length !== w * h) return bad("file.pixels")
  for (const c of d.cells) if (c !== EMPTY && !keys.has(c)) bad("file.strange")
  return { name: text(d.name, "what.name") || "Untitled mini", w, h, cells: d.cells, palette, print }
}

/** Applies one edit. Returns the new drawing and the edits that undo it. */
export function apply(d: Doc, op: Op): { doc: Doc; inverse: Op[] } {
  switch (op?.t) {
    case "px": {
      if (!Array.isArray(op.cells) || op.cells.length > MOST_PIXELS) bad("bad.manyPixels")
      const cells = [...d.cells], back: Px[] = []
      for (const c of op.cells) {
        if (!Array.isArray(c)) bad("bad.pixel")
        const [x, y, key, onlyIf] = c
        // Someone may have cropped the canvas or removed the colour meanwhile: skip, don't fail.
        if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= d.w || y >= d.h) continue
        if (key !== EMPTY && !swatchOf(d, key)) continue
        const i = y * d.w + x, was = cells[i]!
        if (was === key || (onlyIf != null && was !== onlyIf)) continue
        cells[i] = key
        back.push([x, y, was, key])
      }
      if (!back.length) return { doc: d, inverse: [] }
      return { doc: { ...d, cells: cells.join("") }, inverse: [{ t: "px", cells: back.reverse() }] }
    }
    case "swatch": {
      const s = cleanSwatch(op.swatch, d.print.layer), old = swatchOf(d, s.key)
      if (old && JSON.stringify(old) === JSON.stringify(s)) return { doc: d, inverse: [] }
      if (!old && d.palette.length >= MAX_COLOURS) bad("bad.colours", { n: MAX_COLOURS })
      return {
        doc: { ...d, palette: old ? d.palette.map((p) => (p.key === s.key ? s : p)) : [...d.palette, s] },
        inverse: [old ? { t: "swatch", swatch: old } : { t: "unswatch", key: s.key }],
      }
    }
    case "unswatch": {
      const old = swatchOf(d, op.key)
      if (!old) return { doc: d, inverse: [] }
      const back: Px[] = []
      for (let i = 0; i < d.cells.length; i++) if (d.cells[i] === op.key) back.push([i % d.w, (i / d.w) | 0, op.key, EMPTY])
      return {
        doc: { ...d, palette: d.palette.filter((p) => p !== old), cells: d.cells.replaceAll(op.key, EMPTY) },
        inverse: [{ t: "swatch", swatch: old }, { t: "px", cells: back }],
      }
    }
    case "size": {
      const w = int(op.w, MIN_SIDE, MAX_SIDE, "what.width"), h = int(op.h, MIN_SIDE, MAX_SIDE, "what.height")
      const ox = int(op.ox, -MAX_SIDE, MAX_SIDE, "what.offset"), oy = int(op.oy, -MAX_SIDE, MAX_SIDE, "what.offset")
      if (w === d.w && h === d.h && !ox && !oy) return { doc: d, inverse: [] }
      let cells = ""
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cells += at(d, x - ox, y - oy)
      const lost: Px[] = []
      for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
        const k = at(d, x, y), nx = x + ox, ny = y + oy
        if (k !== EMPTY && (nx < 0 || ny < 0 || nx >= w || ny >= h)) lost.push([x, y, k, EMPTY])
      }
      const inverse: Op[] = [{ t: "size", w: d.w, h: d.h, ox: -ox, oy: -oy }]
      if (lost.length) inverse.push({ t: "px", cells: lost })
      return { doc: { ...d, w, h, cells }, inverse }
    }
    case "print": {
      const patch = op.patch ?? {}, print = cleanPrint({ ...d.print, ...patch })
      const undo = Object.fromEntries(Object.keys(patch).filter((k) => k in d.print).map((k) => [k, d.print[k as keyof Print]]))
      const palette = print.layer === d.print.layer ? d.palette : d.palette.map((s) => ({ ...s, height: snap(Math.min(6, s.height), print.layer) }))
      if (JSON.stringify(print) === JSON.stringify(cleanPrint(d.print))) return { doc: d, inverse: [] }
      // A new layer height rounds the colour heights, so undo has to bring those back too.
      const heights = d.palette.filter((s, i) => s.height !== palette[i]!.height).map((swatch): Op => ({ t: "swatch", swatch }))
      return { doc: { ...d, print, palette }, inverse: [{ t: "print", patch: undo }, ...heights] }
    }
    case "name": {
      const name = text(op.name, "what.name") || "Untitled mini"
      return name === d.name ? { doc: d, inverse: [] } : { doc: { ...d, name }, inverse: [{ t: "name", name: d.name }] }
    }
    case "look": {
      const all = new Map(d.palette.map((s) => [s.key, s])), old = [...op.swatches.map((s) => s.key), ...op.drop].flatMap((k) => all.get(k) ?? [])
      const drop = op.swatches.filter((s) => !all.has(s.key)).map((s) => s.key), was = Object.fromEntries(Object.keys(op.print).map((k) => [k, d.print[k as keyof Print] ?? null]))
      for (const s of op.swatches) all.set(s.key, s)
      for (const k of op.drop) all.delete(k)
      if (all.size > MAX_COLOURS) bad("bad.colours", { n: MAX_COLOURS })
      const palette = [...new Set([...op.order, ...all.keys()])].flatMap((k) => all.get(k) ?? []), back: Px[] = []
      const cells = [...d.cells].map((c, i) => { if (c === EMPTY || all.has(c)) return c; back.push([i % d.w, (i / d.w) | 0, c, EMPTY]); return EMPTY }).join("")
      const print = Object.fromEntries(Object.entries({ ...d.print, ...op.print }).filter(([, v]) => v != null)) as Print
      const inverse: Op[] = [{ t: "look", ...(op.name !== undefined && { name: d.name }), print: was, swatches: old, order: d.palette.map((s) => s.key), drop }]
      if (back.length) inverse.push({ t: "px", cells: back })
      return { doc: { ...d, name: op.name ?? d.name, palette, print, cells }, inverse }
    }
    default:
      return bad("bad.unknownEdit")
  }
}

/** All or nothing: throws BadEdit without a partial result. */
export function applyAll(d: Doc, ops: Op[]): { doc: Doc; inverse: Op[] } {
  const inverse: Op[] = []
  for (const op of ops) {
    const r = apply(d, op)
    d = r.doc
    inverse.unshift(...r.inverse)
  }
  return { doc: d, inverse }
}

/**
 * Edits that turn one drawing into another, down to the order of its colours. Pages from before an update
 * know them, too. Colours go from the end and come back in order, so undoing them gives the old order again.
 */
export function setTo(from: Doc, to: Doc): Op[] {
  const ops: Op[] = []
  let d = from
  const go = (op: Op) => { d = apply(d, op).doc; ops.push(op) }
  let same = 0
  while (same < from.palette.length && from.palette[same]!.key === to.palette[same]?.key) same++
  for (const s of from.palette.slice(same).reverse()) go({ t: "unswatch", key: s.key })
  if (d.w !== to.w || d.h !== to.h) go({ t: "size", w: to.w, h: to.h, ox: 0, oy: 0 })
  const patch = Object.fromEntries(Object.entries(to.print).filter(([k, v]) => d.print[k as keyof Print] !== v))
  if (Object.keys(patch).length) go({ t: "print", patch })
  for (const s of to.palette) if (JSON.stringify(swatchOf(d, s.key)) !== JSON.stringify(s)) go({ t: "swatch", swatch: s })
  if (d.name !== to.name) go({ t: "name", name: to.name })
  const cells = changedPixels(d, to).map(([x, y]): Px => [x, y, at(to, x, y)])
  if (cells.length) go({ t: "px", cells })
  return ops
}

// ---- drawing helpers, shared by the mouse tools and the agent tools ----

export type Pt = [number, number]

export function line(x0: number, y0: number, x1: number, y1: number): Pt[] {
  const out: Pt[] = [], dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1
  for (let e = dx + dy; ; ) {
    out.push([x0, y0])
    if (x0 === x1 && y0 === y1) return out
    const e2 = 2 * e
    if (e2 >= dy) { e += dy; x0 += sx }
    if (e2 <= dx) { e += dx; y0 += sy }
  }
}

/** `clip`: the size of the canvas, to skip everything outside it. The pixels on it are the same. */
export function rect(x0: number, y0: number, x1: number, y1: number, filled: boolean, clip = { w: Infinity, h: Infinity }): Pt[] {
  const [l, r, t, b] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)], out: Pt[] = []
  const from = clip.w < Infinity ? 0 : -Infinity
  for (let y = Math.max(t, from); y <= Math.min(b, clip.h - 1); y++) for (let x = Math.max(l, from); x <= Math.min(r, clip.w - 1); x++)
    if (filled || x === l || x === r || y === t || y === b) out.push([x, y])
  return out
}

export function ellipse(x0: number, y0: number, x1: number, y1: number, filled: boolean, clip?: { w: number; h: number }): Pt[] {
  const [l, r, t, b] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)]
  const cx = (l + r) / 2, cy = (t + b) / 2, rx = (r - l + 1) / 2, ry = (b - t + 1) / 2
  const inside = (x: number, y: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1
  return rect(l, t, r, b, true, clip).filter(([x, y]) => inside(x, y) &&
    (filled || !(inside(x - 1, y) && inside(x + 1, y) && inside(x, y - 1) && inside(x, y + 1))))
}

export function flood(d: { w: number; h: number; cells: ArrayLike<string> }, x: number, y: number): Pt[] {
  if (x < 0 || y < 0 || x >= d.w || y >= d.h) return []
  const from = d.cells[y * d.w + x], seen = new Uint8Array(d.w * d.h), queue: Pt[] = [[x, y]]
  const visit = (nx: number, ny: number) => {
    const i = ny * d.w + nx
    if (nx < 0 || ny < 0 || nx >= d.w || ny >= d.h || seen[i] || d.cells[i] !== from) return
    seen[i] = 1
    queue.push([nx, ny])
  }
  seen[y * d.w + x] = 1
  for (const [a, b] of queue) { visit(a + 1, b); visit(a - 1, b); visit(a, b + 1); visit(a, b - 1) }
  return queue
}

/** Pixels that differ between two versions. */
export function changedPixels(a: Doc, b: Doc): Pt[] {
  if (a.w !== b.w || a.h !== b.h) return rect(0, 0, b.w - 1, b.h - 1, true)
  const out: Pt[] = []
  if (a.cells !== b.cells) for (let i = 0; i < b.cells.length; i++) if (a.cells[i] !== b.cells[i]) out.push([i % b.w, (i / b.w) | 0])
  return out
}
