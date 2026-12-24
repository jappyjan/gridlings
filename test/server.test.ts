// Limits on connections, links, names and files, and what people and agents are told.
import assert from "node:assert/strict"
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises"
import { connect } from "node:net"
import { join } from "node:path"
import { test } from "node:test"
import { CLOSED } from "../shared/protocol.ts"
import { sharedServer, sleep, startServer, toolCall, until, visitor } from "./harness.ts"

const s = sharedServer({ MAX_CONNECTIONS: "70" })

test("7: downloads that are broken off leave no files open", async (t) => {
  const assets = await Promise.all((await readdir("dist/assets").catch(() => [])).map(async (name) => ({ name, size: (await stat(join("dist/assets", name))).size })))
  const [largest] = assets.sort((x, y) => y.size - x.size)
  if (!largest) return t.skip("run pnpm build first")
  const before = await s.openFiles()
  await Promise.all(Array.from({ length: 60 }, () => new Promise<void>((done) => {
    const c = connect(Number(new URL(s.url).port), "127.0.0.1", () => c.write(`GET /assets/${largest.name} HTTP/1.1\r\nhost: x\r\n\r\n`))
    c.once("data", () => { c.destroy(); done() })
    c.on("error", () => done())
  })))
  await until("the files are closed", async () => (await s.openFiles()) <= before + 3)
})

test("8: wrong links share one limit on every way in, right ones do not count", async () => {
  const mini = await s.create(), me = visitor(), wrong = "brave-owl-zzzzzz"
  const page = (id: string, who = me) => fetch(`${s.url}/m/${id}`, { headers: who, redirect: "manual" }).then((r) => r.status)
  const file = (id: string) => fetch(`${s.url}/api/minis/${id}/mini.3mf`, { headers: me }).then((r) => r.status)
  const live = async (id: string) => { const c = s.open(id, me); await until("an answer", () => c.closed || c.ws.readyState === 1); return c.closed?.code ?? 101 }
  for (let i = 0; i < 50; i++) assert.notEqual(await page(mini), 429)
  for (let i = 0; i < 7; i++) {
    assert.equal(await page(wrong), 302); assert.equal(await file(wrong), 404); assert.equal(await live(wrong), 404)
    assert.match((await s.tool("get_mini", { mini: wrong }, me)).error, /No mini found/)
  }
  await page(wrong); await page("x")
  assert.equal(await page(wrong), 429); assert.equal(await file(wrong), 429); assert.equal(await live(wrong), 429)
  assert.equal((await s.tool("get_mini", { mini: wrong }, me)).status, 429)
  assert.equal(await page(mini), 429)
  assert.notEqual(await page(mini, visitor()), 429)
})

test("agents: names are limited per mini and per visitor, and the agent is told", async () => {
  const mini = await s.create(), me = visitor(), c = await s.join(mini, "Anna", visitor())
  for (let i = 0; i < 40; i++) c.send({ t: "agent", name: `Agent ${i}` })
  await until("a refusal", () => c.of("refused").length === 20)
  assert.match(c.of("refused")[0]!.reason, /already 20 agents/)
  assert.equal(c.of("people").at(-1)!.people.filter((p) => p.kind === "agent").length, 20)
  assert.match((await s.tool("get_mini", { mini, agent_name: "One more" }, me)).error, /already 20 agents/)
  assert.ok((await s.tool("get_mini", { mini, agent_name: "agent 3" }, me)).rows, "a known one may go on")
  const second = await s.create(), third = await s.create()
  const answers = await Promise.all(Array.from({ length: 32 }, (_, i) => s.tool("wait_for_changes", { mini: i % 2 ? second : third, since_rev: 0, agent_name: `B${i}` }, me)))
  assert.equal(answers.filter((a) => /new agent names/.test(a.error)).length, 32 - 30)
})

test("waiting agents are limited, and make room when they leave", async () => {
  const mini = await s.create(), me = visitor(), { rev } = await s.tool("get_mini", { mini }, me), gone = new AbortController()
  const waits = Array.from({ length: 5 }, (_, i) => s.rpc(toolCall(i, "wait_for_changes", { mini, since_rev: rev, seconds: 50 }), me, gone.signal).catch(() => {}))
  await sleep(200)
  assert.match((await s.tool("wait_for_changes", { mini, since_rev: rev, seconds: 1 }, me)).error, /already waiting/)
  gone.abort()
  await Promise.all(waits)
  await until("a place is free", async () => (await s.tool("wait_for_changes", { mini, since_rev: rev, seconds: 1 }, me)).changed === false)
})

test("connections: slots are taken before anything else and always come back", async () => {
  const mini = await s.create(), me = visitor()
  const many = Array.from({ length: 65 }, () => s.open(mini, me))
  await until("every connection has an answer", () => many.every((c) => c.closed || c.ws.readyState === 1))
  await sleep(100)
  const count = (code: number) => many.filter((c) => c.closed?.code === code).length
  assert.equal(many.filter((c) => !c.closed).length, 50, JSON.stringify(many.map((c) => c.closed)))
  assert.equal(count(CLOSED.roomFull) + count(CLOSED.visitorFull), 15)
  assert.ok(many.filter((c) => c.closed).every((c) => c.closed!.reason.length > 20))
  for (const c of many) c.ws.terminate()
  await sleep(100)
  for (let i = 0; i < 80; i++) { // broken handshakes
    const c = connect(Number(new URL(s.url).port), "127.0.0.1", () => c.write(`GET /live/${mini} HTTP/1.1\r\nhost: x\r\nconnection: upgrade\r\nupgrade: websocket\r\nx-forwarded-for: ${me["x-forwarded-for"]}\r\n\r\n`))
    c.on("error", () => {})
    if (i % 2) c.on("connect", () => c.destroy())
    c.resume()
  }
  await sleep(300)
  const again = Array.from({ length: 50 }, () => s.open(mini, me))
  await until("all are free again", () => again.every((c) => c.ws.readyState === 1))
  // The whole server is full at 70
  const second = await s.create(), more = Array.from({ length: 25 }, () => s.open(second, visitor()))
  await until("an answer for each", () => more.every((c) => c.closed || c.ws.readyState === 1))
  await until("the reason", () => more.filter((c) => c.closed?.code === CLOSED.serverFull).length >= 5)
  for (const c of [...again, ...more]) c.ws.terminate()
  await sleep(100)
})

test("a large set of offline edits arrives completely, also when the page closes right after", async () => {
  const mini = await s.create(), c = await s.join(mini, "Anna", visitor())
  for (let i = 0; i < 900; i++) c.send({ t: "edit", mid: `m${i}`, ops: [{ t: "px", cells: [[i % 16, i % 24, "kwry"[(i / 48 | 0) % 4]]] }], label: `Edit ${i}` })
  c.ws.close()
  const d = await s.join(mini, "Ben", visitor())
  await until("the last edit", () => d.of("edit").some((m) => m.entry.label === "Edit 899"))
  const seen = [...d.of("welcome")[0]!.entries, ...d.of("edit").map((m) => m.entry)].map((e) => e.id)
  assert.equal(Math.max(...seen), 900)
})

test("nonsense is answered or ignored, never passed on", async () => {
  const mini = await s.create(), me = visitor(), c = await s.join(mini, "Anna", me), other = await s.join(mini, "Ben", visitor())
  const px = [{ t: "px", cells: [[1, 1, "k"]], junk: "j".repeat(1000) }]
  c.send(null, 1, "x", [], {}, { t: "edit" }, { t: "edit", ops: px, mid: "x".repeat(65) }, { t: "edit", ops: px, stroke: "x".repeat(1e5) }, { t: "edit", ops: px, stroke: {} }, { t: "undo", entry: {} },
    { t: "undo", entry: 999, undone: true, mid: "old" }, { t: "cursor", at: ["a", {}] }, { t: "cursor", at: [1, 2, 3] }, { t: "agent", name: { length: 1e9 } }, { t: "hello", name: ["x"] }, { t: "edit", ops: px, label: { a: 1 }, mid: "ok" })
  c.ws.send("{"); c.ws.send(Buffer.from([255, 0, 1]))
  await until("the good one", () => other.of("edit").length === 1)
  assert.deepEqual(other.of("edit")[0]!.ops, [{ t: "px", cells: [[1, 1, "k"]] }])
  assert.equal(c.of("refused").find((m) => m.mid === "old")!.gone, 999)
  for (let i = 0; i < 200; i++) c.send({ t: "cursor", at: [i, i] })
  await until("the last position", () => other.of("cursor").at(-1)?.at?.[0] === 199)
  assert.ok(other.of("cursor").length < 20)

  for (const path of ["/%", "/%E0%A4%A", "/m/%ff", "//", "/%00", "/..%2f..%2fpackage.json"]) assert.ok([400, 404].includes((await raw(path)).status), path)
  assert.equal((await fetch(s.url + "/api/minis", { method: "POST", body: "x".repeat(10_000), headers: me })).status, 413)
  assert.equal((await fetch(s.url + "/api/minis", { method: "POST", body: "null", headers: me })).status, 201)
  assert.match((await s.tool("x".repeat(5000), {}, me)).error, /^There is no such tool.{0,200}$/)
  assert.match((await s.tool("create_mini", { start_from: "constructor" }, me)).error, /start_from must be one of/)
  const t = performance.now()
  assert.match((await s.tool("get_mini", { mini: "a".repeat(200_000) }, me)).error, /at most 300/)
  assert.ok(performance.now() - t < 500)
})
const raw = (path: string) => new Promise<{ status: number }>((done) => {
  const c = connect(Number(new URL(s.url).port), "127.0.0.1", () => c.write(`GET ${path} HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n`))
  c.once("data", (d) => { done({ status: Number(String(d).split(" ")[1]) }); c.destroy() })
})

test("when saving fails, people and agents are told, and nothing is lost", async () => {
  const mini = await s.create(), me = visitor(), c = await s.join(mini, "Anna", me), block = join(s.data, mini + ".json.tmp")
  await mkdir(block)
  c.send({ t: "edit", mid: "1", ops: [{ t: "px", cells: [[1, 1, "k"]] }], label: "Draw" })
  await until("people are told", () => c.of("saving").at(-1)?.ok === false)
  assert.match((await s.tool("get_mini", { mini }, me)).warning, /cannot store/)
  assert.equal((await s.join(mini, "Ben", visitor())).of("welcome")[0]!.unsaved, true)
  await rm(block, { recursive: true })
  await until("the message is taken back", () => c.of("saving").at(-1)?.ok === true)
  assert.equal((await s.tool("get_mini", { mini }, me)).warning, undefined)
  assert.equal((await s.file(mini)).doc.cells[17], "k")
})

test("full storage, a damaged file, and today's settings", async () => {
  const full = await startServer({ MAX_STORAGE_MB: "0.02" })
  try {
    const mini = await full.create("knight")
    for (let i = 0; i < 5; i++) await full.create().catch(() => {})
    const r = await fetch(full.url + "/api/minis", { method: "POST", body: "{}" })
    assert.equal(r.status, 507); assert.match(((await r.json()) as any).error, /no space for new minis/)
    assert.match((await full.tool("create_mini")).error, /no space for new minis/)
    assert.ok((await full.tool("draw_shapes", { mini, shapes: [{ shape: "pixel", key: "k", x: 0, y: 0 }] })).rows)
    assert.equal((await fetch(`${full.url}/api/minis/${mini}/mini.3mf`)).status, 200)
    await writeFile(join(full.data, "brave-owl-bbbbbb.json"), "{")
    for (let i = 0; i < 3; i++) assert.match((await full.tool("get_mini", { mini: "brave-owl-bbbbbb" })).error, /damaged/)
    const c = full.open("brave-owl-bbbbbb")
    await until("the page hears why", () => c.closed?.code === CLOSED.damaged)
    assert.equal(full.log.join("").match(/is damaged/g)!.length, 1)
  } finally { await full.stop() }
})
