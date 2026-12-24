// On the start page: three hands draw the goblin at once, two people and an agent.
import { EMPTY } from "../shared/doc.ts"
import { STARTERS } from "../shared/starters.ts"
import { el } from "./dom.ts"

const HANDS = [
  { name: "You", hex: "#1769d2", keys: "k", speed: 15 },
  { name: "Mia", hex: "#b3327f", keys: "gy", speed: 10 },
  { name: "Claude", hex: "#16201c", keys: "ns", speed: 7, agent: true },
]
const PAPER = "#f8f9f4", GRID = "rgb(22 32 28 / .1)"
export function together() {
  const d = STARTERS.goblin!, W = d.w + 6, H = d.h + 4, canvas = el("canvas", { role: "img", "aria-label": "Two people and an AI agent drawing a goblin on the same canvas, each with their own cursor" })
  const c = canvas.getContext("2d")!
  // Each hand always goes on to the nearest pixel, as people do.
  const paths = HANDS.map((h) => {
    const left: [number, number][] = []
    for (let i = 0; i < d.cells.length; i++) if (d.cells[i] !== EMPTY && h.keys.includes(d.cells[i]!)) left.push([i % d.w, Math.floor(i / d.w)])
    const out = [left.shift()!]
    while (left.length) {
      const [x, y] = out.at(-1)!
      let best = 0, far = Infinity
      left.forEach((p, i) => { const f = Math.hypot(p[0] - x, p[1] - y); if (f < far) { far = f; best = i } })
      out.push(left.splice(best, 1)[0]!)
    }
    return out
  })
  const long = Math.max(...paths.map((p, i) => p.length / HANDS[i]!.speed))
  const draw = (t: number) => {
    const w = canvas.clientWidth, r = Math.min(devicePixelRatio, 2), s = w / W
    if (!w) return
    if (canvas.width !== Math.round(w * r)) { canvas.width = Math.round(w * r); canvas.height = Math.round(s * H * r) }
    c.setTransform(r, 0, 0, r, 0, 0)
    c.fillStyle = PAPER
    c.fillRect(0, 0, w, s * H)
    c.fillStyle = GRID
    for (let x = 1; x < W; x++) c.fillRect(Math.round(x * s), 0, 1, s * H)
    for (let y = 1; y < H; y++) c.fillRect(0, Math.round(y * s), w, 1)
    const colour = Object.fromEntries(d.palette.map((p) => [p.key, p.hex]))
    paths.forEach((p, i) => p.slice(0, Math.floor(t * HANDS[i]!.speed)).forEach(([x, y]) => {
      c.fillStyle = colour[d.cells[y * d.w + x]!]!
      c.fillRect(Math.floor((x + 3) * s), Math.floor((y + 2) * s), Math.ceil(s) + 0.5, Math.ceil(s) + 0.5)
    }))
    c.font = "650 14px 'Archivo Variable', sans-serif"
    paths.forEach((p, i) => {
      const h = HANDS[i]!, at = Math.min(p.length - 1, t * h.speed), a = p[Math.floor(at)]!, b = p[Math.ceil(at)]!, f = at % 1
      const x = (a[0] + (b[0] - a[0]) * f + 3.5) * s, y = (a[1] + (b[1] - a[1]) * f + 2.5) * s
      c.fillStyle = h.hex
      c.strokeStyle = "#fff"
      c.lineWidth = 2
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + 5, y + 17); c.lineTo(x + 9, y + 10); c.lineTo(x + 17, y + 8); c.closePath(); c.stroke(); c.fill()
      const wide = c.measureText(h.name).width + 16
      c.beginPath(); c.roundRect(x + 12, y + 14, wide, 24, h.agent ? 3 : 12); c.fill()
      c.fillStyle = "#fff"
      c.fillText(h.name, x + 20, y + 31)
    })
  }
  // Nobody has to watch it: it rests out of sight, when paused, and from the start for those who want less motion.
  let playing = !matchMedia("(prefers-reduced-motion: reduce)").matches, seen = false, running = false, last = 0, t = playing ? 2.5 : long * 0.62
  const tick = (now: number) => {
    if (!(running = playing && seen)) return
    t = (t + Math.min(100, now - last) / 1000) % (long + 3)
    last = now
    draw(t)
    requestAnimationFrame(tick)
  }
  const go = () => { if (running || !playing || !seen) return; running = true; last = performance.now(); requestAnimationFrame(tick) }
  const button: HTMLButtonElement = el("button", { type: "button", className: "pause", onclick: () => { playing = !playing; button.textContent = playing ? "Pause" : "Play"; go() } }, playing ? "Pause" : "Play")
  new IntersectionObserver(([e]) => { seen = e!.isIntersecting; go() }).observe(canvas)
  new ResizeObserver(() => draw(t)).observe(canvas)
  return el("div", { className: "together" }, canvas, button)
}
