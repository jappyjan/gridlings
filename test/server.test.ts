// Limits on connections, links, names and files, and what people and agents are told.
import assert from "node:assert/strict"
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises"
import { connect } from "node:net"
import { join } from "node:path"
import { test } from "node:test"
import { CLOSED } from "../shared/protocol.ts"
import { sharedServer, SLOW, sleep, startServer, toolCall, until, visitor } from "./harness.ts"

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
  // And whoever leaves before the answer has even begun
  await Promise.all(Array.from({ length: 60 }, () => new Promise<void>((done) => {
    const c = connect(Number(new URL(s.url).port), "127.0.0.1", () => c.write("GET / HTTP/1.1\r\nhost: x\r\n\r\n", () => { c.resetAndDestroy(); done() }))
    c.on("error", () => done())
  })))
  await until("the files are closed", async () => (await s.openFiles()) <= before)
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
  // Agents get their English text and nothing else.
  for (const r of [await s.rpc(toolCall(1, "get_mini", { mini: wrong }), { ...me, "accept-language": "de" }), await fetch(s.url + "/mcp", { headers: visitor() })]) assert.deepEqual(Object.keys((await r.json()) as object), ["error"])
  assert.equal(await page(mini), 429)
  assert.notEqual(await page(mini, visitor()), 429)
})

test("agents: names are limited per mini and per visitor, and the agent is told", async () => {
  const mini = await s.create(), me = visitor(), c = await s.join(mini, "Anna", visitor()), other = visitor()
  // However often a page names its agent, it is one: that of the person there
  for (let i = 0; i < 40; i++) c.send({ t: "agent", name: `Helper ${i}` })
  await until("its latest name", () => c.of("people").at(-1)!.people.some((p) => p.name === "Helper 39"))
  assert.equal(c.of("people").at(-1)!.people.filter((p) => p.kind === "agent").length, 1)
  const named = []
  for (let i = 0; i < 25; i++) named.push(await s.tool("get_mini", { mini, agent_name: `Agent ${i}` }, other))
  assert.equal(named.filter((a) => /already 20 agents/.test(a.error)).length, 6)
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
  // With a second mini it is the visitor's own limit that counts
  const other = await s.create(), rest = Array.from({ length: 15 }, () => s.open(other, me))
  await until("an answer for each", () => rest.every((c) => c.closed || c.ws.readyState === 1))
  await until("the reason", () => rest.filter((c) => c.closed?.code === CLOSED.visitorFull).length === 5)
  for (const c of rest) c.ws.terminate()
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
  const heard = () => [...d.of("welcome")[0]!.entries, ...d.of("edit").map((m) => m.entry)]
  await until("the last edit", () => heard().some((e) => e.label === "Edit 899"))
  const seen = heard().map((e) => e.id)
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
  assert.ok(performance.now() - t < 500 * SLOW)
})
const raw = (path: string, method = "GET", headers = "", body = "") => new Promise<{ status: number }>((done) => {
  const c = connect(Number(new URL(s.url).port), "127.0.0.1", () => c.write(`${method} ${path} HTTP/1.1\r\nhost: x\r\nconnection: close\r\n${headers}\r\n${body}`))
  c.once("data", (d) => { done({ status: Number(String(d).split(" ")[1]) }); c.destroy() })
})

test("when saving fails, people and agents are told, and nothing is lost", async () => {
  const mini = await s.create(), me = visitor(), c = await s.join(mini, "Anna", me), block = join(s.data, mini + ".json.tmp")
  await mkdir(block)
  c.send({ t: "edit", mid: "1", ops: [{ t: "px", cells: [[1, 1, "k"]] }], label: "Draw" })
  await until("people are told", () => c.of("saving").at(-1)?.ok === false)
  assert.match((await s.tool("get_mini", { mini }, me)).warning, /cannot store/)
  assert.match((await s.tool("export_3mf", { mini }, me)).warning, /cannot store/)
  assert.match(((await (await s.rpc(toolCall(1, "see_picture", { mini }), me)).json()) as any).result.content[1].text, /cannot store/)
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

test("a visitor opening many minis at once does not get past the limit while they are looked up", async () => {
  const [a, b] = [await s.create(), await s.create()], me = visitor(), many = Array.from({ length: 68 }, (_, i) => s.open(i % 2 ? a! : b!, me))
  await until("an answer for each", () => many.every((c) => c.closed || c.ws.readyState === 1))
  await sleep(100)
  assert.equal(many.filter((c) => !c.closed).length, 60)
  for (const c of many) c.ws.terminate()
  await sleep(100)
})

test("limits on new minis, downloads and sizes", async () => {
  const me = visitor(), post = () => fetch(s.url + "/api/minis", { method: "POST", body: "{}", headers: me })
  let mini = ""
  for (let i = 0; i < 30; i++) { const r = await post(); assert.equal(r.status, 201); mini = ((await r.json()) as any).id }
  const no = await post()
  assert.equal(no.status, 429); assert.equal(no.headers.get("retry-after"), "120"); const why = (await no.json()) as any; assert.match(why.error, /too many new minis/i); assert.equal(why.say[0], "no.tooManyMinis")
  assert.match((await s.tool("create_mini", {}, me)).error, /too many new minis/i)
  await s.tool("draw_rows", { mini, rows: ["kk"], colors: [{ key: "k", hex: "#000000" }] }, me)
  const got = (await Promise.all(Array.from({ length: 45 }, () => fetch(`${s.url}/api/minis/${mini}/mini.3mf`, { headers: me })))).map((r) => r.status)
  assert.ok(got.includes(200) && got.includes(429))
  // Without a length in the header
  assert.equal((await raw("/mcp", "POST", "transfer-encoding: chunked\r\n", `40100\r\n${" ".repeat(0x40100)}`)).status, 413)
  const c = await s.join(mini, "Anna", visitor())
  c.ws.send("x".repeat(300_000))
  await until("the connection is closed", () => c.closed?.code === 1009)
  const tiny = await s.join(mini, "Ben", visitor())
  // In one packet, as 6,000 frames with one character each
  ;(tiny.ws as any)._socket.write(Buffer.from(Array(6000).fill([0x81, 0x81, 0, 0, 0, 0, 0x31]).flat()))
  await until("a flood of tiny messages is cut off", () => tiny.closed)
  // Nothing to listen to, so nobody can hold connections open with it
  assert.equal((await fetch(s.url + "/mcp", { headers: { ...me, accept: "text/event-stream" } })).status, 405)
})

test("create_mini leaves nothing behind when the agent's name is refused", async () => {
  const me = visitor(), minis = [await s.create(), await s.create()]
  await Promise.all(Array.from({ length: 30 }, (_, i) => s.tool("get_mini", { mini: minis[i % 2], agent_name: `N${i}` }, me)))
  // Only finished files: a mini that is being saved also has a .tmp for a moment
  const count = async () => (await readdir(s.data)).filter((f) => f.endsWith(".json")).length, had = await count()
  assert.match((await s.tool("create_mini", { agent_name: "Fresh" }, me)).error, /new agent names/)
  assert.equal(await count(), had)
})

test("only through Cloudflare, and the last edit before a restart", async () => {
  const cf = { "x-forwarded-for": "172.70.1.2", "cf-connecting-ip": "203.0.113.5" }
  const only = await startServer({ TRUST_PROXY: "cloudflare", CLOUDFLARE_ONLY: "1" })
  try {
    const mini = await only.create("empty", cf)
    for (const path of ["/", `/m/${mini}`, "/mcp"]) assert.equal((await fetch(only.url + path, { headers: visitor() })).status, 403)
    const no = only.open(mini, visitor())
    await until("an answer", () => no.closed)
    assert.equal(no.closed!.code, 403); assert.equal((await fetch(only.url + "/healthz")).status, 200)
    const c = await only.join(mini, "Anna", cf)
    // Many minis to save, and someone who does not stop drawing meanwhile
    for (let i = 0; i < 25; i++) { const id = await only.create("knight", cf); (await only.join(id, "Ben", cf)).send({ t: "edit", mid: "b", ops: [{ t: "px", cells: [[0, 0, "k"]] }], label: "Draw" }) }
    let i = 0
    const draw = setInterval(() => { if (c.ws.readyState === 1) c.send({ t: "edit", mid: `m${i}`, ops: [{ t: "px", cells: [[i % 16, (i / 16 | 0) % 24, "krwy"[(i++ / 384 | 0) % 4]]] }], label: "Draw" }) }, 2)
    try {
      await until("some edits", () => c.of("edit").length > 20)
      await only.end()
    } finally { clearInterval(draw) }
    const told = c.of("edit").at(-1)!.rev
    assert.ok((await only.file(mini)).rev >= told, "every confirmed edit is saved")
  } finally { await only.stop() }
})

test("a posted link has a preview with a picture at its full address", async () => {
  const mini = await s.create()
  for (const path of ["/", `/m/${mini}`]) {
    const html = await (await fetch(s.url + path, { headers: visitor() })).text()
    if (/pages are missing/.test(html)) return
    const picture = /property="og:image" content="([^"]+)"/.exec(html)?.[1]
    assert.equal(picture, `${s.url}/preview.png`)
    assert.doesNotMatch(html, /__ORIGIN__/)
    assert.equal((await fetch(picture!, { headers: visitor() })).headers.get("content-type"), "image/png")
  }
})
