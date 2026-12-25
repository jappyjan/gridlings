// Every way of bringing the server down by size, tried on a real one with little memory.
import assert from "node:assert/strict"
import { stat } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { all, dense, quickest, secretOf, sharedServer, SLOW, sleep, toolCall, until, visitor } from "./harness.ts"

const s = sharedServer()

test("1: huge rows are refused before they are padded", async () => {
  const mini = await s.create(), me = visitor(), t = performance.now(), had = await s.megabytes()
  for (const [w, h] of [[250_000, 60_000], [64, 50_000], [200_000, 1]] as const) {
    const r = await s.tool("draw_rows", { mini, mirror: true, rows: ["k".repeat(w), ...Array(h).fill("")] }, me)
    assert.match(r.error, /at most|too large/)
  }
  assert.ok(performance.now() - t < 1000 * SLOW)
  assert.ok((await s.megabytes()) - had < 60)
})

test("2: too many shapes are refused, and 100 of the worst do not hold anyone up", async () => {
  const mini = await s.create(), me = visitor(), shape = (shape: string, key = "k") => ({ shape, key, x: -128, y: -128, x2: 128, y2: 128 })
  await s.tool("set_mini", { mini, width: 64, height: 64 }, me)
  assert.match((await s.tool("draw_shapes", { mini, mirror: true, shapes: Array(1500).fill(shape("ellipse")) }, me)).error, /at most 100/)
  const worst = await quickest(250 * SLOW, () => s.blockedWhile(async () => {
    const me = visitor()
    for (const kind of ["ellipse", "rect", "line"]) assert.ok((await s.tool("draw_shapes", { mini, mirror: true, shapes: Array(100).fill(shape(kind)) }, me)).rows)
    assert.ok((await s.tool("draw_shapes", { mini, mirror: true, shapes: Array.from({ length: 100 }, (_, i) => ({ shape: "fill", key: i % 2 ? "k" : "r", x: 1, y: 1 })) }, me)).rows)
  }))
  assert.ok(worst < 250 * SLOW, `blocked for ${worst} ms`)
})

test("3: every message of a batch counts, and others are answered meanwhile", async () => {
  const me = visitor(), minis = await Promise.all(Array.from({ length: 10 }, () => s.create("empty", me)))
  await Promise.all(minis.map(async (mini, i) => assert.ok((await s.tool("draw_rows", { mini, ...dense(i) }, visitor())).rows)))
  const other = visitor(), batch = (n: number, name = "get_mini") => minis.concat(minis).slice(0, n).map((mini, i) => toolCall(i, name, { mini }))
  assert.equal((await s.rpc(batch(11), other)).status, 400)
  assert.equal((await s.rpc([toolCall(1, "get_mini"), toolCall(1, "get_mini")], other)).status, 400, "the same id twice would never be answered")
  assert.equal((await s.rpc([null, 1, "x"], other)).status, 400)
  const worst = await quickest(250 * SLOW, async (n) => {
    // Another drawing each time, or the answers would be there already.
    if (n) await Promise.all(minis.map((mini, i) => s.tool("draw_rows", { mini, ...dense(i + 20 * n) }, visitor())))
    return s.blockedWhile(async () => {
    const other = visitor(), answers = (await (await s.rpc(batch(10), other)).json()) as any[]
    assert.equal(answers.filter((a) => !a.result.isError).length, 10)
    for (const mini of minis.slice(0, 2)) assert.equal((await fetch(`${s.url}/api/minis/${mini}/mini.3mf`, { headers: other })).status, 200)
    })
  })
  assert.ok(worst < 250 * SLOW, `blocked for ${worst} ms`)
  let sent = 0
  while ((await s.rpc(batch(10), other)).status === 200) assert.ok(++sent < 15)
  const r = await s.rpc(batch(1), other).then(async (r) => (r.status === 429 ? r : s.rpc(batch(10), other)))
  assert.equal(r.status, 429); assert.equal(r.headers.get("retry-after"), "60")
  assert.match(((await r.json()) as any).error, /198\.51\.100\.\d+/)
})

test("the check and the files are remembered while the drawing stays the same", async () => {
  const mini = await s.create(), me = visitor()
  await s.tool("draw_rows", { mini, ...dense(77) }, me)
  const time = async () => { const t = performance.now(), r = await fetch(`${s.url}/api/minis/${mini}/mini.3mf`, { headers: me }); return { data: Buffer.from(await r.arrayBuffer()), ms: performance.now() - t } }
  const first = await time(), again = await time()
  assert.ok(first.data.equals(again.data)); assert.ok(again.ms < first.ms / 3, `${first.ms} ms, then ${again.ms} ms`)
  await s.tool("set_mini", { mini, name: "Other" }, me)
  assert.ok(!(await time()).data.equals(first.data))
})

test("4: a stroke that never ends keeps the file small, and undo still works", async () => {
  const mini = await s.create("empty"), c = await s.join(mini, "Anna", visitor())
  c.send({ t: "edit", mid: "size", ops: [{ t: "size", w: 64, h: 64, ox: 0, oy: 0 }, all("w")], label: "Size" })
  // One pixel again and again inside one edit, and one stroke over everything many times
  for (let i = 0; i < 20; i++) c.send({ t: "edit", mid: `a${i}`, ops: [{ t: "px", cells: Array.from({ length: 8000 }, (_, k) => [3, 3, "kr"[k % 2]]) }], label: "Dot", stroke: "a" })
  for (let i = 0; i < 40; i++) c.send({ t: "edit", mid: `b${i}`, ops: [all(i % 2 ? "k" : "r")], label: "Paint", stroke: "b" })
  await until("all edits are confirmed", () => c.of("edit").some((m) => m.mid === "b39"))
  const entry = c.of("edit").at(-1)!.entry
  await sleep(1000)
  assert.ok((await stat(join(s.data, mini + ".json"))).size < 300_000)
  assert.equal((await s.file(mini)).entries.length, 3)
  c.send({ t: "undo", entry: entry.id, undone: true, mid: "u" }, { t: "undo", entry: entry.id, undone: false, mid: "v" })
  await until("undo and redo", () => c.of("edit").some((m) => m.mid === "v"))
  const cells = (mid: string) => (c.of("edit").find((m) => m.mid === mid)!.ops[0] as any).cells
  assert.ok(cells("u").every((x: any) => x[2] === (x[0] === 3 && x[1] === 3 ? "r" : "w")) && cells("v").every((x: any) => x[2] === "k"))
})

test("5: undo in circles is slowed down by what it sends, and hello twice sends little", async () => {
  const mini = await s.create(), me = visitor(), c = await s.join(mini, "Anna", me)
  const others = await Promise.all(Array.from({ length: 9 }, (_, i) => s.join(mini, `P${i}`, visitor())))
  c.send({ t: "edit", mid: "1", ops: [{ t: "size", w: 64, h: 64, ox: 0, oy: 0 }, all("w")], label: "All" })
  await until("the edit, for everybody", () => [c, ...others].every((o) => o.of("edit").length === 1))
  const { entry } = c.of("edit")[0]!, start = others[0]!.bytes
  // Already undone: nothing is sent to the others
  c.send({ t: "undo", entry: entry.id, undone: false, mid: "same" })
  await until("the answer", () => c.of("edit").some((m) => m.mid === "same"))
  assert.equal(others[0]!.bytes, start)
  // 3,000 tiny messages asked for about 2 GB before
  for (let i = 0; i < 3000; i++) c.send({ t: "undo", entry: entry.id, undone: i % 2 === 0 })
  await sleep(2000)
  const sent = [c, ...others].reduce((n, o) => n + o.bytes, 0)
  assert.ok(sent < 120e6, `${sent} bytes`)
  c.ws.terminate()

  const d = await s.join(await s.create("knight"), "Dora", visitor()), size = d.bytes
  d.send({ t: "hello", secret: secretOf("Dora"), name: "Dora" }, { t: "hello", secret: secretOf("somebody else"), name: "Theodora" }, { t: "hello", secret: secretOf("Dora"), name: "Theodora" })
  await until("the new name", () => d.of("people").at(-1)?.people.some((p) => p.name === "Theodora" && p.id === d.of("welcome")[0]!.you.id))
  assert.equal(d.of("welcome").length, 1)
  assert.ok(d.bytes - size < 20_000)
})

test("6: clients that never read are dropped, the others go on", async () => {
  const mini = await s.create(), me = visitor(), c = await s.join(mini, "Anna", me), good = await s.join(mini, "Ben", visitor())
  const lazy = await Promise.all(Array.from({ length: 5 }, (_, i) => s.join(mini, `L${i}`, visitor())))
  c.send({ t: "edit", mid: "1", ops: [{ t: "size", w: 64, h: 64, ox: 0, oy: 0 }, all("w")], label: "All" })
  await until("the edit", () => good.of("edit").length === 1)
  for (const l of lazy) l.ws.pause()
  const { entry } = c.of("edit")[0]!, had = await s.megabytes()
  let most = 0
  // The system's own network buffers, tens of MB on some hosts, fill up first. So go on until the server has dropped them.
  const dropped = () => !good.of("people").at(-1)?.people.some((p) => /^L\d$/.test(p.name))
  for (let round = 0, i = 0; round < 8 && (!round || !dropped()); round++) {
    for (const end = i + 140; i < end; i++) c.send({ t: "undo", entry: entry.id, undone: i % 2 === 0, mid: `u${i}` })
    await until("everything is done", async () => { most = Math.max(most, await s.megabytes()); return good.of("edit").some((m) => m.mid === `u${i - 1}`) }, 20_000)
  }
  await until("the server drops the lazy ones", dropped, 5000)
  assert.ok(most - had < 150, `${had} MB, then ${most} MB`)
  for (const l of lazy) l.ws.resume()
  await until("the lazy ones are gone", () => lazy.every((l) => l.closed), 5000)
  assert.ok(!good.closed && !c.closed)
})

test("9: costly messages on many connections leave time for others", async () => {
  // Refused only at the very end, after all the work, so nothing but computing time is used.
  const mini = await s.create(), ops = [...Array.from({ length: 199 }, (_, i) => ({ t: "size", w: 64, h: 64, ox: i % 2 ? 1 : -1, oy: 0 })), { t: "print", patch: { pixel: 99 } }]
  const cost = JSON.stringify({ t: "edit", ops, label: "x" })
  const worst = await quickest(250 * SLOW, async () => {
    const all = (await Promise.all([visitor(), visitor(), visitor()].map((who, v) => Promise.all(Array.from({ length: 10 }, (_, i) => s.join(mini, `V${v}-${i}`, who)))))).flat()
    const worst = await s.blockedWhile(async () => {
      for (const c of all) for (let i = 0; i < 20; i++) c.ws.send(cost)
      await sleep(2500)
    })
    await s.leave()
    return worst
  })
  assert.ok(worst < 250 * SLOW, `blocked for ${worst} ms`)
})
