import { createReadStream } from "node:fs"
import { stat } from "node:fs/promises"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { extname, join, normalize } from "node:path"
import { WebSocketServer, type WebSocket } from "ws"
import { BadEdit, blank } from "../shared/doc.ts"
import type { Person, ToClient, ToServer } from "../shared/protocol.ts"
import { STARTERS } from "../shared/starters.ts"
import { fileName, to3mf } from "../shared/threemf.ts"
import { Budget, visitor } from "./limits.ts"
import { handleMcp } from "./mcp.ts"
import { agentPerson, cleanName, person, Rooms, type Room } from "./rooms.ts"

const PORT = Number(process.env.PORT ?? 4747)
const HOST = process.env.HOST ?? "127.0.0.1"
const DIST = join(import.meta.dirname, "../dist")
const rooms = new Rooms(process.env.DATA_DIR ?? join(import.meta.dirname, "../data"))

/** Building a file or answering an agent takes real computing time; new minis take disk space. */
const work = new Budget(150, 2), creations = new Budget(30, 1 / 120)
const tooMany = (who: string) => `Too many requests from your address (${who}). Wait a minute and try again.`
const MAX_CONNECTIONS = 60 // per visitor
const connections = new Map<string, number>()

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png",
}

const originOf = (req: IncomingMessage) => {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "")
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? `localhost:${PORT}`)
  return `${req.headers["x-forwarded-proto"] === "https" ? "https" : "http"}://${host}`
}

async function readJson(req: IncomingMessage): Promise<any> {
  const parts: Buffer[] = []
  let size = 0
  for await (const c of req) {
    if ((size += c.length) > 512 * 1024) throw new BadEdit("Request too large.")
    parts.push(c)
  }
  try { return JSON.parse(Buffer.concat(parts).toString() || "{}") } catch { throw new BadEdit("That is not valid JSON.") }
}
const send = (res: ServerResponse, code: number, v: unknown) =>
  res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(v))

async function sendFile(res: ServerResponse, path: string, priv = false): Promise<boolean> {
  const file = normalize(join(DIST, path))
  if (!file.startsWith(DIST + "/") || !(await stat(file).catch(() => null))?.isFile()) return false
  res.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "cache-control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
    // The link of a mini is its key: keep it out of search engines and other sites' logs.
    "referrer-policy": "same-origin",
    ...(priv && { "x-robots-tag": "noindex" }),
    "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-ancestors 'self'",
  })
  createReadStream(file).pipe(res)
  return true
}

async function route(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://x"), path = decodeURIComponent(url.pathname)
  if (path === "/healthz") return send(res, 200, { ok: true })
  const who = visitor(req), slowDown = () => { res.setHeader("retry-after", "60"); send(res, 429, { error: tooMany(who) }) }
  if (path === "/mcp") {
    if (!work.take(who)) return slowDown()
    const body = req.method === "POST" ? await readJson(req) : undefined
    return handleMcp(rooms, originOf(req), req, res, body, () => { if (!creations.take(who)) throw new BadEdit(tooMany(who)) })
  }
  if (path === "/api/minis" && req.method === "POST") {
    if (!creations.take(who)) return slowDown()
    const { start } = await readJson(req)
    const doc = start && Object.hasOwn(STARTERS, start) ? STARTERS[start]! : blank()
    return send(res, 201, { id: (await rooms.create(doc)).id })
  }
  const file = /^\/api\/minis\/([\w-]+)\/mini\.3mf$/.exec(path)
  if (file) {
    if (!work.take(who, 5)) return slowDown()
    const room = await rooms.get(file[1]!), data = room && to3mf(room.doc, url.searchParams.get("orca") ?? undefined)
    if (!data) return send(res, 404, { error: room ? "Nothing is drawn yet." : "No such mini." })
    return void res.writeHead(200, {
      "content-type": "model/3mf", "content-length": data.length, "cache-control": "no-store",
      "content-disposition": `attachment; filename="${fileName(room.doc)}"`,
    }).end(data)
  }
  if (path.startsWith("/api/")) return send(res, 404, { error: "Not found." })
  if (path.startsWith("/m/") && !(await rooms.get(path.slice(3)))) return void res.writeHead(302, { location: "/?missing" }).end()
  if (path !== "/" && !path.startsWith("/m/") && (await sendFile(res, path))) return
  if (path === "/" || path.startsWith("/m/")) { if (await sendFile(res, "/index.html", path !== "/")) return }
  res.writeHead(404, { "content-type": "text/plain" }).end("Not found. If you just installed this, run: pnpm build")
}

const http = createServer((req, res) => {
  route(req, res).catch((e) => {
    if (!(e instanceof BadEdit)) console.error(e)
    if (!res.headersSent) send(res, e instanceof BadEdit ? 400 : 500, { error: e instanceof BadEdit ? e.message : "Something went wrong." })
    else res.destroy()
  })
})

const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 })
http.on("upgrade", async (req, socket, head) => {
  socket.on("error", () => socket.destroy())
  const who = visitor(req), open = connections.get(who) ?? 0
  if (open >= MAX_CONNECTIONS) return socket.end("HTTP/1.1 429 Too Many Requests\r\n\r\n")
  const id = /^\/live\/([\w-]+)$/.exec(req.url ?? "")?.[1]
  const room = id ? await rooms.get(id).catch(() => null) : null
  if (!room) return socket.end("HTTP/1.1 404 Not Found\r\n\r\n")
  wss.handleUpgrade(req, socket, head, (ws) => {
    connections.set(who, (connections.get(who) ?? 0) + 1)
    ws.on("close", () => { const n = connections.get(who)! - 1; if (n) connections.set(who, n); else connections.delete(who) })
    joinRoom(ws, room)
  })
})

function joinRoom(ws: WebSocket, room: Room) {
  let me: Person | null = null
  const tell = (m: ToClient) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)) }
  const alive = setInterval(() => (heard ? ((heard = false), ws.ping()) : ws.terminate()), 30_000)
  let heard = true
  ws.on("pong", () => (heard = true))
  ws.on("error", () => ws.terminate())
  let recent = 0
  const calm = setInterval(() => { recent = 0; if (ws.isPaused) ws.resume() }, 1000)
  ws.on("message", (raw) => {
    // Faster than anyone draws: read on in the next second. Nothing is lost.
    if (++recent > 300) ws.pause()
    let m: ToServer
    try { m = JSON.parse(String(raw)) } catch { return }
    if (!m || typeof m !== "object") return
    if (m.t === "hello") {
      me = person("human:" + cleanName(m.id, "?"), cleanName(m.name, "Guest"), "human")
      if (!room.humans.has(ws)) room.on("message", tell)
      room.humans.set(ws, me)
      tell({ t: "welcome", doc: room.doc, rev: room.rev, entries: room.entries, people: room.people, you: me })
      room.announce()
      return
    }
    if (!me) return
    try {
      if (m.t === "edit") {
        const by = m.agent ? agentPerson(m.agent) : me
        if (m.agent) room.seeAgent(by)
        room.edit(by, m.ops, m.label, { stroke: m.stroke, mid: m.mid })
      } else if (m.t === "undo") room.setUndone(me, m.entry, !!m.undone, m.mid)
      else if (m.t === "agent") room.seeAgent(agentPerson(m.name))
      else if (m.t === "cursor") {
        const at = Array.isArray(m.at) && m.at.length === 2 && m.at.every((v) => Number.isFinite(v)) ? m.at : null
        room.emit("message", { t: "cursor", id: me.id, at })
      }
    } catch (e) {
      if (!(e instanceof BadEdit)) console.error(e)
      tell({ t: "refused", mid: "mid" in m ? m.mid : undefined, reason: e instanceof BadEdit ? e.message : "That change could not be applied." })
    }
  })
  ws.on("close", () => {
    clearInterval(alive)
    clearInterval(calm)
    room.off("message", tell)
    room.humans.delete(ws)
    if (me) { room.emit("message", { t: "cursor", id: me.id, at: null }); room.announce() }
  })
}

// "0.0.0.0" means everywhere, so include IPv6: Coolify sets it, then asks "localhost", which can be ::1.
http.listen(PORT, HOST === "0.0.0.0" ? undefined : HOST, () => console.log(`Gridlings: http://${HOST}:${PORT}`))
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => void rooms.saveAll().finally(() => process.exit(0)))
