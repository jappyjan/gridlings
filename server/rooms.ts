import { randomInt } from "node:crypto"
import { EventEmitter } from "node:events"
import { applyAll, BadEdit, cleanOps, MAX_SIDE, MIN_SIDE, type Doc, type Op } from "../shared/doc.ts"
import type { Entry, Person, ToClient } from "../shared/protocol.ts"
import { History, tidy } from "./history.ts"
import { complain, computing, LIMITS, mayUseName, Refusal } from "./limits.ts"
import { Gate, type Storage } from "./storage.ts"

const AGENT_AWAY_MS = 90_000
const UNLOAD_MS = 5 * 60_000
const SAVE_MS = 800
const COLOURS = ["#e4572e", "#3d7ee8", "#a24fd6", "#0e9f8e", "#d63a7a", "#b7791f", "#5b6cf0", "#4c9a2a"]

type Stored = { doc: Doc; rev: number; entries: unknown }

export const cleanName = (v: unknown, fallback: string) =>
  (typeof v === "string" ? v.slice(0, 200).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 24) : "") || fallback
const colourFor = (id: string) => COLOURS[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLOURS.length]!
export const person = (id: string, name: string, kind: Person["kind"]): Person => ({ id, name, kind, colour: colourFor(id) })
export const agentPerson = (name: unknown) => {
  const n = cleanName(name, "Agent")
  return person("agent:" + n.toLowerCase(), n, "agent")
}
/** Marks sent by a page: which stroke, which message. */
const mark = (v: unknown, what: string): string | undefined => {
  if (v == null) return undefined
  if (typeof v !== "string" || v.length > 64) throw new BadEdit(`${what} is not valid.`)
  return v
}

/** What a room needs to know about the rest of the server. */
export type House = {
  storage: Storage
  /** How much history a mini may keep right now */
  allowance(): number
  /** History in memory changed by so many bytes. */
  grown(by: number): void
  /** The server is stopping: what changes now would not be saved any more. */
  closing: boolean
}

/** One drawing, its history and the people in it. Emits "message" for everyone; `data` is the same as text. */
export class Room extends EventEmitter<{ message: [ToClient, data: Buffer] }> {
  readonly id: string
  doc: Doc
  rev: number
  readonly humans = new Map<object, Person>()
  /** Open connections, including those that have not said hello yet */
  connections = 0
  /** Bytes sent to people so far */
  sent = 0
  /** The latest attempt to save failed. The work is safe in memory only. */
  unsaved = false
  #agents = new Map<string, { person: Person; timer: NodeJS.Timeout }>()
  #history: History
  #house: House
  #dirty = false
  #writing = false
  #failures = 0
  #saveTimer?: NodeJS.Timeout
  #saving = Promise.resolve()
  /** Edits already applied, so one resent after a dropped connection is not applied twice. */
  #seen = new Set<string>()

  constructor(id: string, s: Stored, house: House) {
    super()
    this.setMaxListeners(0)
    this.id = id
    this.doc = s.doc
    this.rev = s.rev
    this.#house = house
    this.#history = new History(s.entries, house.grown)
  }

  get entries() { return this.#history.entries }
  get people() {
    const all = [...this.humans.values(), ...[...this.#agents.values()].map((a) => a.person)]
    return [...new Map(all.map((p) => [p.id, p])).values()] // one person, several tabs
  }
  /** Nobody is connected or waiting. An agent may still count as here for a while after its last call. */
  get vacant() { return !this.connections && !this.humans.size && !this.listenerCount("message") }
  get idle() { return this.vacant && !this.#agents.size }
  /** Nothing would be lost if this room left the memory now. */
  get saved() { return !this.#dirty && !this.#writing && !this.unsaved }

  get closing() { return this.#house.closing }
  #mayChange() { if (this.closing) throw restarting() }

  say(m: ToClient) {
    const data = Buffer.from(JSON.stringify(m))
    // A message costs more than its text, however short it is.
    this.sent += (data.length + 100) * this.humans.size
    this.emit("message", m, data)
  }

  /** Null if it changes nothing. */
  edit(by: Person, input: unknown, label: unknown, extra: { stroke?: unknown; mid?: unknown } = {}): Entry | null {
    this.#mayChange()
    const mid = mark(extra.mid, "The edit's mark"), stroke = mark(extra.stroke, "The stroke's mark"), ops = cleanOps(input)
    if (mid && this.#seen.has(mid)) return null
    const { doc, inverse } = applyAll(this.doc, ops), back = tidy(inverse)
    if (!back.length) return null
    const last = this.#history.last
    let entry: Entry | null
    if (last && stroke && last.stroke === stroke && last.by.id === by.id && !last.undone && this.#history.extend(back)) {
      entry = last
      entry.at = Date.now()
    } else entry = this.#history.add({ by, label: cleanLabel(label), at: Date.now(), undone: false, stroke }, back)
    if (!entry) throw new BadEdit("That is too much for one change. Do it in smaller steps.")
    this.#commit(doc, ops, entry, by, mid)
    return entry
  }

  /** Undo, or redo, one line of the history. Later work on the same pixels is left alone. Null if it is already like that. */
  setUndone(by: Person, id: unknown, undone: boolean, extra: { mid?: unknown } = {}): Entry | null {
    this.#mayChange()
    const mid = mark(extra.mid, "The edit's mark"), entry = this.#history.find(id as number)
    if (!entry) throw new BadEdit("That change is too old to undo.")
    if (entry.undone === undone) return null
    const ops = this.#history.inverse(entry), { doc, inverse } = applyAll(this.doc, ops)
    this.#history.turn(entry, inverse)
    entry.undone = undone
    this.#commit(doc, ops, entry, by, mid)
    return entry
  }
  has(id: unknown) { return !!this.#history.find(id as number) }

  #commit(doc: Doc, ops: Op[], entry: Entry, by: Person, mid?: string) {
    if (mid) {
      this.#seen.add(mid)
      if (this.#seen.size > 1000) this.#seen.delete(this.#seen.values().next().value!)
    }
    this.#dirty = true
    this.#history.trim(this.#house.allowance())
    this.doc = doc
    this.rev++
    this.say({ t: "edit", rev: this.rev, ops, entry, by, mid })
    this.#saveLater()
  }

  /** Lets everyone know that an agent is here, if there is a place for it. */
  letIn(who: string, p: Person) {
    if (!this.#agents.has(p.id)) {
      if (this.#agents.size >= LIMITS.roomAgents) throw new BadEdit(`There are already ${LIMITS.roomAgents} agents in this mini. Try again when one has left, which takes ${AGENT_AWAY_MS / 1000} seconds after its last call.`)
      if (!mayUseName(who, p.id)) throw tooManyNames(who)
    }
    const known = this.#agents.get(p.id)
    clearTimeout(known?.timer)
    const timer = setTimeout(() => { this.#agents.delete(p.id); this.announce() }, AGENT_AWAY_MS)
    timer.unref()
    this.#agents.set(p.id, { person: p, timer })
    if (!known) this.announce()
  }
  announce() { this.say({ t: "people", people: this.people }) }

  /** Only when something changed, so a server that is shutting down never writes over newer work. */
  async saveIfChanged() { await (this.#dirty ? this.save() : this.#saving) }
  /** Soon, or after a failure later and later. */
  #saveLater() { this.#saveTimer ??= setTimeout(() => void this.save(), this.#failures ? Math.min(60_000, 1000 * 2 ** this.#failures) : SAVE_MS) }
  save(): Promise<void> {
    clearTimeout(this.#saveTimer)
    this.#saveTimer = undefined
    return (this.#saving = this.#saving.then(async () => {
      try {
        await this.write()
        this.#failures = 0
        if (this.unsaved) { this.unsaved = false; this.say({ t: "saving", ok: true }) }
      } catch (e) {
        complain("save", `Could not save ${this.id}, will try again:`, e)
        this.#failures++
        this.#saveLater()
        if (!this.unsaved) { this.unsaved = true; this.say({ t: "saving", ok: false }) }
      }
    }))
  }
  /** Throws if the file cannot be written. */
  async write() {
    this.#writing = true
    try {
      await this.#house.storage.write(this.id + ".json", () => {
        this.#dirty = false
        // The drawing goes first: it can be read back even if the rest is damaged or far too large.
        return `{"doc":${JSON.stringify(this.doc)},"rev":${this.rev},"entries":${this.#history.json()}}`
      })
    } catch (e) {
      this.#dirty = true
      throw e
    } finally { this.#writing = false }
  }
  get historyBytes() { return this.#history.bytes }
  /** Forgets the oldest history. The drawing stays. */
  shrink(allowed: number) { this.#history.trim(allowed) }
  /** The room leaves the memory. */
  close() {
    clearTimeout(this.#saveTimer) // everything is saved; later it would write over newer work
    for (const a of this.#agents.values()) clearTimeout(a.timer)
    this.#house.grown(-this.#history.bytes)
  }
}
export const tooManyNames = (who: string) => new BadEdit(`Too many new agent names from your address (${who}). Use a name you had before, or wait a minute.`)
const restarting = () => new Refusal(503, "The server is restarting. Try again in a minute.")
const cleanLabel = (v: unknown) =>
  (typeof v === "string" ? v.slice(0, 1000).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 80) : "") || "Edited"

const WORDS_A = "brave tiny mossy iron sleepy golden grumpy lucky ember frosty hidden noble rusty swift wobbly cosmic".split(" ")
const WORDS_B = "owl knight goblin potion wizard slime turnip dragon beacon badger anvil mushroom raven golem lantern axe".split(" ")
const CODE = "abcdefghjkmnpqrstuvwxyz23456789"
const pick = <T>(a: ArrayLike<T>) => a[randomInt(a.length)]!
const isId = (id: string) => /^[a-z]{3,10}-[a-z]{3,10}-[a-z2-9]{6}$/.test(id)

/** A drawing that everything else can work with, whatever is in the file. */
function isDoc(d: any): d is Doc {
  const side = (n: unknown) => Number.isInteger(n) && (n as number) >= MIN_SIDE && (n as number) <= MAX_SIDE
  return !!d && typeof d.name === "string" && side(d.w) && side(d.h) && typeof d.cells === "string" && d.cells.length === d.w * d.h && Array.isArray(d.palette) && !!d.print && typeof d.print === "object"
}
/** Only the drawing, from the start of a file that is too large or damaged further on. */
export function salvage(text: string): Stored | null {
  if (!text.startsWith('{"doc":{')) return null
  let depth = 0, quoted = false
  for (let i = 7; i < text.length; i++) {
    const c = text[i]
    if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false }
    else if (c === '"') quoted = true
    else if (c === "{") depth++
    else if (c === "}" && !--depth) {
      try {
        const doc = JSON.parse(text.slice(7, i + 1))
        return isDoc(doc) ? { doc, rev: Number(/^,"rev":(\d{1,15})[,}]/.exec(text.slice(i + 1, i + 30))?.[1] ?? 1), entries: [] } : null
      } catch { return null }
    }
  }
  return null
}

type Open = {
  loading: Promise<Room | null>
  room?: Room
  /** Requests that are just now getting this room */
  holds: number
}

export class Rooms {
  #storage: Storage
  #house: House
  /** Least recently used first */
  #open = new Map<string, Open>()
  /** Files that could not be read, as they were then */
  #damaged = new Map<string, number>()
  #history = 0
  #reading = new Gate(4)

  constructor(storage: Storage) {
    this.#storage = storage
    this.#house = {
      storage, closing: false,
      allowance: () => {
        this.#shortenHistories()
        return storage.full || this.#history >= LIMITS.history ? LIMITS.historyBytesWhenFull : LIMITS.historyBytes
      },
      grown: (by) => { this.#history += by },
    }
    setInterval(() => void this.#unload(), UNLOAD_MS).unref()
  }
  get loaded() { return this.#open.size }

  /** Throws if there is no space for another mini. */
  async mayCreate() {
    await this.#storage.ready
    if (this.#house.closing) throw restarting()
    if (this.#storage.full) throw new Refusal(507, "There is no space for new minis at the moment. Existing minis still work. Try again another day.")
  }
  async create(doc: Doc): Promise<Room> {
    await this.mayCreate()
    this.#makeSpace()
    const id = `${pick(WORDS_A)}-${pick(WORDS_B)}-${Array.from({ length: 6 }, () => pick(CODE)).join("")}`
    const room = new Room(id, { doc, rev: 1, entries: [] }, this.#house)
    try { await room.write() } catch (e) {
      complain("create", "Could not save a new mini:", e)
      throw new Refusal(503, "The server could not save a new mini. Try again in a few minutes.")
    }
    this.#keep(id, { loading: Promise.resolve(room), room, holds: 0 })
    return room
  }

  /** Whether there is such a mini, without loading it. */
  async exists(id: string): Promise<true | null> {
    return isId(id) && (this.#open.get(id)?.room || (await this.#storage.info(id + ".json"))) ? true : null
  }

  /**
   * Use the room at once, before waiting for anything else: only then does it know that it is needed.
   * `who` pays for the computing if it has to be loaded.
   */
  async get(id: string, who?: string): Promise<Room | null> {
    if (!isId(id)) return null
    let open = this.#open.get(id)
    if (open) this.#open.delete(id) // to the end of the line
    else open = { loading: this.#reading.run(() => this.#load(id, who)), holds: 0 }
    return this.#keep(id, open)
  }
  #keep(id: string, open: Open): Promise<Room | null> {
    this.#open.set(id, open)
    open.holds++
    const forget = () => { if (this.#open.get(id) === open) this.#open.delete(id) }
    return open.loading.then(
      (room) => { if (room) open.room = room; else forget(); return room },
      (e) => { forget(); throw e },
    ).finally(() => setImmediate(() => open.holds--))
  }

  async #load(id: string, who?: string): Promise<Room | null> {
    const name = id + ".json", info = await this.#storage.info(name)
    if (!info) return null
    const damaged = () => new Refusal(500, "This mini is damaged and cannot be opened. Ask the owner of this site for a backup.")
    if (this.#damaged.get(id) === info.mtimeMs) throw damaged()
    this.#makeSpace(1)
    let stored: Stored | null = null
    const whole = info.size <= LIMITS.parseBytes, text = await (whole ? this.#storage.read(name) : this.#storage.start(name, 256 * 1024)), start = performance.now()
    if (whole) {
      try {
        const s = JSON.parse(text) as Stored
        if (isDoc(s?.doc)) stored = { ...s, rev: Number.isSafeInteger(s.rev) ? s.rev : 1 }
      } catch { /* the drawing may still be whole */ }
      if (!stored && (stored = salvage(text))) complain(name, `${name} is damaged. The drawing was recovered, its history was not.`)
    } else if ((stored = salvage(text))) complain(name, `${name} is too large. The drawing was kept, its history was not.`)
    if (!stored) {
      console.error(`${name} is damaged. It is left as it is.`)
      if (this.#damaged.size >= 1000) this.#damaged.clear()
      this.#damaged.set(id, info.mtimeMs)
      throw damaged()
    }
    const room = new Room(id, stored, this.#house)
    if (who) computing.spend(who, performance.now() - start)
    return room
  }

  /** `loading`: how many of the open rooms are the one asking. */
  #makeSpace(loading = 0) {
    this.#shortenHistories()
    const full = () => this.#open.size - loading >= LIMITS.rooms
    this.#leave(full)
    if (full() || this.#history >= LIMITS.history) throw new Refusal(503, "The server is very busy. Try again in a few minutes.")
  }
  /** Lets minis nobody uses leave the memory while `full`. Those an agent has just left go last. */
  #leave(full: () => boolean) {
    for (const free of ["idle", "vacant"] as const)
      for (const [id, open] of this.#open) {
        if (!full()) return
        if (open.room?.[free] && open.room.saved && !open.holds) this.#drop(id, open)
      }
  }
  /** Keeps all histories together within their limit. A few long ones must not keep everyone else out. */
  #shortenHistories() {
    const full = () => this.#history >= LIMITS.history
    if (!full()) return
    this.#leave(full)
    if (!full()) return
    const long = [...this.#open.values()].flatMap((o) => (o.room && o.room.historyBytes > LIMITS.historyBytesWhenFull ? [o.room] : []))
    for (const room of long.sort((a, b) => b.historyBytes - a.historyBytes)) {
      if (!full()) return
      room.shrink(LIMITS.historyBytesWhenFull)
    }
  }
  #drop(id: string, open: Open) {
    this.#open.delete(id)
    open.room!.close()
  }

  async #unload() {
    for (const [id, open] of this.#open) {
      if (!open.room?.idle) continue
      await open.room.saveIfChanged()
      if (open.room.idle && open.room.saved && !open.holds && this.#open.get(id) === open) this.#drop(id, open)
    }
  }
  /** The last thing before the server stops. Pages keep what is not confirmed and send it again after the restart. */
  async close() {
    this.#house.closing = true
    await this.saveAll()
  }
  async saveAll() { await Promise.all([...this.#open.values()].map((o) => o.room?.saveIfChanged())) }
}
