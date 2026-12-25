// Starts a real server on a free port, with little memory, and talks to it like visitors do.
import { SETTINGS } from "./env.ts"
import { spawn, execFileSync } from "node:child_process"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { WebSocket } from "ws"
import assert from "node:assert/strict"
import { after, afterEach, before } from "node:test"
import type { ToClient } from "../shared/protocol.ts"

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
export async function until(what: string, f: () => unknown, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (await f()) return
  throw new Error(`Waited too long: ${what}`)
}
const freePort = () => new Promise<number>((ok) => {
  const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)) })
})
/**
 * What is stored of a mini: its drawing and the mark of an owned one. Everything else that is named after it
 * (links, earlier versions) counts only once these two are gone, because then nothing may be left.
 */
export async function filesOf(dir: string, id: string) {
  const all = (await readdir(dir)).filter((f) => f.startsWith(id)).sort(), main = all.filter((f) => !/\.(links?|snaps)$/.test(f))
  return main.length ? main : all
}
export const tempDir = () => mkdtemp(join(tmpdir(), "gridlings-test-"))

/** What the browser of this person keeps to itself */
export const secretOf = (name: string) => `${name.toLowerCase().replace(/\W/g, "")}-secret-`.padEnd(32, "0")

/** A page in a browser, without the browser. */
export class Client {
  ws: WebSocket
  heard: ToClient[] = []
  bytes = 0
  closed?: { code: number; reason: string }
  constructor(url: string, headers: Record<string, string> = {}) {
    this.ws = new WebSocket(url, { headers })
    this.ws.on("message", (d: Buffer) => { this.bytes += d.length; this.heard.push(JSON.parse(String(d))) })
    this.ws.on("close", (code, reason) => (this.closed = { code, reason: String(reason) }))
    this.ws.on("error", () => {})
    this.ws.on("unexpected-response", (_, res) => { this.closed = { code: res.statusCode!, reason: "" }; res.destroy() })
  }
  send(...messages: unknown[]) { for (const m of messages) this.ws.send(JSON.stringify(m)) }
  of<T extends ToClient["t"]>(t: T) { return this.heard.filter((m): m is ToClient & { t: T } => m.t === t) }
}

type Env = Record<string, string> | ((url: string) => Record<string, string>)
export async function startServer(env: Env = {}, options: Parameters<typeof launch>[1] = {}) {
  // Something else may take the free port just before the server does.
  for (let n = 0; ; n++) try { return await launch(env, options) } catch (e) { if (options.port || n === 4 || !/EADDRINUSE/.test(String(e))) throw e }
}
async function launch(env: Env, { heap = 160, data = "", clock = false, port = 0, at = "." }: { heap?: number; data?: string; clock?: boolean; port?: number; /** another copy of the app */ at?: string }) {
  const own = !data
  data ||= await tempDir()
  port ||= await freePort()
  const url = `http://127.0.0.1:${port}`, log: string[] = []
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !SETTINGS.test(k)))
  const p = spawn(process.execPath, [`--max-old-space-size=${heap}`, ...(clock ? ["--import", "./test/clock.ts"] : []), "server/main.ts"],
    { cwd: at, env: { ...clean, PORT: String(port), DATA_DIR: data, ...(typeof env === "function" ? env(url) : env) }, stdio: ["ignore", "pipe", "pipe", ...(clock ? ["ipc" as const] : [])] })
  p.stderr!.on("data", (d) => log.push(String(d)))
  await new Promise<void>((ok, fail) => { p.stdout!.once("data", () => ok()); p.once("exit", () => fail(new Error(log.join("")))) })
  const clients: Client[] = []
  const s = {
    url, data, log, pid: p.pid!,
    /** Only with `clock`: how far the server's time is ahead */
    ahead: 0,
    get alive() { return p.exitCode === null && p.signalCode === null },
    async leave() {
      const open = clients.splice(0)
      for (const c of open) c.ws.terminate()
      await until("everyone has left", () => open.every((c) => c.ws.readyState === WebSocket.CLOSED))
      await sleep(50)
    },
    /** As a new deployment does it */
    async end() { if (s.alive) { p.kill("SIGTERM"); await new Promise((r) => p.once("exit", r)) } },
    async stop() {
      await s.leave()
      await s.end()
      if (own) await rm(data, { recursive: true, force: true })
    },
    /** Only with `clock`: time jumps ahead, and whatever is due gets removed. */
    async advance(ms: number) {
      await new Promise((ok) => { p.once("message", ok); p.send({ ahead: ms }) })
      s.ahead += ms
      await sleep(250)
    },
    /** One JSON-RPC request with one or more messages */
    rpc: (body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) => fetch(url + "/mcp", {
      method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), signal,
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    }),
    /** A tool's answer, or its error as { error } */
    async tool(name: string, args: object = {}, headers: Record<string, string> = {}): Promise<any> {
      const r = await s.rpc(toolCall(1, name, args), headers), body: any = await r.json()
      if (!r.ok) return { status: r.status, error: body.error }
      const c = body.result.content[0]
      return body.result.isError ? { error: c.text } : c.type === "text" ? JSON.parse(c.text) : c
    },
    async create(start = "empty", headers: Record<string, string> = {}): Promise<string> {
      const r = await fetch(url + "/api/minis", { method: "POST", body: JSON.stringify({ start }), headers })
      if (r.status !== 201) throw new Error(`${r.status} ${await r.text()}`)
      return ((await r.json()) as { id: string }).id
    },
    open(mini: string, headers: Record<string, string> = {}) {
      const c = new Client(`${url.replace("http", "ws")}/live/${mini}`, headers)
      clients.push(c)
      return c
    },
    /** Connected and greeted */
    async join(mini: string, name = "Anna", headers: Record<string, string> = {}) {
      const c = s.open(mini, headers)
      await until("the connection opens", () => c.ws.readyState === WebSocket.OPEN)
      c.send({ t: "hello", secret: secretOf(name), name })
      await until("the welcome", () => c.of("welcome").length)
      return c
    },
    async file(mini: string) { return JSON.parse(await readFile(join(data, mini + ".json"), "utf8")) },
    async megabytes() {
      const kb = process.platform === "linux" ? Number(/VmRSS:\s+(\d+)/.exec(await readFile(`/proc/${p.pid}/status`, "utf8"))![1])
        : Number(execFileSync("ps", ["-o", "rss=", "-p", String(p.pid)], { encoding: "utf8" }))
      return kb / 1024
    },
    /** Open files, by name */
    async openFiles() {
      if (process.platform !== "linux") return execFileSync("lsof", ["-p", String(p.pid)], { encoding: "utf8" }).split("\n").filter((l) => l.includes("/dist/")).length
      return (await readdir(`/proc/${p.pid}/fd`)).length
    },
    /** The longest time the server did not answer while `f` ran, in ms */
    async blockedWhile(f: () => Promise<unknown>) {
      let worst = 0, on = true
      const watch = (async () => { while (on) { const t = performance.now(); await fetch(url + "/healthz").then((r) => r.text()); worst = Math.max(worst, performance.now() - t); await sleep(3) } })()
      try { await f() } finally { on = false; await watch }
      return worst
    },
  }
  return s
}
/** The image is built on the live server while it is busy: SLOW_MACHINE=4 gives everything that is measured four times as long. */
export const SLOW = Number(process.env.SLOW_MACHINE) || 1
/** The shortest of up to three tries: other work on this machine slows down one, our own code all of them. */
export async function quickest(enough: number, f: (n: number) => Promise<number>) {
  let best = Infinity
  for (let n = 0; n < 3 && best >= enough; n++) best = Math.min(best, await f(n))
  return best
}
export type TestServer = Awaited<ReturnType<typeof startServer>>
export const toolCall = (id: number, name: string, args: object = {}) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })

const KEYS = [..."abcdefghijklmnop"]
/** 16 colours all over the largest canvas: the most expensive drawing there is. */
export const dense = (seed = 1) => ({
  clear_first: true,
  colors: KEYS.slice(0, 12).map((key, i) => ({ key, hex: "#" + (0x101010 * (i + 1)).toString(16), height_mm: 1 + i * 0.2 })),
  rows: Array.from({ length: 64 }, (_, y) => Array.from({ length: 64 }, (_, x) => KEYS[(x * 7 + y * 13 + seed * (x ^ y)) % 12]).join("")),
})
/** Every pixel of the largest canvas in one colour */
export const all = (key: string) => ({ t: "px", cells: Array.from({ length: 4096 }, (_, i) => [i % 64, i >> 6, key]) })

let address = 0
/** A new visitor, whose limits are untouched */
export const visitor = () => ({ "x-forwarded-for": `198.51.100.${++address}` })

/** One server for all tests in a file. It must survive them without an error of its own. */
export function sharedServer(env: Record<string, string> = {}): TestServer {
  let s: TestServer | undefined
  before(async () => { s = await startServer({ TRUST_PROXY: "1", ...env }) })
  afterEach(() => s!.leave())
  after(async () => {
    const alive = s!.alive, errors = s!.log.join("").split("\n").filter((l) => /Error|failed/i.test(l) && !/EISDIR/.test(l))
    await s!.stop()
    assert.ok(alive, "the server is still running")
    assert.deepEqual(errors, [])
  })
  return new Proxy({} as TestServer, { get: (_, k) => s![k as keyof TestServer] })
}
