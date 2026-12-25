// What was changed in a mini, and how to take it back.
import type { Op, Px } from "../shared/doc.ts"
import type { Entry } from "../shared/protocol.ts"
import { LIMITS } from "./limits.ts"

/**
 * The same way back in fewer steps: each pixel once, from its last colour to its first.
 * A step that starts from a colour the pixel no longer has by then belongs to a time before
 * someone else drew there. It would do nothing, so it is left out.
 */
export function tidy(ops: Op[]): Op[] {
  const out: Op[] = []
  let pixels = new Map<number, Px>()
  const flush = () => {
    const cells = [...pixels.values()].filter((c) => c[2] !== c[3])
    if (cells.length) out.push({ t: "px", cells })
    pixels = new Map()
  }
  for (const op of ops) {
    if (op.t === "px") {
      for (const c of op.cells) {
        const [x, y, key, onlyIf] = c, at = y * 65536 + x, last = pixels.get(at)
        if (onlyIf == null) { flush(); out.push({ t: "px", cells: [c] }) } // never made here, so play safe
        else if (!last) pixels.set(at, [x, y, key, onlyIf])
        else if (last[2] === onlyIf) last[2] = key
      }
      continue
    }
    flush()
    const last = out.at(-1)
    if (last && ((op.t === "name" && last.t === "name") || (op.t === "swatch" && last.t === "swatch" && last.swatch.key === op.swatch.key))) out.pop()
    out.push(op)
  }
  flush()
  return out
}

const size = (s: string) => Buffer.byteLength(s)
/** `inverse` stays text until it is needed: that is far smaller, and saving costs nothing. */
type Line = { entry: Entry; inverse: string; bytes: number }
const line = (entry: Entry, inverse: string): Line => ({ entry, inverse, bytes: size(inverse) + size(JSON.stringify(entry)) + 12 })

export class History {
  #lines: Line[] = []
  #lastId = 0
  #bytes = 0
  #onSize: (change: number) => void
  /** The latest entry's way back as objects, while a stroke is still growing. */
  #open?: { line: Line; ops: Op[] }

  /** `onSize` hears about every change in size, for the total of all minis. */
  constructor(stored: unknown, onSize: (change: number) => void = () => {}) {
    this.#onSize = onSize
    for (const e of Array.isArray(stored) ? stored : []) {
      if (!Number.isSafeInteger(e?.id) || typeof e.by?.id !== "string" || !Array.isArray(e.inverse)) continue
      const { inverse, ...entry } = e as Entry & { inverse: Op[] }
      let text = JSON.stringify(inverse)
      const short = inverse.length === 1 && inverse[0]!.t === "px" && inverse[0]!.cells?.length <= 4096
      if (text.length > 1000 && !short) text = JSON.stringify(tidy(inverse))
      this.#lastId = Math.max(this.#lastId, entry.id)
      if (size(text) <= LIMITS.entryBytes) this.#push(line(entry, text))
    }
    this.trim(LIMITS.historyBytes)
  }

  get entries(): Entry[] { return this.#lines.map((l) => l.entry) }
  get bytes() { return this.#bytes }
  get last() { return this.#lines.at(-1)?.entry }
  find(id: number) { return this.#lines.find((l) => l.entry.id === id)?.entry }
  inverse(entry: Entry): Op[] { return JSON.parse(this.#line(entry).inverse) }
  #line(entry: Entry) { return this.#lines.find((l) => l.entry === entry)! }

  #push(l: Line) { this.#lines.push(l); this.#grow(l.bytes) }
  #grow(by: number) { this.#bytes += by; this.#onSize(by) }

  /** Null if this single change is larger than an entry may be. */
  add(entry: Omit<Entry, "id">, inverse: Op[]): Entry | null {
    const text = JSON.stringify(inverse)
    if (size(text) > LIMITS.entryBytes) return null
    const l = line({ id: ++this.#lastId, ...entry }, text)
    this.#push(l)
    this.#open = undefined
    return l.entry
  }
  /** Adds to the latest entry. False if it is full. */
  extend(inverse: Op[]): boolean {
    const l = this.#lines.at(-1)!
    const ops = tidy([...inverse, ...(this.#open?.line === l ? this.#open.ops : this.inverse(l.entry))])
    if (!this.#replace(l, ops)) return false
    this.#open = { line: l, ops }
    return true
  }
  /** After an undo or redo: the way back is now the other way round. */
  turn(entry: Entry, inverse: Op[]) {
    const l = this.#line(entry), before = l.bytes
    l.inverse = JSON.stringify(tidy(inverse))
    l.bytes = line(entry, l.inverse).bytes // the entry itself has changed, too
    this.#open = undefined
    this.#grow(l.bytes - before)
  }
  #replace(l: Line, ops: Op[]) {
    const text = JSON.stringify(ops), change = size(text) - size(l.inverse)
    if (size(text) > LIMITS.entryBytes) return false
    this.#open = undefined
    l.inverse = text
    l.bytes += change
    this.#grow(change)
    return true
  }

  /** Drops the oldest entries until the rest fits. The latest one stays: what was just done can always be undone. */
  trim(allowed: number) {
    let n = 0, bytes = this.#bytes
    while (n < this.#lines.length - 1 && (bytes > allowed || this.#lines.length - n > LIMITS.historyLines)) bytes -= this.#lines[n++]!.bytes
    if (!n) return
    this.#lines.splice(0, n)
    this.#grow(bytes - this.#bytes)
    if (!this.#lines.includes(this.#open?.line as Line)) this.#open = undefined
  }

  /** As it goes into the file. */
  json(): string {
    this.#open = undefined
    return `[${this.#lines.map((l) => `${JSON.stringify(l.entry).slice(0, -1)},"inverse":${l.inverse}}`).join(",")}]`
  }
}
