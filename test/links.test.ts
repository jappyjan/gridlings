// The link for looking and the link for drawing: what each allows, what a viewer can find out, and
// what happens when the owner replaces one.
import assert from "node:assert/strict"
import { readdir, readFile, rm, writeFile } from "node:fs/promises"
import { connect } from "node:net"
import { join } from "node:path"
import { test } from "node:test"
import { strFromU8, unzipSync } from "fflate"
import { CLOSED } from "../shared/protocol.ts"
import { english } from "../shared/say.ts"
import { STARTERS } from "../shared/starters.ts"
import { Refusal } from "../server/limits.ts"
import { codeIn, isId, isView, newEditLink, newViewLink, REPLACED, VIEW_ONLY } from "../server/links.ts"
import { person, Rooms } from "../server/rooms.ts"
import { Storage } from "../server/storage.ts"
import { secretOf, SLOW, sleep, startServer, tempDir, until, visitor, type Client, type TestServer } from "./harness.ts"
import { Browser, withServer } from "./visit.ts"

const px = (x: number, key = "r", more: object = {}) => ({ t: "edit", mid: `p${x}${key}-${Math.random()}`, ops: [{ t: "px", cells: [[x, 0, key]] }], label: "Draw", ...more })
const viewOf = (c: Client) => c.of("welcome")[0]!.view!
/** What a page hears that may only look */
const heard = (c: Client, t: string): any[] => c.heard.filter((m) => (m.t as string) === t)
async function look(s: TestServer, view: string, who = visitor(), name = "Vera") {
  const c = s.open(view, who)
  await until("the connection opens", () => c.ws.readyState === 1)
  c.send({ t: "hello", name })
  await until("the drawing", () => heard(c, "show").length)
  return c
}

/** Every tool that changes something, with what it needs. A new one without an entry fails the test. */
const CHANGES: Record<string, object> = {
  draw_rows: { rows: ["rrr"] }, draw_shapes: { shapes: [{ shape: "pixel", key: "r", x: 1, y: 1 }] },
  set_colors: { colors: [{ key: "r", hex: "#123456" }] }, set_mini: { name: "Taken over" }, undo: {},
}

test("with a view-only link nothing can be changed, whichever way it is tried", () => withServer(async (s) => {
  const anna = await new Browser(s).signIn(101), eve = new Browser(s), loose = await eve.create("knight"), owned = await anna.create("knight")
  assert.ok(loose.keep)
  for (const mini of [loose.id, owned.id]) {
    const c = await s.join(mini, "Anna"), view = viewOf(c)
    assert.ok(isView(view))
    c.send(px(0), px(1, "k"))
    await until("two edits", () => c.of("edit").length === 2)
    const entry = c.of("edit")[0]!.entry.id
    c.send({ t: "undo", entry, undone: true }); await until("undone", () => c.of("edit").length === 3)
    c.send({ t: "versions" }); await until("the versions", () => c.of("versions").length)
    const shot = c.of("versions")[0]!.list[0]!.id, v = await look(s, view)
    await until("the count", () => c.of("here").at(-1)?.watching === 1)
    const before = c.heard.length, was = await (await s.join(mini, "Anna")).of("welcome")[0]!
    const tries = [
      px(5), px(5, "r", { agent: "Claude" }), { t: "undo", entry, undone: false }, { t: "undo", entry: entry + 1, undone: true },
      { t: "agent", name: "Claude" }, { t: "cursor", at: [1, 1] }, { t: "versions" }, { t: "version", ids: [shot] }, { t: "restore", id: shot }, { t: "something-new" },
    ]
    v.send(...tries)
    await until("an answer to each", () => heard(v, "refused").length === tries.length)
    assert.ok(heard(v, "refused").every((m) => m.reason === english(VIEW_ONLY)))
    // Saying hello like an editor does not make one
    v.send({ t: "hello", secret: secretOf("Anna"), name: "Anna" }, px(6))
    await until("refused again", () => heard(v, "refused").length === tries.length + 1)
    assert.equal(v.closed, undefined, "it goes on looking")

    const { result: { tools } } = await (await s.rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, visitor())).json() as any
    const changing = tools.filter((t: any) => !t.annotations.readOnlyHint && t.inputSchema.properties.mini)
    assert.deepEqual(changing.map((t: any) => t.name).sort(), Object.keys(CHANGES).sort())
    for (const t of changing) for (const link of [view, `${s.url}/v/${view}`])
      assert.equal((await s.tool(t.name, { mini: link, agent_name: "Claude", ...CHANGES[t.name] }, visitor())).error, english(VIEW_ONLY), t.name)

    // Also not by the owner, or by whoever could keep it, through this link
    for (const who of [anna, eve]) for (const [method, path, body] of [
      ["POST", `/api/minis/${view}/links`, { replace: "edit" }], ["POST", `/api/minis/${view}/links`, { replace: "view" }], ["POST", `/api/minis/${view}/claim`, { secret: loose.keep }],
      ["PATCH", `/api/gallery/${view}`, { name: "Taken over" }], ["DELETE", `/api/gallery/${view}`, undefined],
    ] as const) {
      const r = await who.go(method, path, body)
      assert.equal(r.status, who === anna ? 403 : 401, `${method} ${path}`)
      if (who === anna) assert.equal(r.body.error, english(VIEW_ONLY))
    }
    assert.deepEqual((await anna.go("GET", `/api/minis/${view}`)).body, { life: null, mine: false })

    await sleep(100)
    const now = await (await s.join(mini, "Anna")).of("welcome")[0]!
    for (const k of ["doc", "rev", "entries", "people", "view"] as const) assert.deepEqual(now[k], was[k], k)
    assert.deepEqual(c.heard.slice(before).filter((m) => !["here", "people"].includes(m.t)), [], "the others noticed nothing")
    assert.equal((await anna.go("GET", `/m/${mini}`)).status, 200)
  }
  assert.equal((await anna.gallery()).length, 1)
}))

test("a viewer finds out nothing about people, history or the edit link", () => withServer(async (s) => {
  const owner = await new Browser(s).signIn(101), { id } = await owner.create("knight"), account = (await owner.go("GET", "/api/site")).body.account.id
  const c = await s.join(id, "Quillfeather"), view = viewOf(c), v = await look(s, view), me = c.of("welcome")[0]!, all: string[] = []
  const collect = async (r: Response) => {
    all.push(JSON.stringify([...r.headers]))
    const body = new Uint8Array(await r.arrayBuffer())
    if (body[0] === 0x50 && body[1] === 0x4b) for (const [name, data] of Object.entries(unzipSync(body))) all.push(name, strFromU8(data))
    else all.push(strFromU8(body))
  }
  const wait = s.rpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "wait_for_changes", arguments: { mini: view, since_rev: 1, seconds: 10 } } }, visitor())
  c.send({ t: "agent", name: "Zanzibar" }, { t: "cursor", at: [2, 2] })
  c.send(px(0, "r", { label: "Labelfirst", stroke: "strokefirst", mid: "midfirst" }), px(1, "r", { label: "Labelsecond", stroke: "strokefirst", mid: "midsecond", agent: "Zanzibar" }))
  await s.tool("draw_rows", { mini: id, agent_name: "Wolfgang", rows: ["kkk"] }, visitor())
  await until("three edits", () => c.of("edit").length === 3)
  const entry = c.of("edit")[0]!.entry.id
  c.send({ t: "undo", entry, undone: true, mid: "midthird" }, { t: "undo", entry, undone: false }, { t: "versions" })
  await until("the versions", () => c.of("versions").length)
  c.send({ t: "restore", id: c.of("versions")[0]!.list[0]!.id })
  await until("restored", () => c.of("edit").length === 6)
  await until("the viewer saw all of it", () => heard(v, "change").length === 6)
  const read = async () => {
    await collect(await wait)
    for (const path of [`/v/${view}`, `/m/${view}`, `/api/minis/${view}`, `/api/minis?ids=${view}`, `/api/minis/${view}/mini.3mf`, `/api/minis/${view}/mini.3mf?orca=a1mini`, `/api/minis/${view}/nothing`])
      await collect(await fetch(s.url + path, { redirect: "manual", headers: visitor() }))
    for (const name of ["get_mini", "see_picture", "wait_for_changes", "export_3mf", ...Object.keys(CHANGES)])
      await collect(await s.rpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { mini: view, agent_name: "Lurker", ...CHANGES[name], ...(name === "wait_for_changes" && { since_rev: 1 }) } } }, visitor()))
  }
  v.send(px(5), { t: "versions" }, { t: "restore", id: 1 })
  await read()
  const { edit } = (await owner.go("POST", `/api/minis/${id}/links`, { replace: "edit" })).body
  assert.ok(isId(edit))
  await collect(await fetch(`${s.url}/v/${view}`)); await collect(await fetch(`${s.url}/api/minis/${view}/mini.3mf`))
  const d = await s.join(edit, "Quillfeather"); d.send(px(7, "k"), px(7, "y")); await until("one more change", () => heard(v, "change").length >= 7)
  await owner.go("DELETE", `/api/gallery/${edit}`)
  await until("the viewer is told that it is gone", () => v.closed)
  all.push(JSON.stringify(v.heard), JSON.stringify(v.closed)); await collect(await fetch(`${s.url}/v/${view}`)); await collect(await fetch(`${s.url}/api/minis/${view}/mini.3mf`))
  const seen = all.join("\n")
  assert.ok(seen.length > 100_000 && seen.includes(view), "there was something to look through")
  const secret = {
    "the edit link": id, "its code": id.split("-")[2]!, "the new edit link": edit, "its secret": secretOf("Quillfeather"), "the public id": me.you.id.split(":")[1]!, account,
    name: "Quillfeather", "page agent": "Zanzibar", "MCP agent": "Wolfgang", label: "Labelfirst", "other label": "Labelsecond", stroke: "strokefirst", mid: "midfirst", "undo mid": "midthird", restored: "Restored the", owner: "octo-anna", mine: "Lurker",
  }
  for (const [what, text] of Object.entries(secret)) assert.ok(!seen.toLowerCase().includes(text.toLowerCase()), what)
}))

test("a viewer sees changes live, gets the same file, and is only a number to the others", () => withServer(async (s) => {
  const mini = await s.create("knight"), c = await s.join(mini), view = viewOf(c), v = await look(s, view), second = await look(s, view, visitor(), "Xanthippe")
  assert.deepEqual(heard(v, "show")[0].doc, c.of("welcome")[0]!.doc)
  await until("both are told", () => [c, v].every((x) => heard(x, "here").at(-1)?.watching === 2 && heard(x, "here").at(-1).drawing === 1))
  c.send(px(3)); await until("the change", () => heard(v, "change").length === 1)
  assert.deepEqual(heard(v, "change")[0], { t: "change", rev: 2, ops: [{ t: "px", cells: [[3, 0, "r"]] }] })
  for (const orca of ["", "?orca=a1mini"]) {
    const [a, b] = await Promise.all([mini, view].map(async (l) => Buffer.from(await (await fetch(`${s.url}/api/minis/${l}/mini.3mf${orca}`)).arrayBuffer())))
    assert.ok(a!.length > 1000 && a!.equals(b!), orca)
  }
  const page = await fetch(`${s.url}/v/${view}`), draw = await fetch(`${s.url}/m/${mini}`)
  for (const h of ["x-robots-tag", "referrer-policy", "cache-control"]) assert.equal(page.headers.get(h), draw.headers.get(h), h)
  assert.match((await page.text()) + page.headers.get("x-robots-tag"), /noindex/)

  // An agent with that link looks, and nobody sees it
  const m = await s.tool("get_mini", { mini: `${s.url}/v/${view}`, agent_name: "Watcher" })
  assert.match(m.access, /view-only/); assert.equal(m.view_link, `${s.url}/v/${view}`)
  for (const k of ["link", "people", "recent_changes", "staying", "keep_link", "warning"]) assert.equal(k in m, false, k)
  assert.ok(m.rows.length); assert.ok((await s.tool("export_3mf", { mini: view })).file.includes(view)); assert.equal((await s.tool("see_picture", { mini: view })).mimeType, "image/png")
  const waiting = s.tool("wait_for_changes", { mini: view, since_rev: m.rev, seconds: 10 }); await sleep(100 * SLOW)
  c.send(px(4)); assert.equal((await waiting).changed, true)
  assert.deepEqual(c.of("people").at(-1)!.people.map((p) => p.name), ["Anna"])
  assert.ok(![c, v].some((x) => JSON.stringify(x.heard).includes("Xanthippe")), "her name reaches nobody but the author")
  second.ws.close(); await until("one less", () => c.of("here").at(-1)?.watching === 1)

  // With the edit link both are given, and what each is for
  const e = await s.tool("get_mini", { mini, agent_name: "Claude" }), n = await s.tool("create_mini", {})
  assert.equal(e.link, `${s.url}/m/${mini}`); assert.equal(e.view_link, `${s.url}/v/${view}`)
  assert.ok(n.link.includes("/m/") && isView(n.view_link.split("/v/")[1]))

  // Wrong turns
  const go = (path: string) => fetch(s.url + path, { redirect: "manual" })
  const r = await go(`/m/${view}`); assert.equal(r.status, 302); assert.equal(r.headers.get("location"), `/v/${view}`)
  assert.equal((await go(`/v/${mini}`)).status, (await go(`/v/${newViewLink()}`)).status)
  assert.notEqual((await go(`/v/${mini}`)).status, 200)
}))

test("wrong view-only links are guessed as slowly as others", () => withServer(async (s) => {
  const me = visitor(), codes: number[] = []
  for (let i = 0; i < 80; i++) codes.push((await fetch(`${s.url}/v/${newViewLink()}`, { redirect: "manual", headers: me })).status)
  assert.equal(codes.at(-1), 429)
  // Every other way in counts as well
  const live = async (who: Record<string, string>) => { const c = s.open(newViewLink(), who); await until("an answer", () => c.closed); return c.closed!.code }
  const file = async (who: Record<string, string>) => (await fetch(`${s.url}/api/minis/${newViewLink()}/mini.3mf`, { headers: who })).status
  const agent = async (who: Record<string, string>) => (await s.tool("get_mini", { mini: newViewLink() }, who)).status
  for (const way of [live, file, agent]) {
    const who = visitor(), seen: unknown[] = []
    for (let i = 0; i < 40; i++) seen.push(await way(who))
    assert.notEqual(seen[0], 429); assert.equal(seen.at(-1), 429, way.name)
  }
}))

test("viewers cannot keep people out who draw", () => withServer(async (s) => {
  const mini = await s.create(), c = await s.join(mini), view = viewOf(c)
  const many = Array.from({ length: 45 }, () => s.open(view, visitor()))
  await until("everyone has an answer", () => many.every((v) => v.closed || v.ws.readyState === 1))
  await until("five are refused", () => many.filter((v) => v.closed).length === 5)
  for (const v of many) if (!v.closed) v.send({ t: "hello", name: "Vera" })
  const full = many.find((v) => v.closed)!.closed!
  for (const v of many) if (v.closed) assert.deepEqual(v.of("closing").map((m) => m.say), [["live.many"]])
  assert.equal(full.code, CLOSED.roomFull); assert.ok(!full.reason.includes(mini))
  for (let i = 0; i < 5; i++) await s.join(mini, `Ben ${i}`, visitor())
  await until("the numbers", () => c.of("here").at(-1)?.watching === 40 && c.of("here").at(-1)?.drawing === 6)
  assert.ok(c.of("here").length <= 5, "not one message per viewer")
}))

test("one visitor cannot take all places for looking", () => withServer(async (s) => {
  const mini = await s.create(), view = viewOf(await s.join(mini)), eve = visitor()
  // Hanging up before the answer costs nothing
  const { port } = new URL(s.url)
  await Promise.all(Array.from({ length: 60 }, () => new Promise<void>((done) => {
    const c = connect(Number(port), "127.0.0.1", () => c.write(`GET /live/${view} HTTP/1.1\r\nhost: 127.0.0.1:${port}\r\nupgrade: websocket\r\nconnection: upgrade\r\nsec-websocket-version: 13\r\nsec-websocket-key: AAAAAAAAAAAAAAAAAAAAAA==\r\nx-forwarded-for: 198.51.100.250\r\n\r\n`, () => { c.resetAndDestroy(); done() }))
    c.on("error", () => done())
  })))
  await look(s, view, { "x-forwarded-for": "198.51.100.250" }).then((c) => c.ws.close())
  const many = Array.from({ length: 40 }, () => s.open(view, eve))
  await until("half are refused", () => many.filter((v) => v.closed).length === 20 && many.every((v) => v.closed || v.ws.readyState === 1))
  assert.match(many.find((v) => v.closed)!.closed!.reason, /from your address/)
  await look(s, view)
  many.find((v) => !v.closed)!.ws.close()
  await until("a place is free again", async () => { const c = s.open(view, eve); await until("an answer", () => c.closed || c.ws.readyState === 1); return !c.closed })
}))

test("looking does not keep a mini that nobody owns", () => withServer(async (s) => {
  const mini = await s.create("knight"), c = await s.join(mini), view = viewOf(c)
  c.ws.close()
  const v = await look(s, view)
  await s.advance(24.1 * 3_600_000)
  await until("it goes, although somebody looks", () => v.closed)
  assert.equal(v.closed!.code, CLOSED.removed)
  assert.deepEqual((await readdir(s.data)).filter((f) => f.startsWith(mini) || f.startsWith(view)), [])
  assert.equal((await fetch(`${s.url}/v/${view}`)).status, 410)
}))

test("only the owner replaces a link, and the old one stops everywhere at once", () => withServer(async (s) => {
  const anna = await new Browser(s).signIn(101), ben = await new Browser(s).signIn(102), nobody = new Browser(s), { id } = await anna.create("knight")
  const c = await s.join(id), view = viewOf(c), replace = (who: Browser, link: string, which: unknown) => who.go("POST", `/api/minis/${link}/links`, { replace: which })
  c.send(px(0)); await until("an edit", () => c.of("edit").length)
  assert.equal((await replace(ben, id, "edit")).status, 403); assert.equal((await replace(nobody, id, "edit")).status, 401); assert.equal((await replace(ben, view, "edit")).status, 403)
  assert.equal((await replace(anna, id, "both")).status, 400)
  assert.equal((await anna.go("POST", `/api/minis/${id}/links`, { replace: "edit" }, { origin: "https://evil.example" })).status, 403)
  const loose = await nobody.create()
  assert.equal((await replace(anna, loose.id, "edit")).status, 403, "nobody owns it")
  assert.equal((await fetch(`${s.url}/m/${id}`)).status, 200)

  const v = await look(s, view), other = await s.join(id, "Ben", visitor()), waiting = s.tool("wait_for_changes", { mini: id, since_rev: 2, seconds: 20, agent_name: "Waiter" }, visitor())
  await until("the agent waits", () => c.of("people").at(-1)?.people.some((p) => p.name === "Waiter"))
  // This one does not hang up when it is told to
  const deaf = await s.join(id, "Deaf", visitor()); (deaf.ws as any)._receiver.removeAllListeners("conclude")
  const { body } = await replace(anna, id, "edit"), next = body.edit
  assert.ok(isId(next) && next !== id && next.length > 22); assert.equal(body.view, view)
  other.send(px(9, "k"), { t: "undo", entry: 1, undone: true }); deaf.send(px(8, "k"), { t: "undo", entry: 1, undone: true })
  await until("both have to leave", () => c.closed && other.closed)
  assert.deepEqual(c.closed, { code: CLOSED.replaced, reason: english(REPLACED) }); assert.deepEqual(c.of("closing").map((m) => m.say), [REPLACED], "as a code too, for every language")
  assert.equal((await waiting).error, english(REPLACED))
  for (const x of [c, other, v]) assert.ok(!JSON.stringify(x.heard).includes(next), "nobody is told the new link")

  // The old one, on every way
  const late = s.open(id, visitor()); await until("no answer", () => late.closed); assert.ok(late.closed!.code >= 400)
  for (const path of [`/api/minis/${id}`, `/api/minis/${id}/mini.3mf`]) assert.equal((await fetch(s.url + path)).status, 404, path)
  assert.notEqual((await fetch(`${s.url}/m/${id}`, { redirect: "manual" })).status, 200)
  for (const name of ["get_mini", "undo", "see_picture", "export_3mf"]) assert.match((await s.tool(name, { mini: id }, visitor())).error, /No mini found/, name)
  assert.equal((await replace(anna, id, "edit")).status, 404); assert.equal((await anna.go("DELETE", `/api/gallery/${id}`)).status, 404)
  // Everything else is as it was
  const d = await s.join(next), w = d.of("welcome")[0]!
  assert.equal(w.rev, 2); assert.equal(w.entries.length, 1); assert.equal(w.view, view); assert.equal(w.you.id, c.of("welcome")[0]!.you.id, "Anna is still Anna")
  d.send({ t: "versions" }); await until("the versions", () => d.of("versions").length); assert.equal(d.of("versions")[0]!.list.length, 1)
  d.send(px(4)); await until("the viewer goes on", () => heard(v, "change").length === 1)
  assert.deepEqual((await anna.gallery()).map((m) => m.id), [next])
  assert.equal((await anna.life(next)).mine, true)

  // The other link, on its own
  const again = (await replace(anna, next, "view")).body
  assert.equal(again.edit, next); assert.ok(isView(again.view) && again.view !== view)
  await until("the viewer has to leave", () => v.closed); assert.deepEqual(v.closed, { code: CLOSED.replaced, reason: english(REPLACED) })
  assert.notEqual((await fetch(`${s.url}/v/${view}`, { redirect: "manual" })).status, 200)
  assert.equal(d.closed, undefined); assert.deepEqual(d.of("links").at(-1), { t: "links", view: again.view })
  assert.ok(await look(s, again.view))
  // And gone is gone, for all of them
  await anna.go("DELETE", `/api/gallery/${next}`)
  for (const path of [`/m/${next}`, `/v/${again.view}`]) assert.equal((await fetch(s.url + path)).status, 410, path)
  assert.deepEqual((await readdir(s.data)).filter((f) => [id, next, view, again.view].some((l) => f.startsWith(l))), [])
}))

test("without its list of links, a mini stays shut instead of opening with a replaced one", async () => {
  const dir = await tempDir(), real = console.error
  console.error = () => {}
  try {
    for (const spoil of [(f: string) => writeFile(f, "{"), (f: string) => rm(f)]) {
      const first = new Rooms(new Storage(dir, 1e9)), { id } = await first.create(STARTERS.knight!), { edit, view } = await first.replaceLink(id, "edit", id, () => true)
      await assert.rejects(first.replaceLink(id, "edit", id, () => true), new RegExp(english(REPLACED)), "the second of two at the same time")
      const file = join(dir, id + ".links"), was = await readFile(file)
      await spoil(file)
      const rooms = new Rooms(new Storage(dir, 1e9))
      for (const l of [id, edit, view!]) assert.equal(await rooms.enter(l).catch((e) => { assert.ok(e instanceof Refusal); return null }), null, l)
      await assert.rejects(rooms.access(id), /links of this mini are damaged/, "so its owner can still delete it")
      await writeFile(file, was)
      assert.equal((await rooms.enter(edit))!.role, "edit"); assert.equal(await rooms.enter(id), null)
      // From a backup made before the link was replaced
      await writeFile(file, JSON.stringify({ edit: id, view }))
      const old = new Rooms(new Storage(dir, 1e9)); assert.equal((await old.enter(id))!.role, "edit"); assert.equal(await old.enter(edit), null)
    }
    // One that could not be replaced leaves nothing behind
    const storage = new Storage(dir, 1e9), rooms = new Rooms(storage), { id } = await rooms.create(STARTERS.knight!), before = (await readdir(dir)).sort(), write = storage.write
    storage.write = async (name, make) => { if (name.endsWith(".links")) throw new Error("ENOSPC"); return write.call(storage, name, make) }
    await assert.rejects(rooms.replaceLink(id, "edit", id, () => true), /could not be stored/)
    assert.deepEqual((await readdir(dir)).sort(), before)
  } finally { console.error = real; await rm(dir, { recursive: true, force: true }) }
})

test("a mini with damaged links does not hide what is known about the others", async () => {
  const s = await startServer({ TRUST_PROXY: "1" })
  try {
    const good = await s.create(), bad = await s.create()
    await writeFile(join(s.data, bad + ".links"), "{")
    const r = await fetch(`${s.url}/api/minis?ids=${good},${bad}`)
    assert.equal(r.status, 200); assert.ok(good in ((await r.json()) as object))
  } finally { await s.stop() }
})

test("a crash at any moment while a link is replaced leaves exactly one that works", async () => {
  const dir = await tempDir(), real = console.error
  console.error = () => {}
  try {
    for (const role of ["edit", "view"] as const) for (let step = 0, done = false; !done; step++) {
      let storage = new Storage(dir, 1e9), rooms = new Rooms(storage)
      const made = await rooms.create(STARTERS.knight!), { id } = made, before = made.links, by = person("human:a", "Anna", "human")
      made.edit(by, [{ t: "px", cells: [[0, 0, "r"]] }], "Dot"); await rooms.saveAll()
      // From this step on the disk does nothing any more: the machine is off.
      let n = 0, off = false
      const write = storage.write, remove = storage.remove, dead = () => { if (n++ >= step) off = true; if (off) throw new Error("off") }
      storage.write = async (...a) => { dead(); return write.apply(storage, a) }
      storage.remove = async (...a) => { dead(); return remove.apply(storage, a) }
      const answer = await rooms.replaceLink(id, role, id, () => true).catch((e) => { assert.ok(e instanceof Refusal); return null })
      done = !off
      // Whatever is on the disk now, a new server starts with it.
      rooms = new Rooms(storage = new Storage(dir, 1e9))
      const mine = (await readdir(dir)).filter((f) => /\.link$/.test(f)).map((f) => f.slice(0, -5)), working: string[] = []
      for (const l of new Set([id, before.edit, before.view!, ...mine])) { const e = await rooms.enter(l); if (e?.room.id === id && e.role === role) working.push(l) }
      assert.equal(working.length, 1, `${role}, step ${step}: ${working}`)
      if (answer) assert.equal(working[0], answer[role])
      const other = role === "edit" ? "view" : "edit"
      assert.equal((await rooms.enter(before[other]!))!.role, other, "the other link is untouched")
      const room = (await rooms.get(id))!
      assert.equal(room.entries.length, 1); assert.equal(room.doc.cells[0], "r"); assert.equal(room.snapshots.list.length, 1)
      assert.ok(step < 10)
    }
  } finally { console.error = real; await rm(dir, { recursive: true, force: true }) }
})

test("minis from before keep their short link, everywhere, and their file as it is", async () => {
  const data = await tempDir(), id = "brave-owl-abc234", other = "tiny-knight-k7m2qx"
  const text = JSON.stringify({ doc: STARTERS.knight, rev: 7, entries: [{ id: 3, by: { id: "human:old", name: "Anna", kind: "human", colour: "#e4572e" }, label: "Dot", at: 1, undone: false, inverse: [{ t: "px", cells: [[0, 0, "."]] }] }] })
  await writeFile(join(data, id + ".json"), text); await writeFile(join(data, other + ".json"), text)
  const s = await startServer({}, { data })
  try {
    assert.equal((await fetch(`${s.url}/m/${id}`)).status, 200)
    assert.equal((await fetch(`${s.url}/api/minis/${id}/mini.3mf`)).status, 200)
    for (const mini of [id, `${s.url}/m/${id}`, `https://tiny-knight-k7m2qx.example.com/m/${id}?x=1`]) assert.equal((await s.tool("get_mini", { mini })).link, `${s.url}/m/${id}`, mini)
    const c = await s.join(id), w = c.of("welcome")[0]!
    assert.equal(w.rev, 7); assert.deepEqual(w.doc, STARTERS.knight); assert.equal(w.entries.length, 1)
    assert.equal(await readFile(join(data, id + ".json"), "utf8"), text)
    assert.ok(isView(w.view!)); assert.equal((await fetch(`${s.url}/v/${w.view}`)).status, 200)
    assert.ok(!(await readdir(data)).includes(other + ".links"), "only when it is needed")
    await s.end()
    const again = await startServer({}, { data })
    try { assert.equal((await again.join(id)).of("welcome")[0]!.view, w.view, "it keeps the same one") } finally { await again.stop() }
  } finally { await s.stop(); await rm(data, { recursive: true, force: true }) }
})

test("new links cannot be guessed, and a code is read whole or not at all", () => {
  const edits = Array.from({ length: 2000 }, newEditLink), views = Array.from({ length: 2000 }, newViewLink), seen = [...edits, ...views].flatMap((l) => [...l.split("-")[2]!])
  assert.ok(edits.every((l) => isId(l) && !isView(l)) && views.every((l) => isView(l) && !isId(l)))
  assert.equal(new Set([...edits, ...views]).size, 4000)
  const letters = new Set(seen).size
  assert.equal(letters, 31)
  const words = (all: string[], i: number) => new Set(all.map((l) => l.split("-")[i])).size
  const bits = (all: string[]) => 16 * Math.log2(letters) + Math.log2(words(all, 0) * words(all, 1))
  assert.ok(bits(edits) >= 80 && bits(views) >= 80, `${bits(edits)}, ${bits(views)}`)
  for (const link of [edits[0]!, views[0]!, "brave-owl-x7k2mp"]) {
    for (const text of [link, ` ${link}\n`, `https://my-mini-abcdef.brave-owl-x7k2mq.example/m/${link}`, `http://localhost:8080/v/${link}?x#keep=abc`]) assert.equal(codeIn(text), link, text)
    for (const text of [link + "a", link.slice(0, -1), "x" + link + "-y", `my ${link}`, `https://example.com/${link}`, `https://example.com/m/${link}abc`]) assert.equal(codeIn(text), null, text)
  }
})
