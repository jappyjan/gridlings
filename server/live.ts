// People drawing live: one WebSocket per open page.
import type { IncomingMessage, Server } from "node:http"
import type { Duplex } from "node:stream"
import { WebSocketServer, type RawData, type WebSocket } from "ws"
import { BadEdit, type Op } from "../shared/doc.ts"
import { AUTHOR, chosenName } from "../shared/names.ts"
import { CLOSED, VERSIONS_AT_ONCE, type Closing, type Person, type ToClient, type ToServer, type ToViewer } from "../shared/protocol.ts"
import { english, type Reason, type Said } from "../shared/say.ts"
import { goneText, type Accounts } from "./accounts.ts"
import type { Addresses } from "./address.ts"
import { complain, computing, connections, LIMITS, lookups, Refusal, traffic, viewing } from "./limits.ts"
import { REPLACED, VIEW_ONLY, type Role } from "./links.ts"
import { sessionOf } from "./signin.ts"
import { humanPerson, pageAgent, whoIs, type Room, type Rooms } from "./rooms.ts"
import { told } from "./words.ts"

const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.message })

const answer = (socket: Duplex, status: string) => {
  socket.once("finish", () => socket.destroy())
  socket.end(`HTTP/1.1 ${status}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`)
}

/** Closes the connection and says why: first as a code, for the page to say in its reader's language, then in English for older pages. */
function hangUp(ws: WebSocket, code: number, why: Reason) {
  if (typeof why !== "string" && ws.readyState === ws.OPEN) ws.send(JSON.stringify({ t: "closing", say: why } satisfies Closing))
  ws.close(code, english(why)) // at most 123 bytes
}

let farewells = 0
/** Browsers do not tell a page why a connection was refused. So accept it, say why, and hang up. */
function explain(req: IncomingMessage, socket: Duplex, head: Buffer, code: number, why: Reason) {
  if (socket.destroyed) return // its "close" is over, so nothing would be given back
  if (farewells >= 100) return answer(socket, "503 Service Unavailable")
  farewells++
  const timer = setTimeout(() => socket.destroy(), 2000)
  socket.once("close", () => { farewells--; clearTimeout(timer) })
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.on("error", () => ws.terminate())
    hangUp(ws, code, why)
  })
}

const FULL: Said = ["live.full"]
const MANY: Said = ["live.many"]
/** Pages from before names were needed cannot ask for one. They show this. */
const NAMELESS: Said = ["live.nameless"]
/** Reading earlier versions goes on after handle() has returned, so it has a price in ms: several times what it takes. */
const READING_MS = 3
/** Pages say hello at once. Whoever does not would hold a place that nobody sees. */
const HELLO_MS = 20_000

export function serveLive(http: Server, rooms: Rooms, accounts: Accounts, addresses: Addresses) {
  http.on("upgrade", async (req, socket, head) => {
    socket.on("error", () => socket.destroy())
    if (!addresses.allowed(req)) return answer(socket, "403 Forbidden")
    // Browsers let any page open a connection here. Only our own may.
    if (addresses.foreign(req)) return answer(socket, "403 Forbidden")
    const who = addresses.visitor(req), slot = connections.take(who)
    if (slot === "visitor") return explain(req, socket, head, CLOSED.visitorFull, ["live.manyMinis"])
    if (slot === "total") return explain(req, socket, head, CLOSED.serverFull, FULL)
    // From here on the slot is given back when the socket closes, whatever happens in between.
    const hold = { release: slot, inUse: false }
    socket.once("close", () => { if (!hold.inUse) slot() })
    if (socket.destroyed) return slot()
    try {
      if (computing.left(who) <= 0) throw new Refusal(503, FULL)
      const id = /^\/live\/([\w-]{1,100})$/.exec(req.url ?? "")?.[1]
      const found = await lookups.find(who, async () => (id ? rooms.enter(id, who) : null))
      if (socket.destroyed) return // from here on more is taken, which only "close" gives back
      if (!found) return answer(socket, "404 Not Found")
      const { room, role } = found, looks = role === "view"
      if (room.connections >= LIMITS.roomConnections)
        return explain(req, socket, head, CLOSED.roomFull, looks ? MANY : ["live.miniFull"])
      const place = looks ? room.seats.take(who) : () => {}
      if (typeof place === "string") return explain(req, socket, head, CLOSED.roomFull, place === "visitor" ? ["live.tooOften"] : MANY)
      socket.once("close", () => { if (!hold.inUse) place() })
      const seat = looks ? viewing.take(who) : () => {}
      if (typeof seat === "string") return explain(req, socket, head, CLOSED.serverFull, FULL)
      socket.once("close", () => { if (!hold.inUse) seat() })
      const link = { role, current: () => room.links[role] === id }
      // Only from the site itself, like every change of an account: the names of others depend on it.
      const token = req.headers.origin === accounts.config?.url ? sessionOf(accounts, req) : undefined
      const owns = () => { const me = accounts.who(token); return (!!me && accounts.owns(me, room.id)) || (accounts.unsure ? null : false) }
      wss.handleUpgrade(req, socket, head, (ws) => { hold.inUse = true; join(ws, room, link, owns, who, () => { slot(); place(); seat() }) })
    } catch (e) {
      if (!(e instanceof Refusal)) complain("upgrade", "Could not open a connection:", e)
      if (!(e instanceof Refusal)) answer(socket, "500 Internal Server Error")
      else if (e.status === 429) answer(socket, "429 Too Many Requests\r\nretry-after: 60")
      else if (e.status === 503) explain(req, socket, head, CLOSED.serverFull, FULL)
      else if (e.status === 410) explain(req, socket, head, CLOSED.removed, e.why)
      else explain(req, socket, head, CLOSED.damaged, e.why)
    }
  })
}

/** What each client has not picked up yet. A client that never reads would otherwise fill the memory. */
const unsent = new Map<WebSocket, number>()
let allUnsent = 0
function measure(ws: WebSocket) {
  const now = ws.readyState === ws.OPEN ? ws.bufferedAmount : 0
  allUnsent += now - (unsent.get(ws) ?? 0)
  if (now) unsent.set(ws, now)
  else unsent.delete(ws)
  return now
}
function drop(ws: WebSocket) {
  ws.terminate() // it reconnects and gets the drawing as it is then
  measure(ws)
}
function sendTo(ws: WebSocket, data: Buffer) {
  if (ws.readyState !== ws.OPEN) return
  ws.send(data, { binary: false })
  if (measure(ws) > LIMITS.clientUnsent) drop(ws)
  if (allUnsent <= LIMITS.unsent) return
  for (const c of [...unsent.keys()]) measure(c)
  for (const [c] of [...unsent].sort((a, b) => b[1] - a[1])) { if (allUnsent <= LIMITS.unsent) break; drop(c) }
}

const SLICE_MS = 30
const CURSOR_MS = 50

/** Connections with messages to handle. All together get one slice, then everything else has its turn. */
const busy = new Set<() => boolean>()
let planned = false
/** `step` handles one message and tells whether it can go on at once. */
function plan(step: () => boolean) {
  busy.add(step)
  if (planned) return
  planned = true
  setImmediate(() => {
    planned = false
    const start = performance.now()
    // A Set goes on with what is added meanwhile, so whoever has more goes to the end of the line.
    for (const next of busy) {
      busy.delete(next)
      if (next()) busy.add(next)
      if (performance.now() - start > SLICE_MS) break
    }
    const [first] = busy
    if (first) plan(first)
  })
}

/** `link`: what the link of this page allows, for as long as it counts. `owns`: whether the mini is in the account signed in here. Null if nobody can tell now. */
function join(ws: WebSocket, room: Room, link: { role: Role; current(): boolean }, owns: () => boolean | null, who: string, release: () => void) {
  const looks = link.role === "view"
  let me: Person | null = null
  /** From the browser's secret. Its agent has the same one. */
  let key = ""
  /** A page that was opened before the last update */
  let old = false
  room.connections++
  if (looks) room.viewers++
  /** What this browser shows for having started the mini */
  let started: string[] = [], turnedAway = false
  /** Only what can be one. It stays in memory as long as the page is open. */
  const secrets = (v: unknown) => (Array.isArray(v) ? v.slice(0, 10).filter((s): s is string => typeof s === "string" && s.length <= 200) : [])
  const isAuthor = () => !!owns() || room.startedWith(started)
  /** Everybody else says a name first. Without one nobody gets to see or do anything here. */
  const turnAway = () => { turnedAway = true; hangUp(ws, CLOSED.nameless, NAMELESS) }
  const hear = (m: ToClient | ToViewer, data: Buffer) => {
    // It would not understand this one. Connected again, it gets the whole drawing.
    if (old && m.t === "edit" && m.ops.some((o: Op) => o.t === "look")) return drop(ws)
    sendTo(ws, data)
    if (m.t === "life") tellWatchers() // somebody may own it now
    if (m.t === "removed") ws.close(CLOSED.removed, m.reason) // `m` itself said it in every language
  }
  const onReplaced = () => { if (!link.current()) hangUp(ws, CLOSED.replaced, REPLACED) }
  room.on("replaced", onReplaced)
  onReplaced()
  /** Only to this client */
  const tell = (m: ToClient) => send(m), show = (m: ToViewer) => send(m)
  const send = (m: ToClient | ToViewer) => {
    const data = Buffer.from(JSON.stringify(m))
    traffic.spend(who, data.length + 100)
    sendTo(ws, data)
  }

  // ---- messages, no faster than the limits allow. The rest waits here; nothing is lost. ----
  const queue: RawData[] = []
  let recent = 0, gone = false, flooded = false, reading = false
  const step = () => {
    const able = () => queue.length > 0 && !reading && !room.closing && recent < LIMITS.messagesPerSecond && traffic.left(who) > 0 && computing.left(who) > 0
    if (able()) {
      recent++
      const sent = room.sent, start = performance.now()
      const later = handle(queue.shift()!)
      // It has to read a file first. What came after it waits.
      if (later) { computing.spend(who, READING_MS); reading = true; void later.finally(() => { reading = false; plan(step) }) }
      traffic.spend(who, room.sent - sent)
      computing.spend(who, performance.now() - start)
    }
    if (!queue.length && !reading) {
      if (ws.isPaused) ws.resume()
      if (gone) leave()
    }
    return able()
  }
  const calm = setInterval(() => { recent = 0; measure(ws); plan(step) }, 1000)
  ws.on("message", (raw) => {
    if (flooded) return
    queue.push(raw)
    // Stop reading while there is a backlog. What has arrived already is at most one message and one packet.
    if (queue.length > 1) ws.pause()
    if (queue.length > LIMITS.queued) { flooded = true; queue.length = 0; drop(ws) }
    plan(step)
  })

  let heard = true
  // While reading is paused, no sign of life can arrive.
  const alive = setInterval(() => { if (heard || ws.isPaused) { heard = false; ws.ping() } else ws.terminate() }, 30_000)
  ws.on("pong", () => (heard = true))
  ws.on("error", () => ws.terminate())

  // ---- the pointer: often enough to look smooth, and only its latest position ----
  let pointer: [number, number] | null | undefined, shown = false, pointing: NodeJS.Timeout | undefined
  const showPointer = () => {
    pointing = undefined
    if (pointer === undefined || !me || gone) return
    const sent = room.sent
    room.say({ t: "cursor", id: me.id, at: pointer })
    traffic.spend(who, room.sent - sent)
    shown = pointer !== null
    pointer = undefined
    pointing = setTimeout(showPointer, CURSOR_MS)
  }

  const watchers = () => [...room.watchers.values()]
  let known = ""
  /**
   * Only the author is told who looks. Asked again each time: they may have signed out, or in. Then the page forgets the names and
   * connects again, with the account that counts now, or with a name.
   */
  const tellWatchers = () => {
    if (!me || gone) return
    if (!isAuthor()) {
      if (known && owns() !== null) { known = ""; tell({ t: "watchers" }); ws.close(1012) }
      return
    }
    const names = watchers(), text = JSON.stringify(names)
    if (text !== known) { known = text; tell({ t: "watchers", names }) }
  }

  const hello = (m: ToServer & { t: "hello"; id?: unknown }) => {
    if (room.gone) return hangUp(ws, CLOSED.removed, goneText(room.gone))
    if (me) {
      // Only a new name: who somebody is was settled the first time. The page has everything else already.
      if (Array.isArray(m.started)) started = secrets(m.started)
      tellWatchers()
      if (!chosenName(m.name) && !isAuthor()) return tell({ t: "refused", ...told(["live.nameSeen"]) })
      const now = room.named(humanPerson(key, m.name))
      if (now.name === me.name) return
      me = now
      if (!gone) room.humans.set(ws, me)
      return room.announce()
    }
    started = secrets(m.started)
    const author = isAuthor()
    if (!author && !chosenName(m.name)) return turnAway()
    key = whoIs(m, room.id)
    old = typeof m.secret !== "string"
    me = room.named(humanPerson(key, m.name))
    if (gone) return
    room.on("message", hear)
    room.on("watchers", tellWatchers)
    room.humans.set(ws, me)
    if (author) known = JSON.stringify(watchers())
    tell({
      t: "welcome", doc: room.doc, rev: room.rev, entries: room.entries, people: room.people, you: me, agent: pageAgent(key, "").id,
      view: room.links.view, counts: room.countsNow(), life: room.life, ...(room.unsaved && { unsaved: true }), ...(author && { watchers: watchers() }),
    })
    room.announce()
  }

  /** Everything a page can say that may only look. There is nothing else, whatever it sends. */
  let shows = false
  const look = (m: ToServer) => {
    if (m.t !== "hello") return show({ t: "refused", ...told(VIEW_ONLY) })
    if (room.gone) return hangUp(ws, CLOSED.removed, goneText(room.gone))
    if (gone) return
    if (Array.isArray(m.started)) started = secrets(m.started)
    const name = chosenName(m.name), author = isAuthor()
    if (!name && !author) return shows ? show({ t: "refused", ...told(["live.nameShown"]) }) : turnAway()
    room.watchers.set(ws, name || AUTHOR)
    room.count()
    if (shows) return
    shows = true
    room.on("view", hear)
    show({ t: "show", doc: room.doc, rev: room.rev, ...room.countsNow(), ...(author && { author }) })
  }

  const versions = () => tell({ t: "versions", list: room.snapshots.list.map(({ id, at, before }) => ({ id, at, before })) })
  async function readVersions(ids: unknown) {
    const wanted = Array.isArray(ids) ? [...new Set(ids.filter(Number.isSafeInteger))].slice(0, VERSIONS_AT_ONCE) as number[] : []
    const found = await room.snapshots.read(wanted)
    if (link.current()) for (const id of wanted) tell({ t: "version", id, doc: found.get(id) })
  }
  async function restore(by: Person, id: unknown) {
    const sent = room.sent
    try { if (await room.restore(by, id, link.current)) versions() } catch (e) { refuse(e) }
    traffic.spend(who, room.sent - sent)
  }
  const refuse = (e: unknown, more: { mid?: string; gone?: number } = {}) => {
    if (!(e instanceof BadEdit)) complain("message", "Could not handle a message:", e)
    tell({ t: "refused", ...told(e instanceof BadEdit ? e.why : ["no.notApplied"]), ...more })
  }

  const handle = (raw: RawData): Promise<void> | void => {
    // It was sent before the link was replaced, or while this page is being sent away.
    if (!link.current()) return
    let m: ToServer
    try { m = JSON.parse(String(raw)) } catch { return }
    if (!m || typeof m !== "object" || turnedAway) return
    if (looks) return look(m)
    if (m.t === "hello") return hello(m)
    if (!me) return
    const mid = "mid" in m && typeof m.mid === "string" && m.mid.length <= 64 ? m.mid : undefined
    try {
      const by = (m.t === "edit" || m.t === "undo") && m.agent ? room.letIn(who, pageAgent(key, m.agent)) : me
      if (m.t === "edit") {
        if (!room.edit(by, m.ops, m.say ?? m.label, { stroke: m.stroke, mid: m.mid })) nothing(by, mid)
      } else if (m.t === "undo") {
        if (!room.setUndone(by, m.entry, !!m.undone, { mid: m.mid })) nothing(by, mid)
      } else if (m.t === "agent") void room.letIn(who, pageAgent(key, m.name))
      else if (m.t === "cursor") {
        pointer = Array.isArray(m.at) && m.at.length === 2 && m.at.every((v) => Number.isFinite(v)) ? [m.at[0], m.at[1]] : null
        if (!pointing) showPointer()
      } else if (m.t === "versions") versions()
      else if (m.t === "version") return readVersions(m.ids)
      else if (m.t === "restore") return restore(me, m.id)
    } catch (e) {
      refuse(e, { mid, ...(m.t === "undo" && Number.isSafeInteger(m.entry) && !room.has(m.entry) && { gone: m.entry }) })
    }
  }
  /** Nothing changed, but the sender still waits for an answer. */
  const nothing = (by: Person, mid?: string) => {
    if (mid) tell({ t: "edit", rev: room.rev, ops: [], entry: room.entries.at(-1) ?? { id: 0, by, label: "", at: 0, undone: false }, by, mid })
  }

  // Not while its messages wait for the limits.
  const silent = setTimeout(() => { if (!me && !shows && !queue.length) ws.terminate() }, HELLO_MS).unref()
  ws.on("close", () => {
    gone = true
    clearTimeout(silent)
    clearInterval(alive)
    clearTimeout(pointing)
    measure(ws)
    room.off("message", hear)
    room.off("view", hear)
    room.off("watchers", tellWatchers)
    if (room.watchers.delete(ws)) room.count()
    room.off("replaced", onReplaced)
    room.humans.delete(ws)
    if (me) {
      const sent = room.sent
      if (shown) room.say({ t: "cursor", id: me.id, at: null })
      room.announce()
      traffic.spend(who, room.sent - sent)
    }
    // Edits that arrived before the page was closed still count, but not for minutes.
    giveUp = setTimeout(() => { queue.length = 0; leave() }, 30_000).unref()
    plan(step)
  })
  let left = false, giveUp: NodeJS.Timeout | undefined
  const leave = () => {
    if (left) return
    left = true
    clearInterval(calm)
    clearTimeout(giveUp) // it would keep the whole mini in memory
    room.connections--
    if (looks) room.viewers--
    release()
  }
}
