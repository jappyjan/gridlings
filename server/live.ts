// People drawing live: one WebSocket per open page.
import type { IncomingMessage, Server } from "node:http"
import type { Duplex } from "node:stream"
import { WebSocketServer, type RawData, type WebSocket } from "ws"
import { BadEdit } from "../shared/doc.ts"
import { CLOSED, type Person, type ToClient, type ToServer } from "../shared/protocol.ts"
import { goneText } from "./accounts.ts"
import type { Addresses } from "./address.ts"
import { complain, computing, connections, LIMITS, lookups, Refusal, traffic } from "./limits.ts"
import { agentPerson, cleanName, person, type Room, type Rooms } from "./rooms.ts"

const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.message })

const answer = (socket: Duplex, status: string) => {
  socket.once("finish", () => socket.destroy())
  socket.end(`HTTP/1.1 ${status}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`)
}

let farewells = 0
/** Browsers do not tell a page why a connection was refused. So accept it, say why, and hang up. */
function explain(req: IncomingMessage, socket: Duplex, head: Buffer, code: number, reason: string) {
  if (farewells >= 100) return answer(socket, "503 Service Unavailable")
  farewells++
  const timer = setTimeout(() => socket.destroy(), 2000)
  socket.once("close", () => { farewells--; clearTimeout(timer) })
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.on("error", () => ws.terminate())
    ws.close(code, reason) // at most 123 bytes
  })
}

const FULL = "The server is full at the moment. Keep this page open, it tries again."

export function serveLive(http: Server, rooms: Rooms, addresses: Addresses) {
  http.on("upgrade", async (req, socket, head) => {
    socket.on("error", () => socket.destroy())
    if (!addresses.allowed(req)) return answer(socket, "403 Forbidden")
    // Browsers let any page open a connection here. Only our own may.
    if (addresses.foreign(req)) return answer(socket, "403 Forbidden")
    const who = addresses.visitor(req), slot = connections.take(who)
    if (slot === "visitor") return explain(req, socket, head, CLOSED.visitorFull, "Too many minis are open from your address. Close some of the tabs.")
    if (slot === "total") return explain(req, socket, head, CLOSED.serverFull, FULL)
    // From here on the slot is given back when the socket closes, whatever happens in between.
    const hold = { release: slot, inUse: false }
    socket.once("close", () => { if (!hold.inUse) slot() })
    if (socket.destroyed) return slot()
    try {
      if (computing.left(who) <= 0) throw new Refusal(503, "")
      const id = /^\/live\/([\w-]{1,100})$/.exec(req.url ?? "")?.[1]
      const room = await lookups.find(who, async () => (id ? rooms.get(id, who) : null))
      if (!room) return answer(socket, "404 Not Found")
      if (room.connections >= LIMITS.roomConnections) return explain(req, socket, head, CLOSED.roomFull, "This mini is full. Keep this page open, it joins when someone leaves.")
      wss.handleUpgrade(req, socket, head, (ws) => { hold.inUse = true; join(ws, room, who, slot) })
    } catch (e) {
      if (!(e instanceof Refusal)) complain("upgrade", "Could not open a connection:", e)
      if (!(e instanceof Refusal)) answer(socket, "500 Internal Server Error")
      else if (e.status === 429) answer(socket, "429 Too Many Requests\r\nretry-after: 60")
      else if (e.status === 503) explain(req, socket, head, CLOSED.serverFull, FULL)
      else if (e.status === 410) explain(req, socket, head, CLOSED.removed, e.message)
      else explain(req, socket, head, CLOSED.damaged, e.message)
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

function join(ws: WebSocket, room: Room, who: string, release: () => void) {
  let me: Person | null = null
  room.connections++
  const hear = (m: ToClient, data: Buffer) => {
    sendTo(ws, data)
    if (m.t === "removed") ws.close(CLOSED.removed, m.reason)
  }
  /** Only to this client */
  const tell = (m: ToClient) => {
    const data = Buffer.from(JSON.stringify(m))
    traffic.spend(who, data.length + 100)
    sendTo(ws, data)
  }

  // ---- messages, no faster than the limits allow. The rest waits here; nothing is lost. ----
  const queue: RawData[] = []
  let recent = 0, gone = false, flooded = false
  const step = () => {
    const able = () => queue.length > 0 && !room.closing && recent < LIMITS.messagesPerSecond && traffic.left(who) > 0 && computing.left(who) > 0
    if (able()) {
      recent++
      const sent = room.sent, start = performance.now()
      handle(queue.shift()!)
      traffic.spend(who, room.sent - sent)
      computing.spend(who, performance.now() - start)
    }
    if (!queue.length) {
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

  const hello = (m: ToServer & { t: "hello" }) => {
    const name = cleanName(m.name, "Guest")
    if (me) {
      // Only a new name. The page has everything else already.
      if (name === me.name) return
      me = { ...me, name }
      if (!gone) room.humans.set(ws, me)
      return room.announce()
    }
    if (room.gone) return ws.close(CLOSED.removed, goneText(room.gone))
    me = person("human:" + cleanName(m.id, "?"), name, "human")
    if (gone) return
    room.on("message", hear)
    room.humans.set(ws, me)
    tell({ t: "welcome", doc: room.doc, rev: room.rev, entries: room.entries, people: room.people, you: me, life: room.life, ...(room.unsaved && { unsaved: true }) })
    room.announce()
  }

  const handle = (raw: RawData) => {
    let m: ToServer
    try { m = JSON.parse(String(raw)) } catch { return }
    if (!m || typeof m !== "object") return
    if (m.t === "hello") return hello(m)
    if (!me) return
    const mid = "mid" in m && typeof m.mid === "string" && m.mid.length <= 64 ? m.mid : undefined
    try {
      if (m.t === "edit") {
        const by = m.agent ? agentPerson(m.agent) : me
        if (m.agent) room.letIn(who, by)
        if (!room.edit(by, m.ops, m.label, { stroke: m.stroke, mid: m.mid })) nothing(by, mid)
      } else if (m.t === "undo") {
        if (!room.setUndone(me, m.entry, !!m.undone, { mid: m.mid })) nothing(me, mid)
      } else if (m.t === "agent") room.letIn(who, agentPerson(m.name))
      else if (m.t === "cursor") {
        pointer = Array.isArray(m.at) && m.at.length === 2 && m.at.every((v) => Number.isFinite(v)) ? [m.at[0], m.at[1]] : null
        if (!pointing) showPointer()
      }
    } catch (e) {
      if (!(e instanceof BadEdit)) complain("message", "Could not handle a message:", e)
      const gone = m.t === "undo" && Number.isSafeInteger(m.entry) && !room.has(m.entry) && { gone: m.entry }
      tell({ t: "refused", mid, reason: e instanceof BadEdit ? e.message : "That change could not be applied.", ...gone })
    }
  }
  /** Nothing changed, but the sender still waits for an answer. */
  const nothing = (by: Person, mid?: string) => {
    if (mid) tell({ t: "edit", rev: room.rev, ops: [], entry: room.entries.at(-1) ?? { id: 0, by, label: "", at: 0, undone: false }, by, mid })
  }

  ws.on("close", () => {
    gone = true
    clearInterval(alive)
    clearTimeout(pointing)
    measure(ws)
    room.off("message", hear)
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
    release()
  }
}
