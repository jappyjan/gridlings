import { chosenName } from "../shared/names.ts"
import { EMPTY, swatchOf, type Doc } from "../shared/doc.ts"

type Props = Record<string, unknown>

/** Small element builder. Text goes in as text nodes, so names typed by others are never markup. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v as EventListener)
    else if (k in node && !k.includes("-") && k !== "list" && k !== "role") (node as any)[k] = v
    else node.setAttribute(k, v === true ? "" : String(v))
  }
  node.append(...kids.filter((x): x is Node | string => x != null && x !== false))
  return node
}

/** The drawing from the front, one screen pixel each; the page enlarges it. */
export function picture(d: Doc): HTMLCanvasElement {
  const c = el("canvas", { width: d.w, height: d.h, "aria-hidden": "true" }), g = c.getContext("2d")
  for (let i = 0; g && i < d.cells.length; i++) {
    if (d.cells[i] === EMPTY) continue
    g.fillStyle = swatchOf(d, d.cells[i]!)?.hex ?? "#888"
    g.fillRect(i % d.w, (i / d.w) | 0, 1, 1)
  }
  return c
}

/** Icons are pixel art too: 11 x 11 rows, '#' is ink. */
const ICONS: Record<string, string> = {
  pencil: "........##.|.......####|......####.|.....####..|....####...|...####....|..####.....|.#.##......|.#..#......|.###.......|...........",
  eraser: "...........|......###..|.....#####.|....#######|...#######.|..#.#####..|.#...###...|.##...#....|..##.#.....|...##......|.##########",
  fill: "....#......|...#.#.....|...#..#....|..#####....|.#######.#.|#########..|.#######.##|..#####..##|...###...##|....#.....#|...........",
  line: ".........##|........##.|.......##..|......##...|.....##....|....##.....|...##......|..##.......|.##........|##.........|...........",
  rect: "...........|###########|#.........#|#.........#|#.........#|#.........#|#.........#|#.........#|#.........#|###########|...........",
  ellipse: "...#####...|.##.....##.|.#.......#.|#.........#|#.........#|#.........#|#.........#|#.........#|.#.......#.|.##.....##.|...#####...",
  pick: "........##.|.......####|.....#.####|......####.|.....####..|....#.###..|...#...#...|..#...#....|.#...#.....|.#.##......|.##........",
  list: "###........|###.#######|###........|...........|###........|###.#######|###........|...........|###........|###.#######|###........",
  figure: "....###....|....###....|....###....|..#######..|..#######..|....###....|....###....|...##.##...|...##.##...|.#########.|.#########.",
  plus: "...........|.....#.....|.....#.....|.....#.....|.....#.....|.#########.|.....#.....|.....#.....|.....#.....|.....#.....|...........",
  cross: "...........|.##.....##.|.###...###.|..###.###..|...#####...|....###....|...#####...|..###.###..|.###...###.|.##.....##.|...........",
  move: ".....#.....|....###....|.....#.....|.....#.....|.#...#...#.|###########|.#...#...#.|.....#.....|.....#.....|....###....|.....#.....",
  eye: "...........|...........|...#####...|.##.....##.|#...###...#|#...###...#|#...###...#|.##.....##.|...#####...|...........|...........",
  mirror: ".....#.....|...........|.##..#..##.|.###...###.|.####.####.|.####.####.|.####.####.|.###...###.|.##..#..##.|...........|.....#.....",
  undo: "...........|...#.......|..##.......|.#######...|########...|.#######.#.|..##....##.|...#.....##|.........##|........##.|....####...",
  enlarge: ".......####|.........##|........#.#|.......#..#|...........|...........|...........|#..#.......|#.#........|##.........|####.......",
  close: "...........|.##.....##.|.###...###.|..###.###..|...#####...|....###....|...#####...|..###.###..|.###...###.|.##.....##.|...........",
  redo: "...........|.......#...|.......##..|...#######.|...########|.#.#######.|.##....##..|##.....#...|##.........|.##........|...####....",
}
export function icon(name: keyof typeof ICONS | string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  svg.setAttribute("viewBox", "0 0 11 11")
  svg.setAttribute("aria-hidden", "true")
  svg.setAttribute("shape-rendering", "crispEdges")
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path")
  path.setAttribute("d", ICONS[name]!.split("|").flatMap((r, y) => [...r.matchAll(/#+/g)].map((m) => `M${m.index} ${y}h${m[0].length}v1h-${m[0].length}z`)).join(""))
  path.setAttribute("fill", "currentColor")
  svg.append(path)
  return svg
}

/** A text with links or buttons in it: `make` gets what stands in [brackets]. */
export function rich(text: string, make: (inside: string) => Node): (Node | string)[] {
  return text.split(/\[([^\]]*)\]/).map((part, i) => (i % 2 ? make(part) : part)).filter((part) => part !== "")
}

export async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

export const read = <T>(key: string, or: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? or } catch { return or } }
export const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* private mode: fine */ } }

export const prefs = { get: (k: string, or: string) => read(`gridlings.${k}`, or), set: (k: string, v: string) => write(`gridlings.${k}`, v) }

const random = (bytes: number) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
/** A mark for one edit or one stroke. Nobody can guess the next one. */
export const mark = () => random(12)

/** Links for looking only say so themselves. */
export const pathOf = (link: string) => `/${link.startsWith("view-") ? "v" : "m"}/${link}`
/** `id` is the link it was opened with. */
export type Recent = { id: string; name: string; at: number }
/** Where the copy of a recent mini is kept, see copies.ts */
export const COPY = "gridlings.copy."
const keepRecent = (list: Recent[]) => {
  write("gridlings.recent", list)
  // A copy goes together with its entry.
  try { for (const key of Object.keys(localStorage)) if (key.startsWith(COPY) && !list.some((r) => COPY + r.id === key)) localStorage.removeItem(key) } catch { /* private mode */ }
}
export const recent = {
  list: () => read<Recent[]>("gridlings.recent", []),
  add: (id: string, name: string) => keepRecent([{ id, name, at: Date.now() }, ...recent.list().filter((r) => r.id !== id)].slice(0, 12)),
  drop: (id: string) => keepRecent(recent.list().filter((r) => r.id !== id)),
}
export const me = {
  /** Proves to the server that this is the same browser as before. The number used earlier was shown to everyone, so it cannot do that. */
  secret: read("gridlings.secret", "") || (() => { const secret = random(24); write("gridlings.secret", secret); return secret })(),
  /** Chosen in another tab. "" if taken away there, which only the author of a mini may do. */
  onRenamed(then: (name: string) => void): () => void {
    const hear = (e: StorageEvent) => { if (e.key === "gridlings.name") then(chosenName(read("gridlings.name", ""))) }
    addEventListener("storage", hear)
    return () => removeEventListener("storage", hear)
  },
  /** "" as long as nobody has chosen one */
  name: chosenName(read("gridlings.name", "")),
  rename(name: string) { me.name = chosenName(name); write("gridlings.name", me.name) },
}
