// The browser's copy of a drawing. Your own edits show at once; the server decides the order.
import { applyAll, BadEdit, because, changedPixels, type Doc, type Op, type Pt } from "../shared/doc.ts"
import { CLOSED, lockedText, type Counts, type Entry, type Life, type Person, type ToClient, type ToServer, type ToViewer, type Version } from "../shared/protocol.ts"
import { heard, type Reason, type Said } from "../shared/say.ts"
import { mark, me } from "./dom.ts"
import { proofs, started } from "./site.ts"

type Pending = { mid: string; ops: Op[]; what: Reason; stroke?: string; agent?: string; done: () => void; fail: (e: Error) => void }
type Events = {
  doc: void
  people: void
  entries: void
  /** Connection or saving works again, or no longer */
  status: void
  cursor: void
  /** Someone else changed these pixels */
  touched: { by: Person; pixels: Pt[] }
  refused: Reason
  /** How long the mini stays has changed */
  life: void
  /** It is gone for good, or this link is */
  removed: void
  /** How many draw and how many look has changed */
  counts: void
  /** The author is told who looks */
  watchers: void
  /** The server lets this page in only with a name. Then call introduce(). */
  nameless: void
  /** The link for looking only has changed */
  links: void
  versions: Version[]
  version: { id: number; doc?: Doc }
}

export class Live {
  doc!: Doc
  rev = 0
  entries: Entry[] = []
  people: Person[] = []
  you!: Person
  /** The id of the agent in this page */
  agentId = ""
  counts: Counts = { drawing: 0, watching: 0 }
  /** The names of those who only look. Only the author is told. */
  watchers: string[] | null = null
  /** Turned away until there is a name */
  nameless = false
  /** Behind the view-only link */
  #author = false
  get isAuthor() { return !!this.watchers || this.#author }
  /** The link for looking only. Empty if there is none at the moment. */
  viewLink = ""
  cursors = new Map<string, [number, number]>()
  online = false
  /** Why the server turned this page away */
  refusal: Reason = ""
  /** The server cannot store the drawing at the moment. */
  unsaved = false
  life: Life | null = null
  /** Why this link opens nothing any more. This page then stops trying. */
  removed: Reason = ""
  /** Only this link opens nothing any more. The mini may still be there under another one. */
  replaced = false
  /** This page is replacing its own link and goes to the new one by itself. */
  moving = false
  #left: Reason = ""
  /** Why the connection is about to be closed. It is sent first, because closing it leaves little room for words. */
  #closing?: Said
  /** The answer never came. If the link was replaced all the same, this page is one of those that have to leave. */
  notMoved() { this.moving = false; if (this.#left) { this.replaced = true; this.#end(this.#left) } }
  /** This page may only look. The server would refuse everything else. */
  readonly looks: boolean
  #failures = 0
  /** The server did not answer at all the last time, so ask why again as soon as it might. */
  #away = false
  #server!: Doc
  #pending: Pending[] = []
  #toggles = new Map<string, { entry: Entry; done: () => void; fail: (e: Error) => void }>()
  #ws?: WebSocket
  #retry = 500
  #timer = 0
  #sent: Promise<void> = Promise.resolve()
  #id: string
  #on: { [K in keyof Events]?: Set<(v: Events[K]) => void> } = {}
  #ready?: () => void

  constructor(id: string, looks = false) { this.#id = id; this.looks = looks }

  on<K extends keyof Events>(name: K, fn: (v: Events[K]) => void): () => void {
    const set = ((this.#on[name] as Set<(v: Events[K]) => void>) ??= new Set() as any)
    set.add(fn)
    return () => set.delete(fn)
  }
  #emit<K extends keyof Events>(name: K, ...v: Events[K] extends void ? [] : [Events[K]]) {
    for (const fn of (this.#on[name] as Set<(v?: unknown) => void>) ?? []) fn(v[0])
  }

  connect(): Promise<void> {
    // A connection without a network stays silent for minutes before the browser gives it up.
    addEventListener("offline", () => { if (this.#ws && !this.removed) this.#lost(this.#ws) })
    addEventListener("online", () => { if (!this.online && !this.removed && !this.nameless) { this.#retry = 500; this.#failures = 1; this.#open() } }) // ask at once why, should it not work
    me.onRenamed((name) => {
      if (!name && !this.isAuthor) return
      me.name = name
      this.rename()
      this.#emit("people")
    })
    return new Promise((ready) => { this.#ready = ready; this.#open() })
  }
  #open() {
    clearTimeout(this.#timer)
    this.#leave()
    this.#closing = undefined
    const ws = (this.#ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/live/${this.#id}`))
    ws.onopen = () => this.rename()
    ws.onmessage = (e) => this.#hear(JSON.parse(e.data) as ToClient | ToViewer)
    ws.onclose = (e) => this.#lost(ws, e.code, this.#closing ?? e.reason)
  }
  /** There is a name now. */
  introduce() { this.nameless = false; this.#retry = 500; this.#open() }
  /** Nothing the old connection still says counts any more. */
  #leave() {
    const ws = this.#ws
    if (!ws) return
    ws.onopen = ws.onmessage = ws.onclose = null
    ws.close()
    this.#ws = undefined
  }
  #lost(ws: WebSocket, code = 0, reason: Reason = "") {
    if (ws !== this.#ws) return
    this.#leave()
    this.online = false
    if (code === CLOSED.replaced && this.moving) { this.#left = reason; return }
    if (code === CLOSED.replaced) this.replaced = true
    if (code === CLOSED.removed || code === CLOSED.replaced) return this.#end(reason)
    if (code === CLOSED.nameless) {
      this.nameless = true
      this.watchers = null
      this.#author = false
      this.refusal = ["live.nameFirst"]
      this.#emit("status"); this.#emit("watchers")
      for (const mid of [...this.#toggles.keys()]) this.#untoggle(mid, ["live.dropped"])
      return this.#emit("nameless")
    }
    // Browsers do not say why there was no connection. It may be that nobody knows this mini.
    if (++this.#failures % 8 === 2 || this.#away) void this.#ask()
    if (code >= 4000) this.#retry = Math.max(this.#retry, 3000)
    this.refusal = code >= 4000 ? reason : ""
    this.#emit("status")
    for (const mid of this.#toggles.keys()) this.#untoggle(mid, ["live.dropped"])
    clearTimeout(this.#timer)
    this.#timer = window.setTimeout(() => { if (!this.removed) this.#open() }, (this.#retry = Math.min(this.#retry * 1.7, 8000)))
  }
  async #ask() {
    const r = await fetch(`/api/minis/${this.#id}`).catch(() => null), answer = r && !r.ok ? await r.json().catch(() => null) : null
    this.#away = !r || r.status >= 502
    if (!answer?.gone || this.online || this.removed) return
    // 410: the mini was removed. Otherwise nobody can tell from here what became of it.
    if (r!.status !== 410) { this.replaced = true; this.#end(["no.linkGone"]) } else this.#end(heard(answer.say) ?? answer.error)
  }
  #end(reason: Reason) {
    if (this.removed) return
    this.removed = reason || ["gone.removed"]
    this.online = false
    for (const p of this.#pending.splice(0)) p.fail(because(this.removed))
    for (const mid of [...this.#toggles.keys()]) this.#untoggle(mid, this.removed)
    this.#emit("removed")
    this.#ready?.()
  }
  /** An undo that did not happen: the list shows it as before. */
  #untoggle(mid: string, reason: Reason) {
    const t = this.#toggles.get(mid)
    if (!t) return
    this.#toggles.delete(mid)
    this.entries = this.entries.map((e) => (e.id === t.entry.id ? t.entry : e))
    this.#emit("entries")
    t.fail(because(reason))
  }
  #send(m: ToServer) { if (this.#ws?.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify(m)) }

  /** Connected, with the drawing as it is now */
  #arrived() {
    this.online = true
    this.refusal = ""
    this.#failures = 0
    this.#retry = 500
  }
  #hear(m: ToClient | ToViewer) {
    if (m.t === "show") {
      this.#server = m.doc
      this.rev = m.rev
      this.counts = m
      this.#author = !!m.author
      this.#arrived()
      this.#rebuild()
      this.#emit("entries"); this.#emit("counts"); this.#emit("status")
      this.#ready?.()
    } else if (m.t === "change") {
      this.#server = applyAll(this.#server, m.ops).doc
      this.rev = m.rev
      this.#rebuild()
      this.#emit("entries")
    } else if (m.t === "welcome") {
      this.#server = m.doc
      this.rev = m.rev
      this.entries = m.entries
      this.people = m.people
      this.you = m.you
      this.agentId = m.agent
      this.viewLink = m.view ?? ""
      this.counts = m.counts
      this.watchers = m.watchers ?? null
      this.#remember()
      this.cursors.clear()
      this.#arrived()
      this.unsaved = !!m.unsaved
      this.life = m.life ?? null
      // Anything drawn while offline goes out now. The server ignores what it already has.
      for (const p of this.#pending) this.#push(p)
      this.#rebuild()
      this.#emit("people"); this.#emit("entries"); this.#emit("status"); this.#emit("life"); this.#emit("counts"); this.#emit("links"); this.#emit("watchers")
      this.#ready?.()
    } else if (m.t === "edit") {
      const before = this.doc
      this.#server = applyAll(this.#server, m.ops).doc
      this.rev = m.rev
      const mine = this.#pending.findIndex((p) => p.mid === m.mid)
      const done = mine >= 0 ? this.#pending.splice(mine, 1)[0]!.done : undefined
      if (m.entry.id) {
        const i = this.entries.findIndex((e) => e.id === m.entry.id)
        if (i >= 0) this.entries[i] = m.entry
        else this.entries.push(m.entry)
      }
      this.#rebuild()
      if (m.by.id !== this.you.id) {
        const pixels = changedPixels(before, this.doc)
        if (pixels.length) this.#emit("touched", { by: m.by, pixels })
      }
      this.#emit("entries")
      done?.()
      if (m.mid) { this.#toggles.get(m.mid)?.done(); this.#toggles.delete(m.mid) }
    } else if (m.t === "here") {
      this.counts = m
      this.#emit("counts")
    } else if (m.t === "watchers") {
      this.watchers = m.names ?? null
      this.#remember()
      this.#emit("watchers")
    } else if (m.t === "links") {
      this.viewLink = m.view ?? ""
      this.#remember()
      this.#emit("links")
    } else if (m.t === "versions") {
      this.#emit("versions", m.list)
    } else if (m.t === "version") {
      this.#emit("version", m)
    } else if (m.t === "refused") {
      const { mid, gone } = m as ToClient & { t: "refused" }, why = heard(m.say) ?? m.reason, i = this.#pending.findIndex((p) => p.mid === mid)
      if (i >= 0) { this.#pending.splice(i, 1)[0]!.fail(because(why)); this.#rebuild() }
      const undoing = !!mid && this.#toggles.has(mid)
      if (mid) this.#untoggle(mid, why)
      if (gone != null) { this.entries = this.entries.filter((e) => e.id > gone); this.#emit("entries") }
      if (!undoing) this.#emit("refused", why) // whoever asked for the undo says so already
    } else if (m.t === "saving") {
      this.unsaved = !m.ok
      this.#emit("status")
    } else if (m.t === "life") {
      this.life = m.life
      this.#emit("life")
    } else if (m.t === "removed") {
      this.#end(heard(m.say) ?? m.reason)
    } else if (m.t === "closing") {
      this.#closing = heard(m.say)
    } else if (m.t === "people") {
      this.people = m.people
      this.you = m.people.find((p) => p.id === this.you.id) ?? this.you // maybe under a new name
      this.#emit("people")
    } else if (m.t === "cursor") {
      if (m.id === this.you?.id) return
      if (m.at) this.cursors.set(m.id, m.at)
      else this.cursors.delete(m.id)
      this.#emit("cursor")
    }
  }

  #rebuild() {
    let d = this.#server
    for (const p of this.#pending) { try { d = applyAll(d, p.ops).doc } catch { /* the server will refuse it */ } }
    this.doc = d
    this.#emit("doc")
  }
  #push({ mid, ops, what, stroke, agent }: Pending) { this.#send({ t: "edit", mid, ops, ...(typeof what === "string" ? { label: what } : { say: what }), stroke, agent }) }

  /** `what` it is called in the history: a code, which everybody reads in their own language, or for agents an English text.
   * Shows at once; the promise settles when everyone has it. Throws if the edit is invalid. */
  edit(ops: Op[], what: Reason, how: { stroke?: string; agent?: string } = {}): Promise<void> {
    // The server would refuse it anyway; so nothing jumps back.
    const why: Reason = this.removed || (this.looks && ["no.looksOnly"]) || (this.life?.state === "locked" && lockedText(this.life)) || ""
    if (why) { this.#emit("refused", why); return Promise.reject(because(why)) }
    const before = this.doc
    this.doc = applyAll(before, ops).doc
    const sent = new Promise<void>((done, fail) => {
      const p: Pending = { mid: mark(), ops, what, ...how, done, fail }
      this.#pending.push(p)
      this.#push(p)
      this.#emit("doc")
      if (how.agent) {
        const pixels = changedPixels(before, this.doc), id = this.agentId
        const by = this.people.find((q) => q.id === id) ?? { id, name: how.agent, kind: "agent", colour: "#e4572e" }
        if (pixels.length) this.#emit("touched", { by, pixels })
      }
    })
    this.#sent = sent.catch(() => {})
    return sent
  }
  /** One step back or forward through your own changes, after everything you drew has arrived. */
  step(which: "undoable" | "redoable"): Promise<void> {
    if (!this.online) return Promise.reject(new BadEdit("live.undoOffline"))
    return this.#sent.then(() => {
      const e = this[which]
      if (e) return this.setUndone(e, which === "undoable")
    })
  }
  /** Undo or redo one change. The list changes at once, so pressing undo twice quickly undoes two changes. */
  setUndone(entry: Entry, undone: boolean, agent?: string): Promise<void> {
    if (!this.online) return Promise.reject(new BadEdit("live.undoOffline"))
    return new Promise((done, fail) => {
      const mid = mark()
      this.#toggles.set(mid, { entry, done, fail })
      this.entries = this.entries.map((e) => (e.id === entry.id ? { ...e, undone } : e))
      this.#send({ t: "undo", entry: entry.id, undone, mid, agent })
      this.#emit("entries")
    })
  }
  #mine = () => this.entries.filter((e) => e.by.id === this.you.id)
  get undoable() { return this.#mine().findLast((e) => !e.undone) }
  get redoable() {
    const mine = this.#mine(), last = mine.findLastIndex((e) => !e.undone)
    return mine[last + 1]
  }
  cursor(at: [number, number] | null) { if (!this.looks) this.#send({ t: "cursor", at }) }
  askVersions() { this.#send({ t: "versions" }) }
  askVersion(ids: number[]) { this.#send({ t: "version", ids }) }
  restore(id: number) { this.#send({ t: "restore", id }) }
  agentHere(name: string) { this.#send({ t: "agent", name }) }
  /** Says who this is: on arrival, and after a change */
  rename() { this.#send({ t: "hello", name: me.name, started: proofs(this.#id), ...(!this.looks && { secret: me.secret }) }) }
  /** The author is known behind the view-only link as well. */
  #remember() { if (this.watchers && this.viewLink) for (const p of proofs(this.#id)) started.add(this.viewLink, p) }
  get settled() { return this.#pending.length === 0 }
}
export const newStroke = mark
