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

export async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

export const read = <T>(key: string, or: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? or } catch { return or } }
export const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* private mode: fine */ } }

export const prefs = { get: (k: string, or: string) => read(`gridlings.${k}`, or), set: (k: string, v: string) => write(`gridlings.${k}`, v) }

export type Recent = { id: string; name: string; at: number }
export const recent = {
  list: () => read<Recent[]>("gridlings.recent", []),
  add: (id: string, name: string) => write("gridlings.recent", [{ id, name, at: Date.now() }, ...recent.list().filter((r) => r.id !== id)].slice(0, 12)),
}
export const me = {
  id: read("gridlings.id", "") || (() => { const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join(""); write("gridlings.id", id); return id })(),
  name: read("gridlings.name", "Guest"),
  rename(name: string) { me.name = name.trim().slice(0, 24) || "Guest"; write("gridlings.name", me.name) },
}
