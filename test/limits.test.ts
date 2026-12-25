// The parts of the server that hold its limits, one by one.
import "./env.ts"
import assert from "node:assert/strict"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { after, test } from "node:test"
import { applyAll, at, blank, cleanOps, ellipse, rect, type Doc, type Op, type Pt, type Px } from "../shared/doc.ts"
import { STARTERS } from "../shared/starters.ts"
import { runTool, TOOLS, type Workspace } from "../shared/tools.ts"
import { Addresses } from "../server/address.ts"
import { Heavy } from "../server/heavy.ts"
import { History, tidy } from "../server/history.ts"
import { Budget, LIMITS, Lookups, Refusal, refuseAgent, Slots } from "../server/limits.ts"
import { person, Rooms, salvage } from "../server/rooms.ts"
import { Storage } from "../server/storage.ts"
import { sleep, tempDir, until } from "./harness.ts"

const dirs: string[] = []
const temp = async () => { const d = await tempDir(); dirs.push(d); return d }
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))))
const random = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)

// ---- history ----

test("undo and redo of a stroke give the same drawing as when every step was kept", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const r = random(seed), pick = <T>(a: ArrayLike<T>) => a[Math.floor(r() * a.length)]!
    const start: Doc = { ...blank(5, 4), palette: [..."abcdwxyz"].map((key) => ({ key, name: key, hex: "#000000", height: 1 })), cells: Array.from({ length: 20 }, () => pick(".ab")).join("") }
    let doc = start, kept: Op[] = [], short: Op[] = []
    /** Others use other colours, so what is theirs can be told apart. */
    const paint = (keys: string): Op => ({ t: "px", cells: Array.from({ length: 1 + Math.floor(r() * 6) }, () => [Math.floor(r() * 5), Math.floor(r() * 4), pick(keys)]) })
    for (let i = 0; i < 12; i++) {
      if (r() < 0.3) { doc = applyAll(doc, [paint("wxyz")]).doc; continue }
      const e = applyAll(doc, [paint("abcd"), ...(r() < 0.2 ? [{ t: "name", name: `N${i}` } as Op, { t: "swatch", swatch: { key: "a", name: `S${i}`, hex: "#fff", height: 1 } } as Op] : [])])
      doc = e.doc
      kept = [...e.inverse, ...kept]
      short = tidy([...e.inverse, ...short])
    }
    const count = short.filter((o) => o.t === "px").flatMap((o) => o.cells.map(([x, y]) => `${x},${y}`))
    if (short.filter((o) => o.t === "px").length === 1) assert.equal(new Set(count).size, count.length, "each pixel once")
    for (let i = 0; i < 4; i++) { // undo, redo, undo, redo, with others drawing in between
      const a = applyAll(doc, kept), b = applyAll(doc, short)
      assert.deepEqual(b.doc, a.doc, `seed ${seed}, step ${i}`)
      kept = a.inverse
      short = tidy(b.inverse)
      doc = applyAll(a.doc, r() < 0.5 ? [paint("wxyz")] : []).doc
    }
  }
})

test("later pixels of others stay, even in a colour the stroke went through", () => {
  const d = { ...blank(4, 4) }, mine = applyAll(d, [{ t: "px", cells: [[0, 0, "r"], [0, 0, "y"], [1, 0, "y"]] }])
  const theirs = applyAll(mine.doc, [{ t: "px", cells: [[0, 0, "r"]] }]).doc
  assert.equal(at(applyAll(theirs, tidy(mine.inverse)).doc, 0, 0), "r")
})

test("history is limited by size and by lines, oldest first, and reports its size", () => {
  let total = 0
  const h = new History([], (by) => (total += by)), by = person("human:a", "A", "human")
  const px = (n: number, seed: number): Op[] => [{ t: "px", cells: Array.from({ length: n }, (_, i) => [i % 64, i >> 6, "k", seed % 2 ? "w" : "r"]) }]
  for (let i = 0; i < 300; i++) assert.ok(h.add({ by, label: "x", at: 1, undone: false }, px(10, i)))
  h.trim(LIMITS.historyBytes)
  assert.equal(h.entries.length, 200)
  assert.equal(h.entries[0]!.id, 101)
  for (let i = 0; i < 40; i++) h.add({ by, label: "x", at: 1, undone: false }, px(4096, i))
  h.trim(LIMITS.historyBytes)
  assert.ok(h.bytes <= LIMITS.historyBytes && h.bytes > LIMITS.historyBytes / 2)
  assert.equal(h.entries.at(-1)!.id, 340)
  assert.equal(total, h.bytes)
  assert.ok(Math.abs(h.json().length - h.bytes) < 1000)
  assert.equal(h.add({ by, label: "x", at: 1, undone: false }, [...px(4096, 1), ...px(4096, 2), ...px(4096, 3), ...px(4096, 4), ...px(4096, 5)]), null, "one change that is too large")
  h.trim(0)
  assert.deepEqual(h.entries.map((e) => e.id), [340], "the latest stays"); assert.equal(total, h.bytes)
  assert.equal(h.add({ by, label: "x", at: 1, undone: false }, px(1, 1))!.id, 341, "ids are not used twice")
})

test("a stroke that fills its entry goes on in a new one", async () => {
  const rooms = new Rooms(new Storage(await temp(), 1e9)), room = await rooms.create({ ...STARTERS.empty!, ...blank(64, 64) }), by = person("human:a", "A", "human")
  // Resizing in between keeps the pixels from being merged.
  for (let i = 0; i < 24; i++) room.edit(by, [{ t: "px", cells: Array.from({ length: 4096 }, (_, c) => [c % 64, c >> 6, i % 2 ? "r" : "k"]) }, { t: "size", w: 64, h: 64 - (i % 2), ox: 0, oy: 0 }], "Draw", { stroke: "s" })
  assert.ok(room.entries.length > 1 && room.entries.length < 24, String(room.entries.length))
  assert.ok(room.entries.every((e) => e.stroke === "s"))
  await room.saveIfChanged()
})

// ---- drawing within bounds ----

test("shapes that reach over the edge draw the same pixels as before, without the work outside", () => {
  const r = random(7), w = 12, h = 9, n = () => Math.floor(r() * 40) - 14, on = (p: Pt[]) => p.filter(([x, y]) => x >= 0 && y >= 0 && x < w && y < h)
  for (let i = 0; i < 400; i++) for (const shape of [rect, ellipse]) for (const filled of [true, false]) {
    const [a, b, c, d] = [n(), n(), n(), n()] as const
    assert.deepEqual(shape(a, b, c, d, filled, { w, h }), on(shape(a, b, c, d, filled)))
  }
})

test("tools check their input before doing anything", async () => {
  const w = new Proxy({}, { get: () => () => assert.fail("work was done") }) as Workspace
  const run = (name: string, input: unknown) => runTool(TOOLS.find((t) => t.name === name)!, w, input)
  const pixel = { shape: "pixel", key: "k", x: 0, y: 0 }
  for (const [name, input, why] of [
    ["draw_rows", { rows: ["x".repeat(65)] }, /rows\[0\] can have at most 64 characters/],
    ["draw_rows", { rows: Array(65).fill("") }, /rows can have at most 64 items/],
    ["draw_rows", { rows: "abc" }, /rows must be a list/], ["draw_rows", {}, /rows is missing/], ["draw_rows", { rows: [] }, /empty/],
    ["draw_rows", { rows: ["."], x: 1.5 }, /x must be a whole number from 0 to 63/],
    ["draw_rows", { rows: ["."], mirror: "yes" }, /mirror must be true or false/],
    ["draw_shapes", { shapes: Array(101).fill(pixel) }, /at most 100/],
    ["draw_shapes", { shapes: [{ ...pixel, shape: "constructor" }] }, /shapes\[0\].shape must be one of/],
    ["draw_shapes", { shapes: [{ ...pixel, x2: 1e9 }] }, /-128 to 128/], ["draw_shapes", { shapes: [null] }, /must be an object/],
    ["set_colors", { colors: [{ key: "é" }] }, /key is not valid/], ["set_colors", { colors: Array(17).fill({ key: "a" }) }, /at most 16/],
    ["set_colors", { remove: Array(1e5).fill("a") }, /at most 62/],
    ["set_mini", { name: "x".repeat(201) }, /at most 200/], ["set_mini", { pixel_mm: NaN }, /number from 0.4 to 5/],
    ["wait_for_changes", { since_rev: "1" }, /since_rev must be/], ["export_3mf", { orca_printer: "toString" }, /one of/], ["get_mini", [], /must be an object/],
  ] as const) await assert.rejects(run(name, input), (e: Error) => why.test(e.message) && e.message.length < 300, `${name} ${why}`)
})

test("edits are rebuilt from known fields", () => {
  const ops = [
    { t: "px", cells: [[1, 2, "k", null], [1, 2, "k", "w", "x".repeat(99)], ["1", 2, "k"], [1, 2, "kk"], [99, 0, "k"]], junk: 1 },
    { t: "swatch", swatch: { key: "a", name: "  " + "n".repeat(500), hex: "#FFF", height: 1, junk: 1 }, junk: 1 },
    { t: "print", patch: { pixel: 1, junk: 1, coreHex: " ".repeat(5) + "#ABC" }, junk: 1 }, { t: "name", name: "x", junk: 1 },
  ]
  assert.deepEqual(cleanOps(ops), [
    { t: "px", cells: [[1, 2, "k"], [1, 2, "k", "w"]] }, { t: "swatch", swatch: { key: "a", name: "n".repeat(60), hex: "#ffffff", height: 1 } },
    { t: "print", patch: { pixel: 1, coreHex: "#aabbcc" } }, { t: "name", name: "x" },
  ])
  for (const bad of [null, "x", { length: 3 }, [null], [{ t: "px" }], [{ t: "px", cells: Array(8193).fill([0, 0, "k"]) }], [{ t: "swatch" }], [{ t: "__proto__" }], Array(201).fill({ t: "name", name: "x" })])
    assert.throws(() => cleanOps(bad), /./)
})

// ---- budgets ----

test("budgets refill, may go into debt, and forget the oldest visitors", () => {
  const b = new Budget(10, 1)
  assert.ok(b.take("a", 10)); assert.ok(!b.take("a"))
  b.spend("a", 1e9)
  assert.ok(b.left("a") >= -10 && b.left("a") < -9)
  for (let i = 0; i < 25_000; i++) b.take(String(i))
  assert.ok(b.size <= 20_000)
  const s = new Slots(2, 3), one = s.take("a") as () => void
  s.take("a")
  assert.equal(s.take("a"), "visitor")
  s.take("b")
  assert.equal(s.take("b"), "total")
  one(); one()
  assert.equal(typeof s.take("b"), "function"); assert.equal(s.take("c"), "total")
})

test("wrong links share one limit; right ones are free, however many at once", async () => {
  const l = new Lookups()
  let looked = 0
  const wrong = async () => { looked++; await sleep(1); return null }, right = async () => { await sleep(1); return "mini" }
  assert.equal((await Promise.all(Array.from({ length: 200 }, () => l.find("a", right)))).length, 200)
  const many = await Promise.allSettled(Array.from({ length: 200 }, () => l.find("a", wrong)))
  assert.equal(looked, 30, "trying many at once does not help")
  assert.equal(many.filter((m) => m.status === "rejected" && m.reason instanceof Refusal && m.reason.status === 429).length, 170)
  await assert.rejects(l.find("a", right), Refusal)
  assert.equal(await l.find("b", right), "mini")
})

// ---- addresses ----

test("the visitor's address with and without proxies, and with faked headers", () => {
  const ask = (env: Record<string, string>, remoteAddress: string, headers: Record<string, string> = {}, url = "/") => {
    const a = new Addresses(env, () => {}), req = { socket: { remoteAddress }, headers, url } as any
    return { who: a.visitor(req), ok: a.allowed(req), origin: a.origin(req) }
  }
  const cf = "172.70.1.2", xff = (v: string) => ({ "x-forwarded-for": v }), both = (v: string, c: string) => ({ ...xff(v), "cf-connecting-ip": c })
  // No proxy: headers mean nothing
  assert.equal(ask({}, "203.0.113.5", both("1.1.1.1", "2.2.2.2")).who, "203.0.113.5")
  assert.equal(ask({ TRUST_PROXY: "0" }, "203.0.113.5", xff("1.1.1.1")).who, "203.0.113.5")
  // Traefik only: the last entry is Traefik's own
  for (const TRUST_PROXY of ["1", "true", "cloudflare"]) {
    assert.equal(ask({ TRUST_PROXY }, "10.0.1.9", both("6.6.6.6, 203.0.113.5", "9.9.9.9")).who, "203.0.113.5", "a visitor cannot pretend to come through Cloudflare")
    assert.equal(ask({ TRUST_PROXY }, "10.0.1.9", xff("nonsense")).who, "10.0.1.9")
    assert.equal(ask({ TRUST_PROXY }, "::ffff:10.0.1.9").who, "10.0.1.9")
  }
  // Cloudflare in front of Traefik
  assert.equal(ask({ TRUST_PROXY: "cloudflare" }, "10.0.1.9", both(cf, "203.0.113.5")).who, "203.0.113.5")
  assert.equal(ask({ TRUST_PROXY: "cloudflare" }, "10.0.1.9", both("2606:4700::1", "2001:db8::abcd:1:2:3")).who, "2001:db8:0:0::/64")
  assert.equal(ask({ TRUST_PROXY: "cloudflare" }, "10.0.1.9", both(cf, "x")).who, cf)
  assert.equal(ask({ TRUST_PROXY: "1" }, "10.0.1.9", both(cf, "203.0.113.5")).who, cf, "today's behaviour")
  // IPv6 counts by /64, however it is written
  const v6 = (ip: string) => ask({}, ip).who
  assert.equal(new Set(["2001:db8::abcd:1:2:3", "2001:db8::beef:1:2:3", "2001:DB8:0:0:9::", "2001:0db8:0000:0000:1:2:3:4", "2001:db8::1%eth0"].map(v6)).size, 1)
  assert.notEqual(v6("2001:db8:0:1::1"), v6("2001:db8::1"))
  assert.equal(v6("::ffff:192.0.2.1"), "192.0.2.1"); assert.equal(v6("::ffff:c000:201"), "192.0.2.1"); assert.equal(v6("0:0:0:0:0:ffff:192.0.2.1"), "192.0.2.1")
  // Only through Cloudflare
  const only = { TRUST_PROXY: "cloudflare", CLOUDFLARE_ONLY: "1" }
  assert.ok(ask(only, "10.0.1.9", both(cf, "203.0.113.5")).ok)
  assert.ok(!ask(only, "10.0.1.9", both(`${cf}, 203.0.113.5`, "203.0.113.5")).ok)
  assert.ok(!ask(only, "10.0.1.9", {}, "/healthz").ok); assert.ok(ask(only, "127.0.0.1", {}, "/healthz").ok); assert.ok(ask(only, "::1", {}, "/healthz").ok)
  assert.ok(!ask(only, "127.0.0.1", xff("203.0.113.5"), "/healthz").ok); assert.ok(!ask(only, "127.0.0.1").ok)
  assert.ok(ask({}, "127.0.0.1").ok, "off unless asked for")
  // Own ranges, and a mistake in them
  assert.equal(ask({ TRUST_PROXY: "cloudflare", CLOUDFLARE_IPS: "198.51.100.0/24, 2001:db8::/32" }, "10.0.1.9", both("198.51.100.7", "203.0.113.5")).who, "203.0.113.5")
  assert.equal(ask({ TRUST_PROXY: "cloudflare", CLOUDFLARE_IPS: "198.51.100.0/99" }, "10.0.1.9", both(cf, "203.0.113.5")).who, "203.0.113.5")
  // Links
  const forwarded = { host: "in.side", "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" }
  assert.equal(ask({}, "::1", forwarded).origin, "http://in.side")
  assert.equal(ask({ TRUST_PROXY: "1" }, "::1", forwarded).origin, "https://evil.example")
  assert.equal(ask({ TRUST_PROXY: "1", PUBLIC_URL: "https://mini.example/" }, "::1", forwarded).origin, "https://mini.example")
})

// ---- files ----

const old = (doc: Doc, entries: unknown[] = []) => JSON.stringify({ doc, rev: 7, entries })
const ID = "brave-owl-aaaaa", by = person("human:a", "A", "human")

test("old, oversized and damaged files", async () => {
  const dir = await temp(), rooms = new Rooms(new Storage(dir, 1e9)), knight = { ...STARTERS.knight!, name: 'A "}{\\" knight' }
  const put = (n: number, text: string) => writeFile(join(dir, `${ID}${n}.json`), text), get = (n: number) => rooms.get(`${ID}${n}`)
  const entry = (id: number, inverse: unknown[]) => ({ id, by, label: "Drew", at: 1, undone: false, inverse })
  await put(2, old(knight, [entry(1, [{ t: "px", cells: [[0, 0, "k", "."]] }]), { nonsense: 1 }]))
  const two = (await get(2))!
  assert.deepEqual(two.doc, knight); assert.equal(two.rev, 7); assert.equal(two.entries.length, 1)
  two.setUndone(by, 1, true)
  // Many steps on one pixel, as files had them before: it shrinks to one
  await put(3, old(knight, [entry(1, [{ t: "px", cells: Array.from({ length: 1e5 }, (_, i) => [0, 0, i % 2 ? "s" : "k", i % 2 ? "k" : "s"]) }])]))
  assert.equal((await get(3))!.entries.length, 1)
  // Too large to parse
  const real = console.error
  console.error = () => {}
  const big = old(knight, [entry(1, Array(120).fill({ t: "px", cells: Array(4096).fill([10, 10, "k", "w"]) }))])
  assert.ok(big.length > 5e6)
  await put(4, big)
  assert.deepEqual((await get(4))!.doc, knight); assert.equal((await get(4))!.rev, 7)
  // Cut off in the middle
  await put(5, big.slice(0, 9000))
  assert.deepEqual((await get(5))!.doc, knight)
  console.error = real
  assert.equal(salvage(big.slice(0, 200)), null)

  // Beyond help: untouched, reported once, and fine again as soon as the file is
  const errors: unknown[] = []
  console.error = (...m) => void errors.push(m)
  try {
    await put(6, '{"doc":{"name":')
    for (let i = 0; i < 5; i++) await assert.rejects(get(6), /damaged/)
  } finally { console.error = real }
  assert.equal(errors.length, 1)
  assert.equal(await readFile(join(dir, `${ID}6.json`), "utf8"), '{"doc":{"name":')
  await sleep(10)
  await put(6, old(knight))
  assert.deepEqual((await get(6))!.doc, knight)
  assert.equal(await rooms.get(`${ID}9`), null); assert.equal(await rooms.get("constructor"), null)
  assert.equal(await rooms.exists(`${ID}4`), true); assert.equal(await rooms.exists(`${ID}9`), null)
  await rooms.saveAll()
})

test("a full storage refuses new minis and keeps old ones working with less history", async () => {
  const dir = await temp(), storage = new Storage(dir, 40_000), rooms = new Rooms(storage)
  const room = await rooms.create({ ...blank(64, 64) })
  await mkdir(join(dir, "more"))
  for (let i = 0; i < 50 && !storage.full; i++) await rooms.create(blank())
  await assert.rejects(rooms.create(blank()), (e: Refusal) => e.status === 507)
  for (let i = 0; i < 20; i++) assert.ok(room.edit(by, [{ t: "px", cells: Array.from({ length: 1000 }, (_, c) => [c % 64, c >> 6, i % 2 ? "k" : "r"]) }], "Draw"))
  await room.saveIfChanged()
  const file = await readFile(join(dir, room.id + ".json"), "utf8")
  assert.ok(file.length < 64 * 1024 + 8000 && file.length > 30_000, String(file.length))
  assert.ok(room.setUndone(by, room.entries.at(-1)!.id, true))
  // Everything counts, also what was there before, and in folders
  await writeFile(join(dir, "more", "other.db"), Buffer.alloc(100_000))
  const again = new Storage(dir, 1e9)
  await again.ready
  assert.ok(again.used > 100_000 + storage.used && again.used < 130_000 + storage.used)
  await rooms.saveAll()
})

test("minis with a long history make way for others", async () => {
  const dir = await temp(), rooms = new Rooms(new Storage(dir, 1e9)), long = []
  const most = LIMITS.history
  try {
    for (let n = 0; n < 2; n++) {
      const room = await rooms.create(blank(64, 64))
      room.connections++ // in use, so it cannot leave the memory
      for (let i = 0; i < 16; i++) room.edit(by, [{ t: "px", cells: Array.from({ length: 4096 }, (_, c) => [c % 64, c >> 6, i % 2 ? "k" : "r"]) }], "Draw")
      long.push(room)
    }
    LIMITS.history = 1.5 * 1024 * 1024
    const docs = long.map((r) => r.doc), kept = long.map((r) => r.entries.at(-1)!.id)
    assert.ok(long[0]!.historyBytes + long[1]!.historyBytes >= LIMITS.history)
    await rooms.create(blank())
    assert.ok(long[0]!.historyBytes + long[1]!.historyBytes < LIMITS.history)
    assert.deepEqual(long.map((r) => r.doc), docs)
    // Not more than needed
    assert.ok(long.some((r, i) => r.has(kept[i])))
    // Nobody has this one open: it leaves, and the one being drawn on keeps its history.
    const [idle, drawn] = [...long].sort((a, b) => b.historyBytes - a.historyBytes) as [typeof long[0], typeof long[0]]
    for (const r of long) await r.saveIfChanged()
    idle.connections--
    LIMITS.history = idle.historyBytes + drawn.historyBytes
    const lines = drawn.entries.length, loaded = rooms.loaded
    drawn.edit(by, [{ t: "px", cells: [[0, 0, "w"]] }], "Dot")
    assert.equal(drawn.entries.length, lines + 1); assert.ok(rooms.loaded < loaded)
  } finally { LIMITS.history = most; await rooms.saveAll() }
})

test("a failing disk: nothing is lost, everyone is told, and it recovers by itself", async () => {
  const dir = await temp(), storage = new Storage(dir, 1e9), rooms = new Rooms(storage), room = await rooms.create(blank())
  const heard: string[] = [], real = console.error
  room.on("message", (m) => { if (m.t === "saving") heard.push(String(m.ok)) })
  console.error = () => {}
  try {
    // A folder in the way of the temporary file: fails for every user, root included.
    await mkdir(join(dir, room.id + ".json.tmp"))
    room.edit(by, [{ t: "px", cells: [[1, 1, "r"]] }], "Draw")
    await until("the failure is noticed", () => room.unsaved)
    assert.equal(room.saved, false)
    room.edit(by, [{ t: "px", cells: [[2, 2, "r"]] }], "Draw")
    await rm(join(dir, room.id + ".json.tmp"), { recursive: true })
    await until("it recovers", () => !room.unsaved)
    assert.deepEqual(heard, ["false", "true"])
    assert.equal(at(JSON.parse(await readFile(join(dir, room.id + ".json"), "utf8")).doc, 2, 2), "r")

    // Creating while the disk fails leaves nothing behind
    const loaded = rooms.loaded, write = storage.write
    storage.write = async () => { throw new Error("ENOSPC") }
    await assert.rejects(rooms.create(blank()), (e: Refusal) => e.status === 503)
    storage.write = write
    assert.equal(rooms.loaded, loaded)
  } finally { console.error = real }
})

test("minis leave the memory only when nothing would be lost", async () => {
  const dir = await temp(), storage = new Storage(dir, 1e9), rooms = new Rooms(storage), most = LIMITS.rooms, write = storage.write
  const draw = (r: Awaited<ReturnType<Rooms["create"]>>, x: number) => r.edit(by, [{ t: "px", cells: [[x, 0, "r"]] }], "Draw")
  try {
    LIMITS.rooms = 1
    const a = await rooms.create(blank())
    a.connections++
    await assert.rejects(rooms.create(blank()), (e: Refusal) => e.status === 503)
    a.connections--
    // Not even while it is being written
    draw(a, 1)
    storage.write = async function (this: Storage, ...x: Parameters<typeof write>) { return write.call(this, x[0], ((data) => () => data)(x[1]())).then(async () => { await sleep(100) }) }
    const saving = a.save()
    await sleep(20)
    assert.equal(a.saved, false)
    await assert.rejects(rooms.create(blank()), (e: Refusal) => e.status === 503)
    await saving
    storage.write = write
    // Changed again while waiting to be written: once saved and out of the memory, it must not write again
    const c = await (async () => { LIMITS.rooms = 2; return rooms.create(blank()) })()
    let writes = 0
    storage.write = async function (this: Storage, name: string, make: () => string) { if (name.startsWith(c.id)) writes++; await sleep(50); return write.call(this, name, make) }
    draw(c, 1)
    const slow = c.save()
    await sleep(20)
    draw(c, 2)
    await slow
    assert.ok(c.saved)
    a.connections++
    storage.write = write
    await rooms.create(blank())
    assert.notEqual(await rooms.get(c.id).catch(() => null), c)
    storage.write = async function (this: Storage, name: string, make: () => string) { if (name.startsWith(c.id)) writes++; return write.call(this, name, make) }
    await sleep(1000)
    assert.equal(writes, 1)
    storage.write = write
    a.connections--
    LIMITS.rooms = 1
    // Someone getting it at this moment holds it
    const [got, made] = await Promise.allSettled([rooms.get(a.id).then((r) => { r!.connections++; return r }), rooms.create(blank())])
    assert.equal((got as any).value, a); assert.equal(made.status, "rejected")
    a.connections--
    await sleep(5)
    // An agent that called a moment ago does not hold it
    a.letIn("someone", person("agent:x", "X", "agent"))
    const b = await rooms.create(blank())
    assert.equal(rooms.loaded, 1)
    const again = (await rooms.get(a.id))!
    assert.notEqual(again, a); assert.equal(at(again.doc, 1, 0), "r"); assert.notEqual(b.id, a.id)
  } finally { LIMITS.rooms = most; storage.write = write; await rooms.saveAll() }
})

test("the latest change can be undone however large it is, also when space is short", () => {
  const h = new History([]), cells = Array.from({ length: 5000 }, (_, i): Px => [i % 64, i >> 6, "k", "r"])
  h.add({ by, label: "Small", at: 1, undone: false }, [{ t: "px", cells: [[0, 0, "k", "r"]] }])
  h.add({ by, label: "Large", at: 1, undone: false }, [{ t: "px", cells }])
  assert.ok(h.bytes > LIMITS.historyBytesWhenFull)
  h.trim(LIMITS.historyBytesWhenFull)
  assert.deepEqual(h.entries.map((e) => e.label), ["Large"])
})

test("when the thread for heavy work dies, only the job at hand fails", async () => {
  const heavy = new Heavy(), broken = { ...STARTERS.knight!, palette: null } as unknown as Doc
  await assert.rejects(heavy.report("a", broken))
  assert.ok((await heavy.report("a", STARTERS.knight!)).filaments.length)
})

test("a change whose check fails is still reported as made", async () => {
  let doc = blank()
  const w: Workspace = {
    doc: () => doc, rev: () => 1, people: () => [], entries: () => [], links: () => ({ edit: "" }), fileLink: () => "", report: async () => { throw refuseAgent(503, "busy") },
    async edit(ops) { doc = applyAll(doc, ops).doc }, async undo() { return null }, async waitForOthers() { return false },
  }
  const r: any = await runTool(TOOLS.find((t) => t.name === "draw_rows")!, w, { rows: ["kk"], colors: [{ key: "k", hex: "#000000" }] })
  assert.match(r.warning, /do not repeat/); assert.equal(r.check, null); assert.match(r.rows[0], /^kk/)
})
