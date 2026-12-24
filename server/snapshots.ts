// Earlier versions of a mini. They are spread over time instead of being the last so many, so a
// flood of edits cannot push them out. All of a mini are in one file, <name>.snaps: a line that
// lists them, then each drawing on its own, compressed.
import { createHash } from "node:crypto"
import { deflateRawSync, inflateRawSync } from "node:zlib"
import { DEFAULT_PRINT, type Doc, type Print, type Swatch } from "../shared/doc.ts"
import { complain, LIMITS } from "./limits.ts"
import { onDisk, type Storage } from "./storage.ts"

const MINUTE = 60_000, DAY = 86_400_000
export const EVERY_MS = 15 * MINUTE
const DAILY_MS = 30 * DAY
export const MOST = { day: 96, daily: 30, monthly: 12, before: 10 }

/** `before`: how it was right before somebody restored an earlier one. */
export type Shot = { id: number; at: number; hash: string; bytes: number; before?: true }

// ---- one drawing ----

/** Print settings are stored with their names, so there can be other ones later. */
const PRINT = (Object.keys(DEFAULT_PRINT) as (keyof Print)[]).sort()
/** The same text for the same drawing, whatever order its fields are in. */
const text = (d: Doc) => JSON.stringify([d.name, d.w, d.h, d.cells, d.palette.map((s) => [s.key, s.name, s.hex, s.height]), PRINT.filter((k) => d.print[k] != null).map((k) => [k, d.print[k]])])
const hashOf = (text: string) => createHash("sha256").update(text).digest("base64url").slice(0, 16)
export const sameDoc = (a: Doc, b: Doc) => a === b || text(a) === text(b)
function parse(t: string): Doc {
  const [name, w, h, cells, palette, print] = JSON.parse(t)
  return {
    name, w, h, cells, palette: palette.map(([key, name, hex, height]: any[]): Swatch => ({ key, name, hex, height })),
    print: Object.fromEntries(print) as Print,
  }
}

// ---- which ones stay ----

/** The first of every period of so many ms */
const firsts = (shots: Shot[], ms: number) => [...new Map(shots.toReversed().map((s) => [Math.floor(s.at / ms), s])).values()].reverse()
const VERSION = 1
const headOf = (shots: Shot[]) => Buffer.from(JSON.stringify({ version: VERSION, shots }) + "\n")
export const sizeOf = (shots: Shot[]) => headOf(shots).length + shots.reduce((n, s) => n + s.bytes, 0)

/** Everything of the last 24 hours, then one per day, then one per 30 days. What is too much in one group may still stay in the next. */
export function thin(all: Shot[], now: number, most = LIMITS.snapshotBytes): Shot[] {
  const shots = all.toSorted((a, b) => a.at - b.at || a.id - b.id), own = shots.filter((s) => !s.before)
  const day = own.filter((s) => now - s.at < DAY).slice(-MOST.day), older = own.slice(0, own.length - day.length)
  const daily = firsts(older.filter((s) => now - s.at <= DAILY_MS), DAY).slice(-MOST.daily)
  const monthly = firsts(older.filter((s) => s.at < ((daily[0] ?? day[0])?.at ?? Infinity)), DAILY_MS).slice(-MOST.monthly)
  const stay = new Set([...monthly, ...daily, ...day, ...shots.filter((s) => s.before).slice(-MOST.before)]), left = shots.filter((s) => stay.has(s))
  // Should they be too large all the same, the one that is missed least goes: closest in time to the next.
  while (left.length > 1 && sizeOf(left) > most) {
    const gap = (i: number) => (i > 0 && i < left.length ? left[i]!.at - left[i - 1]!.at : Infinity)
    let i = 1
    for (let k = 2; k < left.length; k++) if (gap(k) < gap(i)) i = k
    left.splice(gap(i - 1) < gap(i + 1) ? i - 1 : left.length === 2 ? 0 : i, 1)
  }
  return left
}

// ---- the file ----

class Damaged extends Error {}
/** The list at the start of the file, and where the drawings begin */
function readHead(start: Buffer, size: number): { shots: Shot[]; from: number } {
  const end = start.indexOf(10)
  let shots: Shot[] | undefined, version: unknown
  try { ({ shots, version } = JSON.parse(start.toString("utf8", 0, Math.max(0, end)))) } catch { /* damaged */ }
  const fine = version === VERSION && Array.isArray(shots) && shots.every((s) => s && [s.id, s.at, s.bytes].every(Number.isSafeInteger) && s.bytes >= 0 && typeof s.hash === "string")
  if (!fine || end + 1 + shots!.reduce((n, s) => n + s.bytes, 0) !== size) throw new Damaged("the list does not match the file")
  return { shots: shots!, from: end + 1 }
}
function split(file: Buffer | null): { shots: Shot[]; data: Map<number, Buffer> } {
  if (!file) return { shots: [], data: new Map() }
  const { shots, from } = readHead(file, file.length), data = new Map<number, Buffer>()
  let at = from
  for (const s of shots) data.set(s.id, file.subarray(at, (at += s.bytes)))
  return { shots, data }
}

export class Snapshots {
  #storage: Storage
  #id: string
  #shots: Shot[] = []
  /** The file could not be read, but it may be fine: what is in it is added as soon as it can be. */
  #unread = false
  /** Taken, but not in the file yet */
  #waiting = new Map<number, Buffer>()
  #changes = 0
  #stored = 0
  #skippedAt = -Infinity
  /** Both this file and the one put aside before are damaged. */
  #off = false

  private constructor(storage: Storage, id: string) { this.#storage = storage; this.#id = id }
  get #name() { return this.#id + ".snaps" }

  /** Never throws: without its earlier versions, a mini still opens. */
  static async open(storage: Storage, id: string): Promise<Snapshots> {
    const s = new Snapshots(storage, id)
    try {
      const info = await storage.info(s.#name)
      if (info) s.#shots = readHead(await storage.bytes(s.#name, 64 * 1024), info.size).shots
    } catch (e) {
      s.#unread = !(e instanceof Damaged)
      complain(s.#name, `The earlier versions in ${s.#name} cannot be read. The mini opens without them, and the file stays as it is:`, e)
    }
    return s
  }

  /** Newest first */
  get list(): readonly Shot[] { return this.#shots.toReversed() }
  get stored() { return this.#changes === this.#stored || this.#off }

  /** Before every change: keeps the drawing as it is, if the last time was long enough ago. */
  beforeChange(doc: Doc, now = Date.now()) {
    // Copies made by restoring do not count, or restoring now and then would prevent all others. After the clock was set
    // back, the newest may be in the future: that must neither prevent others nor let every change make one.
    if (this.#shots.some((s) => !s.before && Math.abs(now - s.at) < EVERY_MS)) return
    if (now - this.#skippedAt < MINUTE && now >= this.#skippedAt) return
    const t = text(doc), hash = hashOf(t), last = this.#shots.at(-1)
    // A copy made by restoring goes after ten more of them, so it does not count as this one.
    if (last?.hash !== hash || last.before) this.#add(t, hash, now)
  }
  /** Before going back to an earlier one, so that this can be taken back, too. */
  beforeRestore(doc: Doc, now = Date.now()) {
    const t = text(doc), hash = hashOf(t)
    if (!this.#shots.some((s) => s.hash === hash)) this.#add(t, hash, now, true)
  }
  #add(t: string, hash: string, now: number, before = false) {
    if (this.#off) return
    const data = deflateRawSync(t, { level: 9 }), id = Math.max(now, ...this.#shots.map((s) => s.id + 1))
    const shots = thin([...this.#shots, { id, at: now, hash, bytes: data.length, ...(before && { before: true as const }) }], now)
    // With no space left on the server, a mini may use what its snapshots already take, and all of them stay until then.
    if (this.#storage.full && onDisk(sizeOf(shots)) > onDisk(this.#shots.length ? sizeOf(this.#shots) : 0)) { this.#skippedAt = now; return }
    this.#shots = shots
    this.#waiting.set(id, data)
    const kept = new Set(shots.map((s) => s.id))
    for (const w of this.#waiting.keys()) if (!kept.has(w)) this.#waiting.delete(w)
    this.#changes++
  }

  /** Writes what is new. Throws if that is not possible now. One at a time. */
  async store() {
    while (!this.stored) {
      const changes = this.#changes
      let written: Shot[] = []
      try {
        await this.#storage.replace(this.#name, (file) => {
          const old = split(file)
          if (this.#unread) { this.#shots = thin([...old.shots, ...this.#shots], Date.now()); this.#unread = false }
          const blob = (s: Shot) => this.#waiting.get(s.id) ?? old.data.get(s.id)
          this.#shots = this.#shots.filter(blob)
          written = this.#shots
          return Buffer.concat([headOf(written), ...written.map((s) => blob(s)!)])
        })
      } catch (e) {
        if (!(e instanceof Damaged)) throw e
        await this.#putAside()
        continue
      }
      for (const s of written) this.#waiting.delete(s.id)
      this.#stored = changes
    }
  }
  /** A damaged file is kept, for whoever may still get something out of it. */
  async #putAside() {
    const aside = this.#name + ".damaged"
    if (await this.#storage.info(aside)) {
      this.#off = true
      this.#waiting.clear()
      return console.error(`${this.#name} is damaged, and ${aside} is there from before. No more versions of this mini are kept until one of them is moved away.`)
    }
    await this.#storage.move(this.#name, aside)
    console.error(`${this.#name} is damaged. It is now called ${aside}, and new versions go into a new file.`)
  }

  /** The drawings with these numbers. Those that are gone or cannot be read are left out. */
  async read(ids: number[]): Promise<Map<number, Doc>> {
    const found = new Map<number, Doc>(), wanted = this.#shots.filter((s) => ids.includes(s.id)), here = new Map(this.#waiting)
    let data = new Map<number, Buffer>()
    if (wanted.some((s) => !here.has(s.id))) try { ({ data } = split(await this.#storage.bytes(this.#name))) } catch (e) { complain(this.#name, `Could not read ${this.#name}:`, e) }
    for (const s of wanted) try {
      const t = inflateRawSync(here.get(s.id) ?? data.get(s.id)!, { maxOutputLength: 1024 * 1024 }).toString()
      if (hashOf(t) !== s.hash) throw new Damaged("not what was stored")
      found.set(s.id, parse(t))
    } catch (e) { complain(this.#name, `A version in ${this.#name} is damaged:`, e) }
    return found
  }
}
