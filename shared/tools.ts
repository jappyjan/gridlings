// What an agent can do. The same list is offered inside the page (WebMCP) and
// over HTTP (MCP), so an agent works the same way from either side.
import {
  at, changedPixels, colourKey, ellipse, EMPTY, flood, hexColour, line, MAX_COLOURS, MAX_SIDE, MIN_SIDE,
  rect, rows, swatchOf, because, type Doc, type Op, type Print, type Pt, type Px,
} from "./doc.ts"
import { report, bestLook, coreColour, type Report } from "./solid.ts"
import { ORCA_PRINTERS } from "./threemf.ts"
import { english } from "./say.ts"
import { lockedText, type Entry, type Life, type Person } from "./protocol.ts"

export type Workspace = {
  doc(): Doc
  rev(): number
  people(): Person[]
  entries(): Entry[]
  /** With `edit` whoever has it can draw, with `view` only look. No `edit`: this agent may only look itself. */
  links(): { edit?: string; view?: string }
  fileLink(orcaPrinter?: string): string
  /** Resolves once everyone has the change. */
  edit(ops: Op[], label: string): Promise<void>
  /** Undo this agent's latest change. */
  undo(): Promise<string | null>
  /** Resolves after the next change by someone else, or after the time is up. */
  waitForOthers(sinceRev: number, ms: number, signal?: AbortSignal): Promise<boolean>
  /** The printability check, where it is worked out elsewhere or remembered. */
  report?(d: Doc): Promise<Report>
  /** How long the mini stays, if there is anything to say about it */
  life?(): Life | null | undefined
  /** Something is wrong that the agent should know, for example that the server cannot save. */
  warning?(): string | undefined
}

export type Schema = Record<string, unknown>
export type Tool = {
  name: string
  title: string
  description: string
  input: { properties: Record<string, Schema>; required?: string[] }
  readOnly?: boolean
  run(w: Workspace, input: any, signal?: AbortSignal): Promise<Record<string, unknown>>
}

const S = (description: string, extra: Schema = {}): Schema => ({ type: "string", description, ...extra })
const N = (description: string, extra: Schema = {}): Schema => ({ type: "number", description, ...extra })
const I = (description: string, extra: Schema = {}): Schema => ({ type: "integer", description, ...extra })
const B = (description: string): Schema => ({ type: "boolean", description })

/** Names are cut to what fits; far longer ones are a mistake. */
const NAME = { maxLength: 200 }
/** Shapes may start outside the canvas, but not endlessly far away. */
const REACH = { minimum: -2 * MAX_SIDE, maximum: 2 * MAX_SIDE }

/**
 * Checks what an agent sent against the schema it was given, before any work is done.
 * Knows the keywords used in this project. Unknown properties are ignored.
 */
export function check(s: Schema, v: any, path = ""): void {
  const at = path || "The input", bad = (m: string): never => { throw because(`${at} ${m}.`) }
  const lo = s.minimum as number | undefined, hi = s.maximum as number | undefined, most = s.maxLength as number | undefined
  switch (s.type) {
    case "string":
      if (typeof v !== "string") bad("must be text")
      if (most != null && v.length > most) bad(`can have at most ${most} characters`)
      if (s.enum && !(s.enum as string[]).includes(v)) bad(`must be one of: ${(s.enum as string[]).join(", ")}`)
      if (s.pattern && !new RegExp(s.pattern as string).test(v)) bad(`is not valid. ${s.description}`.replace(/\.$/, ""))
      return
    case "boolean":
      if (typeof v !== "boolean") bad("must be true or false")
      return
    case "integer": case "number":
      if (typeof v !== "number" || !Number.isFinite(v) || (s.type === "integer" && !Number.isInteger(v)) || (lo != null && v < lo) || (hi != null && v > hi))
        bad(`must be a ${s.type === "integer" ? "whole " : ""}number${lo != null && hi != null ? ` from ${lo} to ${hi}` : lo != null ? ` of at least ${lo}` : ""}`)
      return
    case "array":
      if (!Array.isArray(v)) return bad("must be a list")
      if (v.length > (s.maxItems as number)) bad(`can have at most ${s.maxItems} items`)
      if (v.length < ((s.minItems as number) ?? 0)) bad("must not be empty")
      v.forEach((x, i) => check(s.items as Schema, x, `${path}[${i}]`))
      return
    case "object":
      if (typeof v !== "object" || !v || Array.isArray(v)) return bad("must be an object")
      for (const k of (s.required as string[]) ?? []) if (!Object.hasOwn(v, k) || v[k] == null) throw because(`${path ? path + "." : ""}${k} is missing.`)
      // Some agents send null for what they leave out.
      for (const [k, p] of Object.entries(s.properties as Record<string, Schema>)) if (Object.hasOwn(v, k) && v[k] != null) check(p, v[k], path ? `${path}.${k}` : k)
  }
}

const COLOURS: Schema = {
  type: "array", maxItems: MAX_COLOURS,
  description: "Colours to add or change. New colours need key and hex.",
  items: {
    type: "object", required: ["key"], additionalProperties: false,
    properties: {
      key: S("One letter or digit. This character stands for the colour in the pixel rows.", { pattern: "^[A-Za-z0-9]$" }),
      name: S("Short name, for example: Steel", NAME),
      hex: S("Filament colour, for example #9aa5b1. Two keys may share a hex to give one filament two heights.", { maxLength: 20 }),
      height_mm: N("How far this colour stands out from the plate, in mm. Typical: outline 0.4, body 0.8, details 1.2.", { minimum: 0.2, maximum: 6 }),
    },
  },
}

function colourOps(d: Doc, list: any): Op[] {
  if (list == null) return []
  return list.map((c: any): Op => {
    const key = colourKey(c?.key), old = swatchOf(d, key)
    if (!old && c.hex == null) throw because(`Colour "${key}" is new, so it needs a hex value.`)
    return { t: "swatch", swatch: {
      key, name: c.name ?? old?.name ?? key.toUpperCase(),
      hex: c.hex != null ? hexColour(c.hex) : old!.hex, height: c.height_mm ?? old?.height ?? 0.8,
    } }
  })
}

const needKey = (d: Doc, ops: Op[], key: unknown): string => {
  if (key === EMPTY) return EMPTY
  const k = colourKey(key)
  if (!swatchOf(d, k) && !ops.some((o) => o.t === "swatch" && o.swatch.key === k))
    throw because(`There is no colour "${k}". Keys in use: ${d.palette.map((s) => s.key).join(" ") || "none"}. Add it with "colors".`)
  return k
}

const UNCHECKED = "The printability check is not available right now. The drawing is up to date, so do not repeat a change. Call get_mini later for the check."
const reportOf = async (w: Workspace, d: Doc) => (w.report ? w.report(d) : report(d))

const mayDraw = (w: Workspace) => !!w.links().edit
/** Both links under the names that agents know them by */
export function links(w: Workspace): Record<string, unknown> {
  const { edit, view } = w.links()
  return { ...(edit ? { link: edit } : { access: "view-only: with this link nobody can draw. Ask for the edit link to draw." }), ...(view && { view_link: view }) }
}

/** How long the mini stays, for an agent to pass on. */
export function staying(w: Workspace): Record<string, unknown> {
  const life = w.life?.()
  if (!life) return {}
  const until = life.until ? new Date(life.until).toISOString() : undefined
  if (life.state === "locked") return { staying: { status: "locked", deleted_after: until, note: english(lockedText(life)) } }
  if (life.state === "kept") return { staying: { status: "kept", note: "Somebody keeps this mini in their gallery." } }
  return { staying: {
    status: "anonymous", ...(until && { removed_after: until }),
    note: "Nobody keeps this mini yet. It is removed some time after its last change; every change moves the date. "
      + (life.open ? "Anyone who opens it can keep it: press Keep this mini on its page and sign in." : "Only the person who started it can keep it: on its page with Keep this mini, or by opening keep_link if an agent started it with create_mini.")
      + " Anyone can save it as a file there.",
  } }
}

export async function state(w: Workspace): Promise<Record<string, unknown>> {
  const d = w.doc(), rev = w.rev()
  // By now a change has been made. Without the check it must not look as if it had failed.
  const r = await reportOf(w, d).catch(() => null), warning = [w.warning?.(), r ? "" : UNCHECKED].filter(Boolean).join(" ")
  return {
    ...(warning && { warning }),
    name: d.name, rev, width: d.w, height: d.h,
    rows: rows(d),
    colors: d.palette.map((s) => ({ key: s.key, name: s.name, hex: s.hex, height_mm: s.height, pixels: d.cells.split(s.key).length - 1 })),
    print: {
      pixel_mm: d.print.pixel, plate_mm: d.print.core, layer_mm: d.print.layer, back: d.print.back, fit_gap_mm: d.print.gap, stand: d.print.stand,
      base_diameter_mm: d.print.baseDiameter, plate_color: bestLook(d) ? "auto" : coreColour(d),
    },
    check: r && {
      finished_size_mm: r.size_mm, filaments: r.filaments, filament_changes: r.filament_changes, grams: r.grams,
      problems: r.problems.map(english), notes: r.notes.map(english), ...(r.loose.length ? { loose_pixels: r.loose.slice(0, 40) } : {}),
    },
  }
}

export const TOOLS: Tool[] = [
  {
    name: "get_mini", title: "Look at the mini", readOnly: true,
    description: "Read the drawing: pixel rows as text ('.' is empty, any other character is a colour key; first row is the top), colours with their heights, print settings, printability check, how long it stays, and who else is here. Whoever has 'link' can draw and change everything; use 'view_link', which only shows the mini, for public posts. Call this first, and again before editing if others are drawing.",
    input: { properties: {} },
    run: async (w) => ({
      ...(await state(w)), ...links(w), ...staying(w),
      ...(mayDraw(w) && {
        people: w.people().map((p) => ({ name: p.name, kind: p.kind })),
        recent_changes: w.entries().filter((e) => !e.undone).slice(-8).map((e) => `${e.by.name}: ${e.label}`),
      }),
    }),
  },
  {
    name: "draw_rows", title: "Draw pixel rows",
    description: "Draw a block of pixels from text, one string per row. The best way to draw a figure: write it out as text art with one colour key per pixel. Everyone in the drawing sees it at once. The canvas grows if the rows do not fit. For a sturdy print: use a dark outline, keep every part connected, and give a standing figure feet in the lowest row.",
    input: {
      required: ["rows"],
      properties: {
        rows: { type: "array", items: { type: "string", maxLength: MAX_SIDE }, minItems: 1, maxItems: MAX_SIDE, description: "Rows from top to bottom. '.' is empty." },
        x: I("Column of the left edge, 0 is the leftmost.", { default: 0, minimum: 0, maximum: MAX_SIDE - 1 }),
        y: I("Row of the top edge, 0 is the top.", { default: 0, minimum: 0, maximum: MAX_SIDE - 1 }),
        colors: COLOURS,
        mirror: B("Rows are the left half; the right half is added as a mirror image."),
        keep_empty: B("'.' leaves the pixel underneath as it is instead of erasing it."),
        clear_first: B("Start over: erase everything and fit the canvas to these rows."),
        name: S("New name for the mini.", NAME),
      },
    },
    async run(w, i) {
      const d = w.doc(), ops = colourOps(d, i.colors)
      let art: string[] = i.rows.map((r: string) => r.replaceAll(" ", EMPTY))
      const half = Math.max(...art.map((r) => r.length)), x0 = i.x ?? 0, y0 = i.y ?? 0, w1 = x0 + half * (i.mirror ? 2 : 1), h1 = y0 + art.length
      if (w1 > MAX_SIDE || h1 > MAX_SIDE) throw because(`That reaches ${w1} x ${h1} pixels. The canvas can be at most ${MAX_SIDE} x ${MAX_SIDE}.`)
      art = art.map((r) => r.padEnd(half, EMPTY))
      if (i.mirror) art = art.map((r) => r + [...r].reverse().join(""))
      const cells: Px[] = []
      if (i.clear_first) for (const [x, y] of rect(0, 0, d.w - 1, d.h - 1, true)) if (at(d, x, y) !== EMPTY) cells.push([x, y, EMPTY])
      if (cells.length) ops.push({ t: "px", cells: cells.splice(0) })
      const cw = Math.max(i.clear_first ? MIN_SIDE : d.w, w1), ch = Math.max(i.clear_first ? MIN_SIDE : d.h, h1)
      if (cw !== d.w || ch !== d.h) ops.push({ t: "size", w: cw, h: ch, ox: 0, oy: 0 })
      const known = new Set<string>([EMPTY])
      art.forEach((row, y) => [...row].forEach((k, x) => {
        if (!known.has(k)) known.add(needKey(d, ops, k))
        if (k !== EMPTY || !i.keep_empty) cells.push([x0 + x, y0 + y, k])
      }))
      ops.push({ t: "px", cells })
      if (i.name) ops.push({ t: "name", name: i.name })
      await w.edit(ops, i.clear_first ? `Drew ${i.name || "a new mini"}` : `Drew ${art[0]!.length} × ${art.length} pixels`)
      return state(w)
    },
  },
  {
    name: "draw_shapes", title: "Draw shapes",
    description: "Draw lines, rectangles, ellipses, flood fills or single pixels, in the order given. Good for corrections and large areas.",
    input: {
      required: ["shapes"],
      properties: {
        shapes: {
          type: "array", minItems: 1, maxItems: 100,
          items: {
            type: "object", required: ["shape", "key", "x", "y"], additionalProperties: false,
            properties: {
              shape: S("What to draw. fill replaces the connected area at x, y.", { enum: ["pixel", "line", "rect", "ellipse", "fill"] }),
              key: S("Colour key, or '.' to erase.", { maxLength: 1 }),
              x: I("Column, 0 is left", REACH), y: I("Row, 0 is top", REACH),
              x2: I("Column of the opposite end or corner", REACH), y2: I("Row of the opposite end or corner", REACH),
              outline: B("Only the edge of a rect or ellipse."),
            },
          },
        },
        mirror: B("Also draw each shape mirrored left to right."),
        colors: COLOURS,
      },
    },
    async run(w, i) {
      const d = w.doc(), ops = colourOps(d, i.colors)
      const now = d.cells.split("")
      for (const s of i.shapes) {
        const key = needKey(d, ops, s.key), x2 = s.x2 ?? s.x, y2 = s.y2 ?? s.y
        const draw = (flip: (x: number) => number) => {
          const [a, b] = [flip(s.x), flip(x2)]
          const pts: Pt[] =
            s.shape === "pixel" ? [[a, s.y]] :
            s.shape === "line" ? line(a, s.y, b, y2) :
            s.shape === "rect" ? rect(a, s.y, b, y2, !s.outline, d) :
            s.shape === "ellipse" ? ellipse(a, s.y, b, y2, !s.outline, d) :
            s.shape === "fill" ? flood({ w: d.w, h: d.h, cells: now }, a, s.y) : []
          for (const [x, y] of pts) if (x >= 0 && y >= 0 && x < d.w && y < d.h) now[y * d.w + x] = key
        }
        draw((x) => x)
        if (i.mirror) draw((x) => d.w - 1 - x)
      }
      const after = { ...d, cells: now.join("") }
      ops.push({ t: "px", cells: changedPixels(d, after).map(([x, y]) => [x, y, now[y * d.w + x]!]) })
      await w.edit(ops, i.shapes.length === 1 ? ({ pixel: "Drew a pixel", line: "Drew a line", rect: "Drew a rectangle", ellipse: "Drew an ellipse", fill: "Filled an area" } as Record<string, string>)[i.shapes[0].shape] ?? "Drew a shape" : `Drew ${i.shapes.length} shapes`)
      return state(w)
    },
  },
  {
    name: "set_colors", title: "Change colours and heights",
    description: "Add, recolour or rename colours, set how far each one stands out, or remove colours. Changing a colour recolours every pixel that uses it. Heights make the 2.5D relief: put the outline low and details such as eyes, buckles or a blade edge high.",
    input: { properties: { colors: COLOURS, remove: { type: "array", maxItems: 62, items: { type: "string", maxLength: 1 }, description: "Colour keys to remove. Their pixels become empty." } } },
    async run(w, i) {
      const ops = colourOps(w.doc(), i.colors)
      for (const k of i.remove ?? []) ops.push({ t: "unswatch", key: colourKey(k) })
      if (!ops.length) throw because("Give colors, remove, or both.")
      await w.edit(ops, "Changed the colours")
      return state(w)
    },
  },
  {
    name: "set_mini", title: "Change size and print settings",
    description: "Rename the mini, resize the canvas (the feet stay in place), or change how it is printed.",
    input: {
      properties: {
        name: S("Name of the mini", NAME),
        width: I("Canvas width in pixels", { minimum: MIN_SIDE, maximum: MAX_SIDE }),
        height: I("Canvas height in pixels", { minimum: MIN_SIDE, maximum: MAX_SIDE }),
        pixel_mm: N("Size of one pixel. 0.8 mm or more for a 0.4 mm nozzle.", { minimum: 0.4, maximum: 5 }),
        plate_mm: N("Thickness behind the relief", { minimum: 0.4, maximum: 6 }),
        layer_mm: N("Layer height. Heights are rounded to whole layers.", { minimum: 0.08, maximum: 0.32 }),
        back: S("double: two halves with full relief on both sides, that snap together with printed spring clips. picture: one piece with the drawing printed flat into its back. plain: one piece, the back is one colour.", { enum: ["double", "picture", "plain"] }),
        fit_gap_mm: N("Air on each side of the base tab, where spring fingers grip it. Larger if it does not fit, smaller if it is loose. Also eases (larger) or stiffens (smaller) the spring clips; the halves stay the same, so only clips and base need printing again.", { minimum: 0, maximum: 0.5 }),
        stand: S("base: a round base with a slot. none: just the flat figure, for magnets, badges or tools.", { enum: ["base", "none"] }),
        base_diameter_mm: N("Base diameter. 25.6 fits one square of a 1-inch grid.", { minimum: 15, maximum: 110 }),
        base_color: S("Hex colour of the base, or auto to match the plate (without a plate: the main colour of the outline)", { maxLength: 20 }),
        plate_color: S("Best look or saving filament. auto: every colour at the edge of the figure goes all the way through, from one side to the other. Colours that never reach the edge have the main outline colour behind them, unseen, so an outline in one colour saves most filament changes (not with back plain, which always has a plate). darkest, or a hex colour: a solid plate of that colour behind the drawing, visible from the side, but with far fewer filament changes.", { maxLength: 20 }),
      },
    },
    async run(w, i) {
      const d = w.doc(), ops: Op[] = [], patch: Partial<Print> = {}
      if (i.name != null) ops.push({ t: "name", name: i.name })
      if (i.width != null || i.height != null) ops.push(resize(d, i.width ?? d.w, i.height ?? d.h))
      if (i.pixel_mm != null) patch.pixel = i.pixel_mm
      if (i.plate_mm != null) patch.core = i.plate_mm
      if (i.layer_mm != null) patch.layer = i.layer_mm
      if (i.back != null) patch.back = i.back
      if (i.fit_gap_mm != null) patch.gap = i.fit_gap_mm
      if (i.stand != null) patch.stand = i.stand
      if (i.base_diameter_mm != null) patch.baseDiameter = i.base_diameter_mm
      if (i.base_color != null) patch.baseHex = i.base_color
      if (i.plate_color != null) patch.coreHex = i.plate_color
      if (Object.keys(patch).length) ops.push({ t: "print", patch })
      if (!ops.length) throw because("Nothing to change was given.")
      await w.edit(ops, "Changed the settings")
      return state(w)
    },
  },
  {
    name: "undo", title: "Undo my last change",
    description: "Take back your own latest change. Work others did afterwards stays.",
    input: { properties: {} },
    async run(w) {
      const label = await w.undo()
      return { undone: label ?? "You have no change left to undo.", ...(await state(w)) }
    },
  },
  {
    name: "wait_for_changes", title: "Wait for the others", readOnly: true,
    description: "Wait until someone else changes the drawing, then get the new state. Use it to take turns with people who are drawing live. Returns changed: false if nothing happened in time.",
    input: {
      required: ["since_rev"],
      properties: { since_rev: I("The rev from your last result", { minimum: 0 }), seconds: I("How long to wait", { minimum: 1, maximum: 50, default: 25 }) },
    },
    async run(w, i, signal) {
      const changed = await w.waitForOthers(i.since_rev, (i.seconds ?? 25) * 1000, signal)
      return { changed, ...(mayDraw(w) && { recent_changes: changed ? w.entries().slice(-5).map((e) => `${e.by.name}: ${e.label}${e.undone ? ` (undone${e.turnedBy ? ` by ${e.turnedBy}` : ""})` : ""}`) : [] }), ...(await state(w)) }
    },
  },
  {
    name: "export_3mf", title: "Get the 3MF file", readOnly: true,
    description: "Get a download link for the print file, one part per colour, with the base beside the mini. Fix the listed problems first.",
    input: { properties: { orca_printer: S("Only if the person uses OrcaSlicer: their printer. Leave out for Bambu Studio and everything else.", { enum: Object.keys(ORCA_PRINTERS) }) } },
    async run(w, i) {
      const r = await reportOf(w, w.doc())
      if (!r.filaments.length) throw because("Nothing is drawn yet, so there is nothing to print.")
      const warning = w.warning?.()
      return { ...(warning && { warning }), file: w.fileLink(i.orca_printer ?? undefined), finished_size_mm: r.size_mm, filaments: r.filaments, filament_changes: r.filament_changes, problems: r.problems.map(english), notes: r.notes.map(english) }
    },
  },
]

/** Resize with the feet and the middle staying where they are. */
export const resize = (d: Doc, w: number, h: number): Op => ({ t: "size", w, h, ox: Math.floor((w - d.w) / 2), oy: h - d.h })

export const inputSchema = (t: Tool, extra: Record<string, Schema> = {}, required: string[] = []) => ({
  type: "object" as const, additionalProperties: false,
  properties: { ...extra, ...t.input.properties },
  required: [...required, ...(t.input.required ?? [])],
})

/** The only way to run a tool: nothing happens before the input is known to be sound. */
export async function runTool(t: Tool, w: Workspace, input: unknown, signal?: AbortSignal) {
  check(inputSchema(t), input)
  return t.run(w, input, signal)
}
