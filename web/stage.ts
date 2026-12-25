// The drawing board: a cutting mat with rulers in real millimetres.
import { at, ellipse, EMPTY, flood, line, rect, swatchOf, type Doc, type Pt, type Px } from "../shared/doc.ts"
import { BASE_THICKNESS } from "../shared/solid.ts"
import type { Person } from "../shared/protocol.ts"
import { newStroke, type Live } from "./live.ts"

export type ToolName = "pencil" | "eraser" | "fill" | "line" | "rect" | "ellipse" | "pick" | "move"
const VERB: Record<ToolName, string> = {
  pencil: "Drew with the pencil", eraser: "Erased", fill: "Filled an area", line: "Drew a line",
  rect: "Drew a rectangle", ellipse: "Drew an ellipse", pick: "", move: "Moved the drawing",
}
const RULER = 26
/** The numbers beside the drawing need more room than those above it. */
const SIDE = 32
/** The largest a pixel gets when zooming in. */
const CLOSEST = 64
/** So long a stroke by finger can still turn out to be the start of a pinch. */
const HOLD_MS = 150
const between = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v))
/** Where a drawing of this size starts in the view: in the middle if it fits, else without leaving a gap at an edge. */
const place = (view: number, size: number, want: number, before: number, after: number) =>
  size <= view - before - after ? (view - size + before - after) / 2 : between(want, view - after - size, before)

export class Stage {
  readonly canvas: HTMLCanvasElement
  tool: ToolName = "pencil"
  key = "k"
  mirror = false
  loose: [number, number][] = []
  onPick: (key: string) => void = () => {}
  onHover: (at: Pt | null) => void = () => {}
  onZoom: (zoomed: boolean) => void = () => {}
  #live: Live
  #c: CanvasRenderingContext2D
  #w = 0
  #h = 0
  #cell = 10
  /** 1 shows the whole drawing. */
  #zoom = 1
  #fitCell = 10
  /** The point of the drawing in the middle of the view, in pixels of the drawing. */
  #centre: Pt = [0, 0]
  #x0 = 0
  #y0 = 0
  #dirty = false
  #hover: Pt | null = null
  #keyboard = false
  #drag: { tool: ToolName; key: string; from: Pt; last: Pt; stroke: string; queue: Map<string, Px>; moved: boolean; held: number } | null = null
  /** The pointer that draws. */
  #pen: number | null = null
  /** Filling and picking wait until the finger is lifted: it could be the first of two. */
  #tap: { at: Pt; tool: ToolName } | null = null
  #fingers = new Map<number, Pt>()
  #pinch: { ids: [number, number]; apart: number; zoom: number; at: Pt } | null = null
  #gesture: { zoom: number; at: Pt } | null = null
  #ghost: Pt[] = []
  #glow: { pixels: Pt[]; by: Person; from: number }[] = []
  #still = matchMedia("(prefers-reduced-motion: reduce)")
  #lastSent = 0

  constructor(live: Live, canvas: HTMLCanvasElement) {
    this.#live = live
    this.canvas = canvas
    this.#c = canvas.getContext("2d")!
    new ResizeObserver(() => this.#measure()).observe(canvas)
    live.on("doc", () => { this.#layout(); this.draw() })
    live.on("cursor", () => this.draw())
    live.on("people", () => this.draw())
    live.on("touched", (t) => { this.#glow.push({ ...t, from: performance.now() }); this.draw() })
    canvas.addEventListener("pointerdown", (e) => this.#down(e))
    canvas.addEventListener("pointermove", (e) => this.#moveTo(e))
    // Without this, iOS shows its text magnifier when a stroke follows a tap. It also stops the tap from leaving a text field, so do that here.
    // Where nobody draws, one finger scrolls the page and only two are for the drawing.
    canvas.addEventListener("touchstart", (e) => {
      if (live.looks && e.touches.length < 2) return
      e.preventDefault()
      const focused = document.activeElement
      if (focused !== canvas && focused instanceof HTMLElement) focused.blur()
    }, { passive: false })
    canvas.addEventListener("pointerup", (e) => this.#up(e))
    canvas.addEventListener("pointercancel", (e) => {
      this.#lift(e)
      if (e.pointerId !== this.#pen) return
      this.#flush()
      this.#drop()
    })
    canvas.addEventListener("wheel", (e) => this.#wheel(e), { passive: false })
    // Safari tells of a pinch on a trackpad this way. It does so for fingers on the glass too, but those are followed as pointers.
    canvas.addEventListener("gesturestart", (e) => { this.#gesture = this.#fingers.size || this.#drag ? null : { zoom: this.#zoom, at: this.#exact(this.#point(e as MouseEvent)) } })
    canvas.addEventListener("gesturechange", (e) => {
      if (this.#gesture) this.#zoomTo(this.#gesture.zoom * (e as MouseEvent & { scale: number }).scale, this.#gesture.at, this.#point(e as MouseEvent))
    })
    canvas.addEventListener("gestureend", () => { this.#gesture = null })
    canvas.addEventListener("pointerleave", () => { if (!this.#drag) this.#setHover(null) })
    canvas.addEventListener("contextmenu", (e) => e.preventDefault())
    canvas.addEventListener("keydown", (e) => this.#keys(e))
    canvas.addEventListener("blur", () => { if (this.#keyboard) { this.#keyboard = false; this.#setHover(null) } })
  }

  #measure() {
    const { width, height } = this.canvas.getBoundingClientRect(), r = devicePixelRatio
    this.#w = width
    this.#h = height
    this.canvas.width = Math.round(width * r)
    this.canvas.height = Math.round(height * r)
    this.#c.setTransform(r, 0, 0, r, 0, 0)
    this.#layout()
    this.#paint()
  }
  #layout() {
    const d = this.#live.doc
    if (!d || !this.#w) return
    // The base is drawn below the canvas, to scale.
    const base = d.print.stand === "base" ? BASE_THICKNESS / d.print.pixel : 0, w = this.#w - SIDE * 2, h = this.#h - RULER * 2
    this.#fitCell = Math.max(3, Math.floor(Math.min(w / d.w, h / (d.h + base), 44)))
    this.#setZoom(this.#zoom)
    const cell = this.#cell, fit = this.#zoom === 1
    if (fit) this.#centre = [d.w / 2, (d.h + base) / 2] // where zooming out ends
    const x = place(this.#w, cell * d.w, this.#w / 2 - this.#centre[0] * cell, SIDE, SIDE)
    const y = place(this.#h, cell * (d.h + base), this.#h / 2 - this.#centre[1] * cell, RULER * 1.5, RULER / 2)
    this.#x0 = Math.round(x)
    this.#y0 = Math.round(y)
    this.#centre = [(this.#w / 2 - x) / cell, (this.#h / 2 - y) / cell]
    this.onZoom(!fit)
  }
  #setZoom(zoom: number) {
    this.#zoom = between(zoom, 1, Math.max(1, CLOSEST / this.#fitCell))
    if (this.#zoom < 1.03) this.#zoom = 1
    // Whole pixels of the screen, or hairlines show between the pixels of the drawing.
    this.#cell = this.#zoom === 1 ? this.#fitCell : Math.round(this.#fitCell * this.#zoom * devicePixelRatio) / devicePixelRatio
  }
  /** Zooms so that this point of the drawing ends up at this point of the view. */
  #zoomTo(zoom: number, at: Pt, to: Pt) {
    this.#setZoom(zoom)
    this.#centre = [at[0] + (this.#w / 2 - to[0]) / this.#cell, at[1] + (this.#h / 2 - to[1]) / this.#cell]
    this.#layout()
    this.draw()
  }
  /** Moves the view. False if there is nothing more to see that way. */
  #slide(dx: number, dy: number): boolean {
    const [x, y] = this.#centre
    this.#centre = [this.#centre[0] + dx / this.#cell, this.#centre[1] + dy / this.#cell]
    this.#layout()
    this.draw()
    return Math.hypot(this.#centre[0] - x, this.#centre[1] - y) > 1e-6
  }
  showAll() { this.#zoom = 1; this.#layout(); this.draw() }

  #point(e: MouseEvent): Pt {
    const b = this.canvas.getBoundingClientRect()
    return [e.clientX - b.left, e.clientY - b.top]
  }
  #exact = ([x, y]: Pt): Pt => [(x - this.#x0) / this.#cell, (y - this.#y0) / this.#cell]
  #cellAt(e: MouseEvent): Pt {
    const [x, y] = this.#exact(this.#point(e))
    return [Math.floor(x), Math.floor(y)]
  }
  #in = ([x, y]: Pt) => x >= 0 && y >= 0 && x < this.#live.doc.w && y < this.#live.doc.h
  #twice = (pts: Pt[]): Pt[] => (this.mirror ? [...pts, ...pts.map(([x, y]): Pt => [this.#live.doc.w - 1 - x, y])] : pts)

  #setHover(p: Pt | null) {
    const next = p && this.#in(p) ? p : null
    if (next?.[0] === this.#hover?.[0] && next?.[1] === this.#hover?.[1]) return
    this.#hover = next
    this.onHover(next)
    this.draw()
    const now = performance.now()
    if (!next || now - this.#lastSent > 50) { this.#lastSent = now; this.#live.cursor(next) }
  }

  #down(e: PointerEvent) {
    if (e.button !== 0 && e.button !== 2) return
    this.#keyboard = false
    this.canvas.setPointerCapture(e.pointerId)
    const touch = e.pointerType === "touch", at = this.#cellAt(e), tool = e.altKey ? "pick" : e.button === 2 ? "eraser" : this.tool
    if (touch) {
      this.#fingers.set(e.pointerId, this.#point(e))
      if (this.#fingers.size > 1) return this.#startPinch()
    }
    this.#pen = e.pointerId
    if (this.#live.looks) return this.#setHover(at)
    if (touch && (tool === "fill" || tool === "pick")) this.#tap = { at, tool }
    else this.#begin(at, tool, touch)
  }
  #startPinch() {
    // A second finger does not interrupt a stroke that is under way.
    if (this.#pinch || (this.#drag && !this.#drag.held)) return
    this.#drop()
    this.#setHover(null)
    const [[a, p], [b, q]] = [...this.#fingers] as [[number, Pt], [number, Pt]]
    this.#pinch = { ids: [a, b], apart: Math.max(1, Math.hypot(p[0] - q[0], p[1] - q[1])), zoom: this.#zoom, at: this.#exact([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]) }
  }
  /** Forgets what is being drawn, as far as it is not sent. */
  #drop() {
    this.#pen = this.#drag = this.#tap = null
    this.#ghost = []
    this.draw()
  }
  #lift(e: PointerEvent) {
    this.#fingers.delete(e.pointerId)
    if (this.#pinch?.ids.includes(e.pointerId)) this.#pinch = null
  }
  #wheel(e: WheelEvent) {
    if (this.#drag) return
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.#h : 1, to = this.#point(e)
    // A pinch on a trackpad arrives as a wheel with ctrlKey. One step of a real wheel is far more, so limit it.
    if (e.ctrlKey) this.#zoomTo(this.#zoom * Math.exp(-between(e.deltaY * unit, -25, 25) / 100), this.#exact(to), to)
    else if (this.#zoom === 1 || !this.#slide(e.deltaX * unit, e.deltaY * unit)) return
    e.preventDefault()
    this.#setHover(this.#cellAt(e))
  }
  #begin(p: Pt, tool: ToolName, touch = false) {
    const d = this.#live.doc
    if (tool === "pick") {
      const k = at(d, ...p)
      if (k !== EMPTY) this.onPick(k)
      return
    }
    if (tool === "fill") {
      if (!this.#in(p)) return
      const pts = this.#twice([p]).flatMap((q) => flood(d, ...q))
      void this.#edit(pts.map(([x, y]): Px => [x, y, this.key]), tool)
      return
    }
    this.#drag = { tool, key: tool === "eraser" ? EMPTY : this.key, from: p, last: p, stroke: newStroke(), queue: new Map(), moved: false, held: touch ? performance.now() : 0 }
    this.#extend(p)
  }
  #moveTo(e: PointerEvent) {
    if (e.pointerType === "touch") {
      if (this.#fingers.has(e.pointerId)) this.#fingers.set(e.pointerId, this.#point(e))
      if (this.#pinch) {
        const [p, q] = this.#pinch.ids.map((id) => this.#fingers.get(id)!) as [Pt, Pt]
        return this.#zoomTo(this.#pinch.zoom * Math.hypot(p[0] - q[0], p[1] - q[1]) / this.#pinch.apart, this.#pinch.at, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2])
      }
      // The finger left over from a pinch, or one beside the finger that draws
      if (e.pointerId !== this.#pen) return
    }
    // Fast strokes: use every point the browser collected, not just the last one.
    const all = this.#drag && e.getCoalescedEvents ? e.getCoalescedEvents() : []
    for (const p of all.length ? all : [e]) {
      const c = this.#cellAt(p)
      this.#setHover(c)
      if (this.#drag && (c[0] !== this.#drag.last[0] || c[1] !== this.#drag.last[1])) this.#extend(c)
    }
  }
  #extend(p: Pt) {
    const g = this.#drag!
    if (g.held && (p[0] !== g.from[0] || p[1] !== g.from[1]) && performance.now() - g.held > HOLD_MS) g.held = 0
    if (g.tool === "pencil" || g.tool === "eraser") {
      for (const [x, y] of this.#twice(line(...g.last, ...p))) if (this.#in([x, y])) g.queue.set(`${x},${y}`, [x, y, g.key])
      if (g.queue.size) requestAnimationFrame(() => this.#flush())
    } else if (g.tool !== "move") this.#ghost = this.#twice(this.#shape(g.tool, g.from, p)).filter(this.#in)
    g.moved ||= p[0] !== g.from[0] || p[1] !== g.from[1]
    g.last = p
    this.draw()
  }
  #shape = (t: ToolName, a: Pt, b: Pt): Pt[] =>
    t === "line" ? line(...a, ...b) : t === "rect" ? rect(...a, ...b, false) : ellipse(...a, ...b, false)

  #flush() {
    const g = this.#drag
    if (!g?.queue.size || g.held) return
    const cells = [...g.queue.values()]
    g.queue.clear()
    void this.#edit(cells, g.tool, g.stroke)
  }
  #up(e?: PointerEvent) {
    if (e) {
      const draws = e.pointerId === this.#pen
      if (draws && this.#drag) this.#moveTo(e)
      this.#lift(e)
      if (!draws) return
      this.#pen = null
    }
    const g = this.#drag, tap = this.#tap
    this.#tap = null
    if (tap) return this.#begin(tap.at, tap.tool)
    if (!g) return
    g.held = 0
    this.#flush()
    this.#drag = null
    if (g.tool === "move") {
      const d = this.#live.doc, dx = g.last[0] - g.from[0], dy = g.last[1] - g.from[1], cells: Px[] = []
      for (const [x, y] of rect(0, 0, d.w - 1, d.h - 1, true)) cells.push([x, y, at(d, x - dx, y - dy)])
      if (dx || dy) void this.#edit(cells, "move")
    } else if (this.#ghost.length) void this.#edit(this.#ghost.map(([x, y]): Px => [x, y, g.key]), g.tool)
    this.#ghost = []
    this.draw()
  }
  async #edit(cells: Px[], tool: ToolName, stroke?: string) {
    const d = this.#live.doc, real = cells.filter(([x, y, k]) => at(d, x, y) !== k)
    if (real.length) await this.#live.edit([{ t: "px", cells: real }], VERB[tool], { stroke }).catch(() => {})
  }

  #keys(e: KeyboardEvent) {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    const d = this.#live.doc
    if (step) {
      e.preventDefault()
      const h = this.#hover ?? [Math.floor(d.w / 2), Math.floor(d.h / 2)]
      const next: Pt = this.#hover ? [Math.max(0, Math.min(d.w - 1, h[0]! + step[0]!)), Math.max(0, Math.min(d.h - 1, h[1]! + step[1]!))] : (h as Pt)
      this.#keyboard = true
      this.#setHover(next)
      this.#reveal(next)
      if (this.#drag) this.#extend(next)
    } else if (this.#live.looks) return
    else if ((e.key === " " || e.key === "Enter") && this.#hover && !e.repeat) {
      e.preventDefault()
      // Shapes: first press sets the start, second press the end. Others act at once.
      if (this.#drag) this.#up()
      else {
        this.#begin(this.#hover, this.tool)
        if (this.tool === "pencil" || this.tool === "eraser") this.#up()
      }
    } else if (e.key === "Escape" && this.#drag) {
      this.#drag = null
      this.#ghost = []
      this.draw()
    }
  }

  /** Keeps the cursor of the keyboard in view, with a pixel to spare. */
  #reveal([x, y]: Pt) {
    if (this.#zoom === 1) return
    const s = this.#cell, over = (at: number, view: number) => (at < s ? at - s : at + 2 * s > view ? at + 2 * s - view : 0)
    this.#slide(over(this.#x0 + x * s, this.#w), over(this.#y0 + y * s, this.#h))
  }

  draw() {
    if (this.#dirty) return
    this.#dirty = true
    requestAnimationFrame(() => { this.#dirty = false; this.#paint() })
  }

  #paint() {
    const d = this.#live.doc, c = this.#c, s = this.#cell, X = this.#x0, Y = this.#y0
    if (!d || !this.#w) return
    c.clearRect(0, 0, this.#w, this.#h)
    const W = d.w * s, H = d.h * s

    this.#rulers(d, W, H)
    c.fillStyle = "rgba(9, 38, 31, .42)"
    c.fillRect(X, Y, W, H)
    if (d.print.stand === "base") {
      const mm = s / d.print.pixel, bw = d.print.baseDiameter * mm
      const low = this.#lowest(d)
      if (low) {
        c.fillStyle = "rgba(9, 38, 31, .55)"
        c.fillRect(X + ((low.l + low.r + 1) / 2) * s - bw / 2, Y + (low.y + 1) * s, bw, BASE_THICKNESS * mm)
      }
    }

    const move = this.#drag?.tool === "move" ? [this.#drag.last[0] - this.#drag.from[0], this.#drag.last[1] - this.#drag.from[1]] as Pt : [0, 0] as Pt
    const high = (x: number, y: number) => swatchOf(d, at(d, x, y))?.height ?? -1
    c.save()
    c.beginPath()
    c.rect(X, Y, W, H)
    c.clip()
    const edge = Math.max(1, Math.round(s / 10))
    for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
      const sw = swatchOf(d, at(d, x, y))
      if (!sw) continue
      const px = X + (x + move[0]) * s, py = Y + (y + move[1]) * s, me = sw.height
      c.fillStyle = sw.hex
      c.fillRect(px, py, s, s)
      if (s < 7) continue
      c.fillStyle = "rgba(255,255,255,.3)"
      if (high(x, y - 1) < me) c.fillRect(px, py, s, edge)
      if (high(x - 1, y) < me) c.fillRect(px, py, edge, s)
      c.fillStyle = "rgba(0,0,0,.32)"
      if (high(x, y + 1) < me) c.fillRect(px, py + s - edge, s, edge)
      if (high(x + 1, y) < me) c.fillRect(px + s - edge, py, edge, s)
    }
    // Drawn by finger and not sent yet
    if (this.#drag?.held) for (const [x, y, k] of this.#drag.queue.values()) {
      c.fillStyle = swatchOf(d, k)?.hex ?? "#184a3e"
      c.fillRect(X + x * s, Y + y * s, s, s)
    }
    if (this.#ghost.length) {
      c.fillStyle = this.#drag?.key === EMPTY ? "#184a3e" : swatchOf(d, this.#drag?.key ?? "")?.hex ?? "#fff"
      for (const [x, y] of this.#ghost) c.fillRect(X + x * s, Y + y * s, s, s)
    }
    c.restore()

    c.lineWidth = 1
    if (s >= 6) {
      c.strokeStyle = "rgba(214, 236, 200, .13)"
      c.beginPath()
      for (let x = 0; x <= d.w; x++) { c.moveTo(X + x * s + 0.5, Y); c.lineTo(X + x * s + 0.5, Y + H) }
      for (let y = 0; y <= d.h; y++) { c.moveTo(X, Y + y * s + 0.5); c.lineTo(X + W, Y + y * s + 0.5) }
      c.stroke()
    }
    if (this.mirror) {
      c.strokeStyle = "#f7b718"
      c.setLineDash([5, 4])
      c.beginPath()
      c.moveTo(X + W / 2, Y - 6)
      c.lineTo(X + W / 2, Y + H + 6)
      c.stroke()
      c.setLineDash([])
    }

    c.strokeStyle = "#ff5a4a"
    c.lineWidth = 2
    for (const [x, y] of this.loose) {
      c.strokeRect(X + x * s + 1, Y + y * s + 1, s - 2, s - 2)
      c.beginPath()
      c.moveTo(X + x * s + 2, Y + (y + 1) * s - 2)
      c.lineTo(X + (x + 1) * s - 2, Y + y * s + 2)
      c.stroke()
    }

    this.#others(X, Y, s)

    if (this.#hover) {
      const [x, y] = this.#hover
      for (const [hx, hy] of this.#twice([[x, y]])) {
        c.lineWidth = 3
        c.strokeStyle = "#10201b"
        c.strokeRect(X + hx * s + 0.5, Y + hy * s + 0.5, s, s)
        c.lineWidth = 1.5
        c.strokeStyle = "#fff"
        c.strokeRect(X + hx * s + 0.5, Y + hy * s + 0.5, s, s)
      }
    }
  }

  /** What the others are doing: fresh pixels light up, and a name tag shows where. */
  #others(X: number, Y: number, s: number) {
    const c = this.#c, now = performance.now(), last = 2600
    this.#glow = this.#glow.filter((g) => now - g.from < last)
    for (const g of this.#glow) {
      const t = (now - g.from) / last
      c.globalAlpha = this.#still.matches ? 0.5 : (1 - t) ** 1.5
      c.strokeStyle = g.by.colour
      c.lineWidth = 2
      for (const [x, y] of g.pixels) c.strokeRect(X + x * s + 1, Y + y * s + 1, s - 1, s - 1)
      c.globalAlpha = 1
      if (g.by.kind === "agent") {
        const xs = g.pixels.map((p) => p[0]), ys = g.pixels.map((p) => p[1])
        this.#tag(g.by, X + (Math.max(...xs) + 1) * s, Y + Math.min(...ys) * s)
      }
    }
    if (this.#glow.length) this.draw()
    for (const [id, [x, y]] of this.#live.cursors) {
      const p = this.#live.people.find((q) => q.id === id)
      if (!p) continue
      c.strokeStyle = p.colour
      c.lineWidth = 2
      c.strokeRect(X + x * s, Y + y * s, s, s)
      this.#tag(p, X + (x + 1) * s, Y + y * s)
    }
  }
  #tag(p: Person, x: number, y: number) {
    if (x < 0 || y < 0 || x > this.#w || y > this.#h) return // zoomed in on another part
    const c = this.#c
    c.font = "600 12px 'Archivo Variable', sans-serif"
    const w = c.measureText(p.name).width + 12
    const tx = Math.min(x + 3, this.#w - w - 4), ty = Math.max(4, y - 20)
    c.fillStyle = p.colour
    c.fillRect(tx, ty, w, 19)
    c.fillStyle = "#fff"
    c.fillText(p.name, tx + 6, ty + 13.5)
  }

  #lowest(d: Doc) {
    for (let y = d.h - 1; y >= 0; y--) {
      const row = d.cells.slice(y * d.w, (y + 1) * d.w), l = row.search(/[^.]/)
      if (l >= 0) return { y, l, r: row.length - 1 - [...row].reverse().findIndex((k) => k !== EMPTY) }
    }
    return null
  }

  #rulers(d: Doc, W: number, H: number) {
    const c = this.#c, mm = this.#cell / d.print.pixel, X = this.#x0, Y = this.#y0
    const every = mm * 10 > 34 ? 10 : 20
    c.strokeStyle = "rgba(214, 236, 200, .5)"
    c.fillStyle = "rgba(228, 243, 218, .85)"
    c.lineWidth = 1
    c.font = "500 11px 'Archivo Variable', sans-serif"
    c.beginPath()
    c.textAlign = "center"
    for (let v = 0; v * mm <= W + 0.5; v++) {
      const len = v % 10 === 0 ? 9 : v % 5 === 0 ? 6 : 3, x = Math.round(X + v * mm) + 0.5
      if (mm < 3 && v % 5) continue
      c.moveTo(x, Y - 4)
      c.lineTo(x, Y - 4 - len)
      if (v % every === 0) c.fillText(v === 0 ? "0 mm" : String(v), x, Y - 16)
    }
    c.textAlign = "right"
    for (let v = 0; v * mm <= H + 0.5; v++) {
      const len = v % 10 === 0 ? 9 : v % 5 === 0 ? 6 : 3, y = Math.round(Y + H - v * mm) + 0.5
      if (mm < 3 && v % 5) continue
      c.moveTo(X - 4, y)
      c.lineTo(X - 4 - len, y)
      if (v && v % every === 0) c.fillText(String(v), X - 16, y + 4)
    }
    c.stroke()
    c.textAlign = "left"
  }
}
