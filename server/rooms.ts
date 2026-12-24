import { randomInt } from "node:crypto"
import { EventEmitter } from "node:events"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { applyAll, BadEdit, type Doc, type Op } from "../shared/doc.ts"
import type { Entry, Person, ToClient } from "../shared/protocol.ts"

const KEEP_HISTORY = 200
const AGENT_AWAY_MS = 90_000
const UNLOAD_MS = 5 * 60_000
const COLOURS = ["#e4572e", "#3d7ee8", "#a24fd6", "#0e9f8e", "#d63a7a", "#b7791f", "#5b6cf0", "#4c9a2a"]

type StoredEntry = Entry & { inverse: Op[] }
type Stored = { doc: Doc; rev: number; entries: StoredEntry[] }

export const cleanName = (v: unknown, fallback: string) =>
  (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 24) : "") || fallback
const colourFor = (id: string) => COLOURS[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLOURS.length]!
export const person = (id: string, name: string, kind: Person["kind"]): Person => ({ id, name, kind, colour: colourFor(id) })
export const agentPerson = (name: unknown) => {
  const n = cleanName(name, "Agent")
  return person("agent:" + n.toLowerCase(), n, "agent")
}
const publicEntry = ({ inverse: _, ...e }: StoredEntry): Entry => e

/** One drawing, its history and the people in it. Emits "message" for everyone. */
export class Room extends EventEmitter<{ message: [ToClient] }> {
  readonly id: string
  doc: Doc
  rev: number
  readonly humans = new Map<object, Person>()
  #agents = new Map<string, { person: Person; timer: NodeJS.Timeout }>()
  #entries: StoredEntry[]
  #file: string
  #saveTimer?: NodeJS.Timeout
  #saving = Promise.resolve()
  /** Edits already applied, so one resent after a dropped connection is not applied twice. */
  #seen = new Set<string>()

  constructor(id: string, file: string, s: Stored) {
    super()
    this.setMaxListeners(0)
    this.id = id
    this.#file = file
    this.doc = s.doc
    this.rev = s.rev
    this.#entries = s.entries
  }

  get entries() { return this.#entries.map(publicEntry) }
  get people() {
    const all = [...this.humans.values(), ...[...this.#agents.values()].map((a) => a.person)]
    return [...new Map(all.map((p) => [p.id, p])).values()] // one person, several tabs
  }
  get idle() { return !this.humans.size && !this.#agents.size && !this.listenerCount("message") }

  edit(by: Person, ops: Op[], label: string, extra: { stroke?: string; mid?: string } = {}): Entry | null {
    if (!Array.isArray(ops) || ops.length > 200) throw new BadEdit("Too many edits at once.")
    const { doc, inverse } = extra.mid && this.#seen.has(extra.mid) ? { doc: this.doc, inverse: [] } : applyAll(this.doc, ops)
    let entry = this.#entries.at(-1)
    if (!inverse.length) {
      // Nothing changed, but the sender still waits for its confirmation.
      if (extra.mid) this.emit("message", { t: "edit", rev: this.rev, ops: [], entry: entry ? publicEntry(entry) : { id: 0, by, label: "", at: 0, undone: false }, by, mid: extra.mid })
      return null
    }
    if (entry && extra.stroke && entry.stroke === extra.stroke && entry.by.id === by.id && !entry.undone) {
      entry.inverse = [...inverse, ...entry.inverse]
      entry.at = Date.now()
    } else {
      entry = { id: (entry?.id ?? 0) + 1, by, label: cleanLabel(label), at: Date.now(), undone: false, stroke: extra.stroke, inverse }
      this.#entries.push(entry)
      if (this.#entries.length > KEEP_HISTORY) this.#entries.shift()
    }
    this.#commit(doc, ops, entry, by, extra.mid)
    return publicEntry(entry)
  }

  /** Undo, or redo, one line of the history. Later work on the same pixels is left alone. */
  setUndone(by: Person, id: number, undone: boolean, mid?: string): Entry {
    const entry = this.#entries.find((e) => e.id === id)
    if (!entry) throw new BadEdit("That change is too old to undo.")
    const ops = entry.undone === undone ? [] : entry.inverse
    const { doc, inverse } = applyAll(this.doc, ops)
    if (entry.undone !== undone) entry.inverse = inverse
    entry.undone = undone
    this.#commit(doc, ops, entry, by, mid)
    return publicEntry(entry)
  }

  #commit(doc: Doc, ops: Op[], entry: StoredEntry, by: Person, mid?: string) {
    if (mid) {
      this.#seen.add(mid)
      if (this.#seen.size > 1000) this.#seen.delete(this.#seen.values().next().value!)
    }
    this.doc = doc
    this.rev++
    this.emit("message", { t: "edit", rev: this.rev, ops, entry: publicEntry(entry), by, mid })
    this.#saveTimer ??= setTimeout(() => void this.save(), 800)
  }

  seeAgent(p: Person) {
    const known = this.#agents.get(p.id)
    clearTimeout(known?.timer)
    const timer = setTimeout(() => { this.#agents.delete(p.id); this.announce() }, AGENT_AWAY_MS)
    timer.unref()
    this.#agents.set(p.id, { person: p, timer })
    if (!known) this.announce()
  }
  announce() { this.emit("message", { t: "people", people: this.people }) }

  /** Only when something changed, so a server that is shutting down never writes over newer work. */
  async saveIfChanged() { await (this.#saveTimer ? this.save() : this.#saving) }
  save() {
    clearTimeout(this.#saveTimer)
    this.#saveTimer = undefined
    return (this.#saving = this.#saving.then(async () => {
      const data: Stored = { doc: this.doc, rev: this.rev, entries: this.#entries }
      await writeFile(this.#file + ".tmp", JSON.stringify(data))
      await rename(this.#file + ".tmp", this.#file)
    }).catch((e) => console.error(`Could not save room ${this.id}:`, e)))
  }
}
const cleanLabel = (v: unknown) =>
  (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 80) : "") || "Edited"

const WORDS_A = "brave tiny mossy iron sleepy golden grumpy lucky ember frosty hidden noble rusty swift wobbly cosmic".split(" ")
const WORDS_B = "owl knight goblin potion wizard slime turnip dragon beacon badger anvil mushroom raven golem lantern axe".split(" ")
const CODE = "abcdefghjkmnpqrstuvwxyz23456789"
const pick = <T>(a: ArrayLike<T>) => a[randomInt(a.length)]!
const isId = (id: string) => /^[a-z]{3,10}-[a-z]{3,10}-[a-z2-9]{6}$/.test(id)

export class Rooms {
  #dir: string
  #open = new Map<string, Promise<Room | null>>()

  constructor(dir: string) {
    this.#dir = dir
    setInterval(() => void this.#unload(), UNLOAD_MS).unref()
  }

  async create(doc: Doc): Promise<Room> {
    await mkdir(this.#dir, { recursive: true })
    const id = `${pick(WORDS_A)}-${pick(WORDS_B)}-${Array.from({ length: 6 }, () => pick(CODE)).join("")}`
    const room = new Room(id, join(this.#dir, id + ".json"), { doc, rev: 1, entries: [] })
    this.#open.set(id, Promise.resolve(room))
    await room.save()
    return room
  }

  get(id: string): Promise<Room | null> {
    if (!isId(id)) return Promise.resolve(null)
    let room = this.#open.get(id)
    if (!room) {
      const file = join(this.#dir, id + ".json")
      room = readFile(file, "utf8").then(
        (s) => new Room(id, file, JSON.parse(s) as Stored),
        (e: NodeJS.ErrnoException) => { this.#open.delete(id); if (e.code === "ENOENT") return null; throw e },
      )
      this.#open.set(id, room)
    }
    return room
  }

  async #unload() {
    for (const [id, p] of this.#open) {
      const room = await p.catch(() => null)
      if (!room?.idle) continue
      await room.saveIfChanged()
      if (room.idle) this.#open.delete(id)
    }
  }
  async saveAll() {
    await Promise.all([...this.#open.values()].map(async (p) => (await p.catch(() => null))?.saveIfChanged()))
  }
}
