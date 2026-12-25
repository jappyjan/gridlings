import { createHmac, randomBytes } from "node:crypto"
import { EventEmitter } from "node:events"
import { applyAll, at, BadEdit, changedPixels, cleanOps, MAX_SIDE, MIN_SIDE, setTo, swatchOf, type Doc, type Op, type Print, type Px } from "../shared/doc.ts"
import { agentName, AUTHOR, chosenName, looksLike, plain } from "../shared/names.ts"
import type { Entry, Life, Person, ToClient, ToViewer } from "../shared/protocol.ts"
import { Accounts, gone, goneText, hash, proves, random, type Account, type Reason, type Seen } from "./accounts.ts"
import { History, tidy } from "./history.ts"
import { complain, computing, LIMITS, mayUseName, Refusal, Slots } from "./limits.ts"
import { isId, isView, LinkBook, newEditLink, newViewLink, replaced, type Access, type Links, type Role } from "./links.ts"
import { sameDoc, Snapshots } from "./snapshots.ts"
import { Gate, type Storage } from "./storage.ts"

const AGENT_AWAY_MS = 90_000
const UNLOAD_MS = 5 * 60_000
const SAVE_MS = 800
const COLOURS = ["#e4572e", "#3d7ee8", "#a24fd6", "#0e9f8e", "#d63a7a", "#b7791f", "#5b6cf0", "#4c9a2a"]

/** How exact the time of the last change has to be in the database: writing it there holds up everybody. */
const TOUCH_MS = 60_000
/** People are told a new date only if it moved by so much. */
const TELL_MS = 30_000

/** Numbers of people are told at most so often. */
const COUNT_MS = 2_000
const RESTORES_MS = 10 * 60_000
/** Edits remembered per person, for how many people (more than can be in a mini), and for all together */
const SEEN = 1000, SEEN_PEOPLE = 100, SEEN_ALL = 4000

type Stored = { doc: Doc; rev: number; entries: unknown; restores?: unknown; changed: number; marked: boolean; links: Links; snapshots: Snapshots }

const colourFor = (id: string) => COLOURS[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLOURS.length]!
export const person = (id: string, name: string, kind: Person["kind"]): Person => ({ id, name, kind, colour: colourFor(id) })
/** An agent without a page is known only by the name it gives. */
export const agentPerson = (name: unknown) => {
  const n = agentName(name)
  return person("agent:" + n.toLowerCase(), n, "agent")
}
/**
 * Who somebody is in one mini. Everybody there sees this, but only the browser with the secret can be this person:
 * nobody can work the secret out from it, and in another mini it looks different. The secret itself is never kept.
 */
export function whoIs(hello: { secret?: unknown; id?: unknown }, mini: string): string {
  const { secret, id } = hello
  const from = typeof secret === "string" && /^[\w-]{22,100}$/.test(secret) ? "secret " + secret
    : typeof id === "string" && id ? "old " + id.slice(0, 100) // a page opened before there were secrets
      : "nobody " + randomBytes(16).toString("hex")
  return createHmac("sha256", from).update(mini).digest("base64url").slice(0, 22)
}
/** Everybody else has to have chosen a name before this. */
export const humanPerson = (key: string, name: unknown) => person("human:" + key, chosenName(name) || AUTHOR, "human")
/** The agent in somebody's browser. It belongs to that person, whatever it is called. */
export const pageAgent = (key: string, name: unknown) => person("page:" + key, agentName(name), "agent")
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
  accounts: Accounts
}

/**
 * One drawing, its history and the people in it. `data` is the message as text.
 * "message" is for those who draw. Whoever only looks gets "view", which knows nothing of links, people or history.
 * "replaced" tells that the links of this role no longer count. "watchers": somebody who only looks came, left or has another name.
 */
export class Room extends EventEmitter<{ message: [ToClient, data: Buffer]; view: [ToViewer, data: Buffer]; replaced: [Role]; watchers: [] }> {
  /** The name it is stored under. Links come from `links`; this must never be sent to anybody. */
  readonly id: string
  links: Links
  readonly snapshots: Snapshots
  doc: Doc
  rev: number
  readonly humans = new Map<object, Person>()
  /** Open connections, including those that have not said hello yet */
  connections = 0
  /** Of these, the ones that may only look */
  viewers = 0
  /** The names of those who look, by connection. For the author alone. */
  readonly watchers = new Map<object, string>()
  readonly seats = new Slots(LIMITS.visitorViewers, LIMITS.roomViewers)
  /** Bytes sent to people so far */
  sent = 0
  /** The latest attempt to save failed. The work is safe in memory only. */
  unsaved = false
  /** Time of the last change */
  changed: number
  /** A file next to the drawing says that somebody owns it. */
  marked: boolean
  /** It is being removed, or already gone. Nothing may be done with it any more. */
  gone: Reason | null = null
  #touched: number
  #told: Life | null
  #agents = new Map<string, { person: Person; timer: NodeJS.Timeout }>()
  #history: History
  #house: House
  #dirty = false
  #writing = false
  #failures = 0
  #saveTimer?: NodeJS.Timeout
  #saving = Promise.resolve()
  /** Edits already applied, so one resent after a dropped connection is not applied twice. For each person alone, or one could block another's. */
  #seen = new Map<string, Set<string>>()
  #marks = 0
  #keeping = Promise.resolve()
  #storing = false
  #keepTimer?: NodeJS.Timeout
  #restores: number[] = []
  #counted = { at: 0, text: "", names: "[]" }
  #countTimer?: NodeJS.Timeout

  constructor(id: string, s: Stored, house: House) {
    super()
    this.setMaxListeners(0)
    this.id = id
    this.doc = s.doc
    this.rev = s.rev
    this.links = s.links
    this.snapshots = s.snapshots
    this.#house = house
    this.changed = this.#touched = s.changed
    this.marked = s.marked
    this.#told = this.life
    this.#history = new History(s.entries, house.grown)
    // The limit counts on after a restart.
    if (Array.isArray(s.restores)) this.#restores = s.restores.filter(Number.isFinite)
    // From before there were numbers: the same name twice for different people
    const named = new Map<string, Person>()
    for (const e of this.#history.entries) {
      const name = named.get(e.by.id)?.name ?? this.#apart(e.by, [...named.values()])
      if (name !== e.by.name) e.by = { ...e.by, name }
      named.set(e.by.id, e.by)
    }
  }

  get entries() { return this.#history.entries }
  get people() {
    const all = [...this.humans.values(), ...[...this.#agents.values()].map((a) => a.person)]
    return [...new Map(all.map((p) => [p.id, p])).values()] // one person, several tabs
  }
  /** Nobody is connected or waiting. An agent may still count as here for a while after its last call. */
  get vacant() { return !this.connections && !this.humans.size && !this.listenerCount("message") && !this.listenerCount("view") }
  get idle() { return this.vacant && !this.#agents.size }
  /** Somebody who may draw is here. Whoever only looks does not make a mini stay. */
  get inUse() { return this.connections > this.viewers || !!this.humans.size || !!this.listenerCount("message") || !!this.#agents.size }
  /** Nothing would be lost if this room left the memory now. */
  get saved() { return !this.#dirty && !this.#writing && !this.unsaved && this.snapshots.stored }

  get closing() { return this.#house.closing }
  /** The one check before every change, whoever makes it and whichever way it comes. */
  #mayChange() {
    if (this.gone) throw gone(this.gone)
    if (this.closing) throw restarting()
    const why = this.#house.accounts.refuses(this.id)
    if (!why) return
    this.tellLife()
    throw new Refusal(423, why)
  }
  /** How long it stays, as everyone may know it */
  get life(): Life | null { return this.#house.accounts.life(this.id, this) }
  /** Tells everyone if that is news. */
  tellLife() {
    const now = this.life, old = this.#told
    if (now?.state === old?.state && Math.abs((now?.until ?? 0) - (old?.until ?? 0)) < TELL_MS) return
    this.#told = now
    this.say({ t: "life", life: now })
  }

  /** To everyone who may draw. Those who only look get nothing but `shown`. */
  say(m: ToClient, shown?: ToViewer) {
    const data = Buffer.from(JSON.stringify(m))
    // A message costs more than its text, however short it is.
    this.sent += (data.length + 100) * this.humans.size
    this.emit("message", m, data)
    if (shown) this.show(shown)
  }
  show(m: ToViewer) {
    const n = this.listenerCount("view")
    if (!n) return
    const data = Buffer.from(JSON.stringify(m))
    this.sent += (data.length + 100) * n
    this.emit("view", m, data)
  }

  // ---- who is who ----

  /** Whether one of these secrets was given to whoever started this mini. Once somebody owns it, only their account counts. */
  startedWith(secrets: string[]): boolean {
    return !this.marked && secrets.some((s) => proves(s, this.links.starter) || this.#house.accounts.startedWith(this.id, s))
  }

  /** The name under which somebody is shown here: a number tells people of the same name apart. Whoever was first has none. */
  #apart(p: Person, others: Iterable<Person>): string {
    if (p.name === AUTHOR) return AUTHOR // in every browser of theirs
    const taken = new Set<string>()
    for (const o of others) if (o.id !== p.id) taken.add(looksLike(o.name))
    const free = (name: string) => !taken.has(looksLike(name))
    for (let n = 1; ; n++) { const name = n > 1 ? `${p.name} (${n})` : p.name; if (free(name)) return name }
  }
  /** Somebody comes in or changes their name. */
  named(p: Person): Person {
    const all = [...this.people, ...this.entries.map((e) => e.by)]
    const before = all.find((o) => o.id === p.id && plain(o.name) === p.name)
    return before ? { ...p, name: before.name } : { ...p, name: this.#apart(p, all) }
  }

  /** Null if it changes nothing. */
  edit(by: Person, input: unknown, label: unknown, extra: { stroke?: unknown; mid?: unknown } = {}): Entry | null {
    this.#mayChange()
    const mid = mark(extra.mid, "The edit's mark"), stroke = mark(extra.stroke, "The stroke's mark"), ops = cleanOps(input)
    if (mid && this.#seen.get(by.id)?.has(mid)) return null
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
    entry.undone = undone
    if (by.id === entry.by.id) delete entry.turnedBy
    else entry.turnedBy = by.name
    this.#history.turn(entry, inverse)
    this.#commit(doc, ops, entry, by, mid)
    return entry
  }
  has(id: unknown) { return !!this.#history.find(id as number) }

  /**
   * Back to an earlier version, exactly as it was. Like any other change, it can be undone.
   * `still` is asked again after the version was read: whether this person may still draw here.
   */
  async restore(by: Person, id: unknown, still: () => boolean): Promise<Entry | null> {
    this.#mayChange()
    this.#mayRestore() // before anything is read
    const shot = this.snapshots.list.find((s) => s.id === id), doc = shot && (await this.snapshots.read([shot.id])).get(shot.id)
    if (!shot || !doc) throw new BadEdit(shot ? "This version is damaged and cannot be restored." : "This version is not kept any more. Open the list again.")
    if (!still()) return null
    this.#mayChange()
    if (sameDoc(this.doc, doc)) throw new BadEdit("The drawing already looks like this version.")
    this.#mayRestore()
    const now = Date.now(), { ops, back } = change(this.doc, doc)
    const entry = this.#history.add({ by, label: `Restored the version from ${UTC.format(shot.at)} (UTC)`, at: now, undone: false, restored: shot.at }, back)
    if (!entry) throw new BadEdit("That is too much for one change.") // cannot happen: a whole drawing is far smaller
    this.#restores.push(now)
    this.snapshots.beforeChange(this.doc)
    this.snapshots.beforeRestore(this.doc)
    this.#commit(doc, ops, entry, by)
    return entry
  }

  #mayRestore() {
    const now = Date.now()
    this.#restores = this.#restores.filter((t) => now - t < RESTORES_MS && t <= now)
    if (this.#restores.length < LIMITS.restores) return
    const minutes = Math.ceil((this.#restores[0]! + RESTORES_MS - now) / 60_000)
    throw new BadEdit(`This mini was restored ${LIMITS.restores} times in the last 10 minutes. Try again in ${minutes === 1 ? "a minute" : `${minutes} minutes`}.`)
  }

  #remember(id: string, mid: string) {
    const mine = this.#seen.get(id) ?? new Set<string>()
    if (!mine.has(mid)) this.#marks++
    this.#seen.delete(id)
    this.#seen.set(id, mine.add(mid))
    if (this.#seen.size > SEEN_PEOPLE) {
      const [oldest, marks] = this.#seen.entries().next().value!
      this.#seen.delete(oldest)
      this.#marks -= marks.size
    }
    // Whoever has the most loses the oldest, so nobody can make the others' be forgotten.
    const most = mine.size > SEEN ? mine : this.#marks > SEEN_ALL ? [...this.#seen.values()].reduce((a, b) => (b.size > a.size ? b : a)) : null
    if (most) { most.delete(most.values().next().value!); this.#marks-- }
  }

  #commit(doc: Doc, ops: Op[], entry: Entry, by: Person, mid?: string) {
    if (mid) this.#remember(by.id, mid)
    if (doc !== this.doc) this.snapshots.beforeChange(this.doc)
    // While it is being stored, or waits after a failure, that will do: the drawing itself waits for it.
    if (!this.snapshots.stored && !this.#storing && !this.#keepTimer) void this.#keep()
    this.#dirty = true
    this.#history.trim(this.#house.allowance())
    this.doc = doc
    this.rev++
    this.changed = Date.now()
    if (this.changed - this.#touched >= TOUCH_MS) {
      this.#touched = this.changed
      this.#house.accounts.changed(this.id, this.changed)
    }
    this.say({ t: "edit", rev: this.rev, ops, entry, by, mid }, { t: "change", rev: this.rev, ops })
    this.tellLife()
    this.#saveLater()
  }

  /** Lets everyone know that an agent is here, if there is a place for it. Returns it with the name it has here. */
  letIn(who: string, p: Person): Person {
    if (this.gone) throw gone(this.gone)
    if (!this.#agents.has(p.id)) {
      if (this.#agents.size >= LIMITS.roomAgents) throw new BadEdit(`There are already ${LIMITS.roomAgents} agents in this mini. Try again when one has left, which takes ${AGENT_AWAY_MS / 1000} seconds after its last call.`)
      if (!mayUseName(who, p.id)) throw tooManyNames(who)
    }
    const known = this.#agents.get(p.id), me = this.named(p)
    clearTimeout(known?.timer)
    const timer = setTimeout(() => { this.#agents.delete(p.id); this.announce() }, AGENT_AWAY_MS)
    timer.unref()
    this.#agents.set(p.id, { person: me, timer })
    if (known?.person.name !== me.name) this.announce()
    return me
  }
  announce() { this.say({ t: "people", people: this.people }); this.count() }
  /** How many draw and how many look, for both. Not for every single one who comes or goes. */
  get counts() { return { drawing: this.people.length, watching: this.watchers.size } }
  /** For somebody who just came in. If the others were told something else, all are told again even if that is still right for them. */
  countsNow() {
    const now = this.counts
    if (JSON.stringify(now) !== this.#counted.text) this.#counted.text = ""
    if (JSON.stringify([...this.watchers.values()]) !== this.#counted.names) this.#counted.names = ""
    return now
  }
  count() {
    if (this.#countTimer) return
    this.#countTimer = setTimeout(() => {
      this.#countTimer = undefined
      const counts = this.counts, text = JSON.stringify(counts), names = JSON.stringify([...this.watchers.values()]), last = this.#counted
      if (text === last.text && names === last.names) return
      this.#counted = { at: Date.now(), text, names }
      if (text !== last.text) this.say({ t: "here", ...counts }, { t: "here", ...counts })
      if (names !== last.names) this.emit("watchers")
    }, Math.max(50, Math.min(COUNT_MS, this.#counted.at + COUNT_MS - Date.now())))
    this.#countTimer.unref()
  }

  /** Only when something changed, so a server that is shutting down never writes over newer work. */
  async saveIfChanged() {
    if (!this.snapshots.stored) void this.#keep()
    await (this.#dirty ? this.save() : this.#saving)
    await this.#keeping
  }
  /** Stores the earlier versions. Should that fail, the drawing itself is still saved. */
  #keep() {
    clearTimeout(this.#keepTimer)
    this.#keepTimer = undefined
    this.#storing = true
    return (this.#keeping = this.#keeping.then(async () => {
      try { if (!this.gone) await this.snapshots.store() } catch (e) {
        complain("snapshots", `Could not store the earlier versions of ${this.id}, will try again:`, e)
        this.#keepTimer ??= setTimeout(() => void this.#keep(), 30_000).unref()
      }
      this.#storing = false
      if (!this.gone && !this.snapshots.stored && !this.#keepTimer) void this.#keep() // one that came in the last moment
    }))
  }
  /** Soon, or after a failure later and later. */
  #saveLater() { this.#saveTimer ??= setTimeout(() => void this.save(), this.#failures ? Math.min(60_000, 1000 * 2 ** this.#failures) : SAVE_MS) }
  save(): Promise<void> {
    clearTimeout(this.#saveTimer)
    this.#saveTimer = undefined
    return (this.#saving = this.#saving.then(async () => {
      await this.#keeping // the version from before a change is there before the change is
      if (this.gone) return // or a removed file would come back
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
        return `{"doc":${JSON.stringify(this.doc)},"rev":${this.rev},${this.#restores.length ? `"restores":${JSON.stringify(this.#restores)},` : ""}"entries":${this.#history.json()}}`
      })
    } catch (e) {
      this.#dirty = true
      throw e
    } finally { this.#writing = false }
  }
  get historyBytes() { return this.#history.bytes }
  /** Forgets the oldest history. The drawing stays. */
  shrink(allowed: number) { this.#history.trim(allowed) }
  /** From here on nothing changes or saves it. Resolves when a save that was already running is through. */
  async end(reason: Reason) {
    this.gone = reason
    this.say({ t: "removed", reason: goneText(reason) }, { t: "removed", reason: goneText(reason) })
    await this.#saving
    await this.#keeping
  }
  /** From now on only these links count. Everybody who came through another one has to leave. */
  relink(links: Links) {
    const before = this.links
    this.links = links
    for (const role of ["edit", "view"] as const) if (before[role] !== links[role]) this.emit("replaced", role)
    if (before.view !== links.view) this.say({ t: "links", view: links.view })
  }
  /** An agent was here a moment ago. */
  get agents() { return this.#agents.size > 0 }
  /** The room leaves the memory. */
  close() {
    clearTimeout(this.#saveTimer) // everything is saved; later it would write over newer work
    clearTimeout(this.#keepTimer)
    clearTimeout(this.#countTimer)
    for (const a of this.#agents.values()) clearTimeout(a.timer)
    this.#house.grown(-this.#history.bytes)
  }
}
export const tooManyNames = (who: string) => new BadEdit(`Too many new agent names from your address (${who}). Use a name you had before, or wait a minute.`)
const restarting = () => new Refusal(503, "The server is restarting. Try again in a minute.")
const cleanLabel = (v: unknown) =>
  (typeof v === "string" ? v.slice(0, 1000).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 80) : "") || "Edited"

const UTC = new Intl.DateTimeFormat("en", { dateStyle: "long", timeStyle: "short", hourCycle: "h23", timeZone: "UTC" })

/** From one drawing to another and back, both exactly */
export function change(from: Doc, to: Doc): { ops: Op[]; back: Op[] } {
  try {
    const ops = setTo(from, to), there = applyAll(from, ops), back = tidy(there.inverse)
    // A colour that goes and comes back to get to its place would, undone, take along what was drawn with it since.
    const moves = ops.some((o) => o.t === "unswatch" && to.palette.some((s) => s.key === o.key))
    if (!moves && sameDoc(there.doc, to) && sameDoc(applyAll(to, back).doc, from)) return { ops, back }
  } catch (e) { if (!(e instanceof BadEdit)) throw e }
  // Also for heights that no edit could give: from a file, or rounded to layers. Undoing this, too, leaves later work alone.
  const ops: Op[] = from.w === to.w && from.h === to.h ? [] : [{ t: "size", w: to.w, h: to.h, ox: 0, oy: 0 }], keys = [...new Set([...Object.keys(from.print), ...Object.keys(to.print)])] as (keyof Print)[]
  ops.push({
    t: "look", ...(from.name !== to.name && { name: to.name }), print: Object.fromEntries(keys.filter((k) => from.print[k] !== to.print[k]).map((k) => [k, to.print[k] ?? null])),
    swatches: to.palette.filter((s) => { const now = swatchOf(from, s.key); return !now || now.name !== s.name || now.hex !== s.hex || now.height !== s.height }),
    order: to.palette.map((s) => s.key), drop: from.palette.map((s) => s.key).filter((k) => !swatchOf(to, k)),
  })
  const cells = changedPixels(applyAll(from, ops).doc, to).map(([x, y]): Px => [x, y, at(to, x, y)])
  if (cells.length) ops.push({ t: "px", cells })
  return { ops, back: tidy(applyAll(from, ops).inverse) }
}

/** A drawing that everything else can work with, whatever is in the file. */
function isDoc(d: any): d is Doc {
  const side = (n: unknown) => Number.isInteger(n) && (n as number) >= MIN_SIDE && (n as number) <= MAX_SIDE
  return !!d && typeof d.name === "string" && side(d.w) && side(d.h) && typeof d.cells === "string" && d.cells.length === d.w * d.h && Array.isArray(d.palette) && !!d.print && typeof d.print === "object"
}
/** Only the drawing, from the start of a file that is too large or damaged further on. */
export function salvage(text: string): Pick<Stored, "doc" | "rev" | "entries"> | null {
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

/**
 * What is stored for a mini. The drawing goes first: without it the mark says nothing, but never the other way round.
 * The links are named in `.links`, so that goes after them.
 */
const files = (id: string, links: Links) => [
  id + ".json", id + ".json.tmp", ...[".snaps", ".snaps.tmp", ".snaps.damaged"].map((x) => id + x),
  ...new Set([id, links.edit, ...(links.view ? [links.view] : [])].flatMap((l) => [l + ".link", l + ".link.tmp"])),
  id + ".links", id + ".links.tmp", id + ".owned.tmp", id + ".owned",
]

type Open = {
  loading: Promise<Room | null>
  room?: Room
  /** Requests that are just now getting this room */
  holds: number
}

export class Rooms {
  #storage: Storage
  #house: House
  #links: LinkBook
  /** Least recently used first */
  #open = new Map<string, Open>()
  /** Files that could not be read, as they were then */
  #damaged = new Map<string, number>()
  #history = 0
  #reading = new Gate(4)
  #accounts: Accounts
  /** Loading, keeping and removing the same mini happen one after the other. */
  #turns = new Map<string, Promise<unknown>>()
  /** Agents that were in minis which had to leave the memory: until when they count as here */
  #agents = new Map<string, number>()

  constructor(storage: Storage, accounts = new Accounts(storage.dir, { missing: [] }, isId)) {
    this.#storage = storage
    this.#links = new LinkBook(storage)
    this.#accounts = accounts
    this.#house = {
      storage, accounts, closing: false,
      allowance: () => {
        this.#shortenHistories()
        return storage.full || this.#history >= LIMITS.history ? LIMITS.historyBytesWhenFull : LIMITS.historyBytes
      },
      grown: (by) => { this.#history += by },
    }
    setInterval(() => void this.#unload(), UNLOAD_MS).unref()
  }
  get loaded() { return this.#open.size }

  // ---- links ----

  /**
   * The one place that says what a link opens and what may be done through it. Everything that comes from outside
   * goes through here or through enter(); all other functions here take the name a mini is stored under.
   * Null if it opens nothing. Throws if the mini was removed. The mini's file may still be missing.
   */
  async access(link: string): Promise<Access | null> {
    const found = isId(link) || isView(link) ? await this.#links.find(link) : null
    const reason = found || isView(link) ? this.#accounts.gone(found?.id ?? link) : null
    if (reason) throw gone(reason)
    return found
  }
  /** The same with the mini itself. Like with get(), use the room at once. */
  async enter(link: string, who?: string): Promise<{ room: Room; role: Role } | null> {
    const found = await this.access(link), room = found && (await this.get(found.id, who))
    // It may have been replaced meanwhile.
    return room && room.links[found.role] === link ? { room, role: found.role } : null
  }
  /** The links of a mini, for its owner */
  linksOf(id: string): Promise<Links> {
    return this.#alone(id, async () => {
      const links = await this.#links.of(id)
      await this.#links.heal(id, links).catch((e) => complain("links", "Could not store the links of a mini, will try again:", e))
      return links
    })
  }
  /**
   * Gives a mini another link. The old one stops working at once, for everybody. Whoever calls this has made sure that
   * it is the owner. `used`: the edit link they came with, which may have been replaced just before.
   */
  replaceLink(id: string, role: Role, used: string, mayStill: () => boolean): Promise<Links> {
    return this.#alone(id, async () => {
      this.mustBeThere(id)
      const now = await this.#links.of(id)
      if (now.edit !== used) throw replaced()
      if (!mayStill()) throw new Refusal(403, "Only the owner of this mini can replace its links.")
      let links: Links
      try { links = await this.#links.set(id, { ...now, [role]: role === "edit" ? newEditLink() : newViewLink() }) } catch (e) {
        complain("replace", "Could not replace a link:", e)
        throw new Refusal(503, "The new link could not be stored, so the old one still works. Try again in a few minutes.")
      }
      this.#open.get(id)?.room?.relink(links)
      return links
    })
  }

  /** Throws if there is no space for another mini. */
  async mayCreate() {
    await this.#storage.ready
    if (this.#house.closing) throw restarting()
    if (this.#storage.full) throw new Refusal(507, "There is no space for new minis at the moment. Existing minis still work. Try again another day.")
  }
  /** One that nobody owns yet */
  async create(doc: Doc): Promise<Room> { return (await this.createFor(doc)).room }
  /**
   * `keep`: the secret with which it can be kept later. It also shows who started it; `starter` does only that, where nobody can keep
   * anything. `why`: it should have gone to `owner`, but did not.
   */
  async createFor(doc: Doc, owner?: Account): Promise<{ room: Room; keep?: string; starter?: string; why?: string }> {
    await this.mayCreate()
    this.#makeSpace()
    let id: string
    do id = newEditLink()
    while (this.#open.has(id) || this.#accounts.gone(id) || (await this.#storage.info(id + ".json")) || (await this.#storage.info(id + ".link")))
    // Known before it is there, so none is left behind that would stay forever.
    const { owned, keep, why } = this.#accounts.record(id, owner), starter = owned ? undefined : keep ?? random()
    try {
      if (owned) await this.#mark(id)
      const room = new Room(id, { doc, rev: 1, entries: [], changed: Date.now(), marked: owned, links: { edit: id }, snapshots: await Snapshots.open(this.#storage, id) }, this.#house)
      await room.write()
      room.links = await this.#links.complete(id, starter && hash(starter))
      if (this.#accounts.gone(id)) throw new Error("The account it was for was deleted at the same moment.")
      this.#keep(id, { loading: Promise.resolve(room), room, holds: 0 })
      return { room, keep, starter: keep ? undefined : starter, why }
    } catch (e) {
      complain("create", "Could not save a new mini:", e)
      await this.#storage.remove(...files(id, await this.#links.of(id).catch(() => ({ edit: id })))).catch(() => {})
      this.#accounts.forget(id)
      throw new Refusal(503, "The server could not save a new mini. Try again in a few minutes.")
    }
  }
  #mark(id: string) { return this.#storage.write(id + ".owned", () => "") }
  async #marked(id: string) { return !!(await this.#storage.info(id + ".owned")) }

  #alone<T>(id: string, job: () => Promise<T>): Promise<T> {
    const mine = (this.#turns.get(id) ?? Promise.resolve()).then(job, job), end = mine.catch(() => {})
    this.#turns.set(id, end)
    void end.then(() => { if (this.#turns.get(id) === end) this.#turns.delete(id) })
    return mine
  }

  // ---- how long a mini stays ----

  /** What there is to know about a mini without opening it. This does not make it stay longer. */
  async look(id: string): Promise<Seen | { gone: Reason } | null> {
    if (!isId(id)) return null
    const room = this.#open.get(id)?.room
    if (room) return room.gone ? { gone: room.gone } : { changed: room.changed, marked: room.marked }
    const reason = this.#accounts.gone(id), info = reason ? null : await this.#storage.info(id + ".json")
    return reason ? { gone: reason } : info && { changed: info.mtimeMs, marked: await this.#marked(id) }
  }
  /** The drawing without opening the mini. Null if it is missing or damaged. */
  async peek(id: string): Promise<Doc | null> {
    const room = this.#open.get(id)?.room
    if (room) return room.doc
    return this.#reading.run(async () => salvage(await this.#storage.start(id + ".json", 256 * 1024))?.doc ?? null).catch(() => null)
  }

  /** Puts a mini nobody owns into an account. Throws why not. */
  claim(id: string, who: Account, secret: unknown): Promise<void> {
    return this.#alone(id, async () => {
      const marked = await this.#marked(id)
      if (this.#accounts.mayClaim(id, who, secret, marked) === "already") return
      // The mark comes first: a crash in between leaves a mini that stays, not one that is owned and removed.
      if (!marked) await this.#mark(id)
      try { this.#accounts.claim(id, who, secret, marked) } catch (e) {
        // Only if it was clearly refused, or the database was just busy. After a failure nobody knows, so it keeps the mark.
        if (!marked && e instanceof Refusal && (e.status !== 503 || this.#accounts.status === "on")) await this.#storage.remove(id + ".owned")
        throw e
      }
      const room = this.#open.get(id)?.room
      if (room) { room.marked = true; room.tellLife() }
    })
  }

  /** The timer: removes the mini if its time is really over and nobody is there. */
  expire(id: string): Promise<void> {
    return this.#alone(id, async () => {
      const info = await this.#storage.info(id + ".json"), marked = await this.#marked(id)
      // From here to the decision nothing else can happen.
      const open = this.#open.get(id), room = open?.room, now = Date.now()
      const seen = { changed: Math.max(info?.mtimeMs ?? 0, room?.changed ?? 0), marked: marked || !!room?.marked }
      const why = this.#accounts.isDue(id, seen)
      if (!why || this.#house.closing) return
      // While somebody looks at a mini or is just coming in, only its owner's time can run out.
      if (why === "expired" && (open?.holds || (open && !room) || room?.inUse || (this.#agents.get(id) ?? 0) > now)) return
      if (this.#accounts.decide(id, seen)) await this.#remove(id)
    })
  }
  /** Carries out what was decided, also what a crash or a full disk interrupted. */
  finishRemoval(id: string): Promise<void> { return this.#alone(id, () => this.#remove(id)) }

  /** The only way a mini and everything stored for it goes away. It was decided in the database before. */
  async #remove(id: string) {
    // Everyone who has it open goes first, and nothing may be waited for until then.
    const open = this.#open.get(id), room = open?.room, known = this.#accounts.removing(id, { changed: room?.changed ?? 0, marked: !!room?.marked })
    // Decided before a crash or an outage, and now somebody is there after all: later.
    if (!known || (known === "expired" && room?.inUse)) return
    const ending = room?.end(known)
    if (room) this.#drop(id, open!)
    await ending
    // Its last save may have come only now, which is no change. Without a room the file knows about the latest one.
    const changed = room?.changed ?? (await this.#storage.info(id + ".json"))?.mtimeMs ?? 0
    const reason = this.#accounts.removing(id, { changed, marked: await this.#marked(id) })
    if (!reason) return
    try {
      const links = room?.links ?? (await this.#links.of(id).catch((): Links => ({ edit: id })))
      await this.#storage.remove(...files(id, links))
      this.#accounts.finished(id, reason, [links.edit, links.view])
    } catch (e) { complain("remove", `Could not remove ${id}, will try again:`, e) }
  }

  /** Long after its removal. An older server or a restore may have brought its file back, and from now on the link would open it again. */
  forget(id: string): Promise<void> {
    return this.#alone(id, async () => {
      const reason = this.#accounts.gone(id), spare = reason === "expired" && (await this.#marked(id))
      if (!reason) return // the database is away again
      try { if (!spare) await this.#storage.remove(...files(id, await this.#links.of(id).catch((): Links => ({ edit: id })))) } catch (e) { return complain("remove", `Could not remove ${id}, will try again:`, e) }
      this.#accounts.forgetRemoved(id)
    })
  }

  /** What changes with time alone: open minis become read-only, or a plan was changed. */
  tellLives() {
    for (const o of this.#open.values()) o.room?.tellLife()
    for (const [id, until] of this.#agents) if (until <= Date.now()) this.#agents.delete(id)
  }

  /** Whether there is such a mini, without loading it. */
  async exists(id: string): Promise<true | null> {
    this.mustBeThere(id)
    return isId(id) && (this.#open.get(id)?.room || (await this.#storage.info(id + ".json"))) ? true : null
  }
  /** Throws if it was there and has been removed. */
  mustBeThere(id: string) {
    const reason = isId(id) ? this.#accounts.gone(id) : null
    if (reason) throw gone(reason)
  }

  /**
   * Use the room at once, before waiting for anything else: only then does it know that it is needed.
   * `who` pays for the computing if it has to be loaded.
   * Throws if the mini was removed.
   */
  async get(id: string, who?: string): Promise<Room | null> {
    if (!isId(id)) return null
    let open = this.#open.get(id)
    if (open) this.#open.delete(id) // to the end of the line
    else {
      this.mustBeThere(id)
      const mine: Open = (open = { loading: Promise.resolve(null), holds: 0 })
      mine.loading = this.#alone(id, async () => {
        this.mustBeThere(id) // it may have been removed while waiting
        const room = await this.#reading.run(() => this.#load(id, who))
        if (room) mine.room = room
        return room
      })
    }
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
    let stored: ReturnType<typeof salvage> = null
    const whole = info.size <= LIMITS.parseBytes, text = await (whole ? this.#storage.read(name) : this.#storage.start(name, 256 * 1024)), start = performance.now()
    if (whole) {
      try {
        const s = JSON.parse(text)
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
    // Waiting for the disk is not computing.
    const parsed = performance.now() - start, more = { marked: await this.#marked(id), links: await this.#links.complete(id), snapshots: await Snapshots.open(this.#storage, id) }, then = performance.now()
    const room = new Room(id, { ...stored, changed: info.mtimeMs, ...more }, this.#house)
    if (who) computing.spend(who, parsed + performance.now() - then)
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
    if (open.room!.agents) this.#agents.set(id, Date.now() + AGENT_AWAY_MS)
    open.room!.close()
  }

  async #unload() {
    for (const [id, open] of this.#open) {
      // Its link for looking only could not be stored when it was opened.
      if (open.room && !open.room.links.view) await this.#alone(id, async () => { if (!open.room!.gone) open.room!.relink(await this.#links.complete(id, open.room!.links.starter)) }).catch((e) => complain("links", "Could not store the links of a mini, will try again:", e))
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
