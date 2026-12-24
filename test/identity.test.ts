// Who is who: what everybody can see of somebody is not enough to be that person.
import assert from "node:assert/strict"
import { readdir, readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { STARTERS } from "../shared/starters.ts"
import { person, Rooms } from "../server/rooms.ts"
import { Storage } from "../server/storage.ts"
import { secretOf, sharedServer, sleep, startServer, tempDir, until, visitor, type Client, type TestServer } from "./harness.ts"

const s = sharedServer()
const px = (x: number, more: object = {}) => ({ t: "edit", mid: `m${x}`, ops: [{ t: "px", cells: [[x, 0, "r"]] }], label: "Dot", ...more })
const me = (c: Client) => c.of("welcome")[0]!.you
const names = (c: Client) => c.of("people").at(-1)!.people.map((p) => p.name).sort()
async function hello(on: TestServer, mini: string, message: object) {
  const c = on.open(mini, visitor())
  await until("the connection opens", () => c.ws.readyState === 1)
  c.send({ t: "hello", name: "Eve", ...message })
  await until("the welcome", () => c.of("welcome").length)
  return c
}

test("nothing that others see of Anna makes somebody else Anna", async () => {
  const mini = await s.create(), anna = await s.join(mini), id = me(anna).id
  anna.send(px(0, { stroke: "s1", mid: "first" })); await until("her edit", () => anna.of("edit").length === 1)
  const { entry } = anna.of("edit")[0]!
  // Her public name, with and without what is in front, as every field there ever was
  for (const seen of [id, id.split(":")[1]!, "s1", "first", "anna"]) {
    const eve = await hello(s, mini, { id: seen, secret: seen }), old = await hello(s, mini, { id: seen })
    for (const e of [eve, old]) { assert.notEqual(me(e).id, id); assert.notEqual(me(e).colour + me(e).id, me(anna).colour + id) }
    eve.send({ t: "hello", secret: secretOf("Anna"), name: "Eve" }, { t: "cursor", at: [1, 1] }) // even with the secret: the first hello counts
    await until("a pointer", () => anna.of("cursor").length)
    assert.ok(anna.of("cursor").every((m) => m.id !== id)); anna.heard = anna.heard.filter((m) => m.t !== "cursor")
    eve.ws.close(); old.ws.close()
  }
  const eve = await hello(s, mini, { secret: secretOf("Eve") }), count = anna.of("edit").length
  // Her stroke cannot be drawn on, not even at once, and nobody uses up her marks
  eve.send(px(1, { stroke: "s1", mid: "second" })); await until("Eve's edit", () => anna.of("edit").length === count + 1)
  const theirs = anna.of("edit").at(-1)!
  assert.notEqual(theirs.entry.id, entry.id); assert.equal(theirs.entry.by.id, me(eve).id)
  anna.send(px(2, { stroke: "s1", mid: "second" })); await until("Anna's edit with the same mark", () => anna.of("edit").length === count + 2)
  assert.ok(anna.of("edit").at(-1)!.ops.length, "it was applied"); assert.equal(anna.of("edit").at(-1)!.by.id, id)
  // An agent with her name, or her page agent's, is another one
  const agent = await s.tool("get_mini", { mini, agent_name: me(anna).name }, visitor())
  assert.ok(agent.people.length >= 2)
  assert.ok(eve.of("people").at(-1)!.people.every((p) => p.name !== me(anna).name || p.id === id))
})

test("the same person in several tabs, after a reconnect and after a restart", async () => {
  const data = await tempDir(), first = await startServer({}, { data })
  let second: TestServer | undefined
  try {
    const mini = await first.create(), a = await first.join(mini), b = await first.join(mini), id = me(a).id
    assert.equal(me(b).id, id); assert.deepEqual(names(b), ["Anna"])
    a.send(px(0), px(1)); await until("two edits", () => a.of("edit").length === 2)
    const again = await first.join(mini)
    again.send(px(1)); await until("the resent one is answered", () => again.of("edit").length === 1)
    assert.deepEqual(again.of("edit")[0]!.ops, [], "and not applied twice"); assert.equal(me(again).id, id)
    await first.leave(); await first.end()

    second = await startServer({}, { data })
    const c = await second.join(mini), last = c.of("welcome")[0]!.entries.at(-1)!
    assert.equal(me(c).id, id); assert.equal(last.by.id, id, "still hers to undo")
    c.send({ t: "undo", entry: last.id, undone: true }); await until("undone", () => c.of("edit").length === 1)
    c.send({ t: "undo", entry: last.id, undone: false }); await until("and redone", () => c.of("edit").length === 2)
    assert.equal(c.of("edit").at(-1)!.entry.turnedBy, undefined)
    await second.leave(); await second.end()
    // Somewhere else she looks like someone else, and her secret is nowhere.
    const files = await Promise.all((await readdir(data)).map((f) => readFile(join(data, f), "latin1")))
    const said = JSON.stringify([a.heard, c.heard, first.log, second.log]) + files.join()
    assert.ok(said.includes(id)); assert.ok(!said.includes(secretOf("Anna")))
  } finally { await second?.stop(); await first.stop(); await rm(data, { recursive: true, force: true }) }
})

test("an edit sent again is known however many others drew meanwhile", async () => {
  const dir = await tempDir()
  try {
    const room = await new Rooms(new Storage(dir, 1e9)).create(STARTERS.knight!), anna = person("human:a", "Anna", "human"), grow = [{ t: "size", w: room.doc.w + 1, h: room.doc.h, ox: 1, oy: 0 }]
    assert.ok(room.edit(anna, grow, "Size", { mid: "m" }))
    for (let i = 0; i < 69; i++) for (let k = 0; k < 80; k++) room.edit(person(`human:${i}`, `P${i}`, "human"), [{ t: "name", name: `${i} ${k}` }], "Name", { mid: `m${k}` })
    assert.equal(room.edit(anna, grow, "Size", { mid: "m" }), null)
    await room.saveIfChanged(); room.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test("letters that nobody can see do not make a name another one", async () => {
  const mini = await s.create(), a = await s.join(mini)
  for (const [i, name] of ["Anna\u200b", "An\u200dna", "\u2060Anna", "Anna\u3164", "\uff21nna"].entries()) assert.match(me(await hello(s, mini, { name, secret: secretOf("e" + i) })).name, /\(\d\)$/, JSON.stringify(name))
  assert.match(me(await hello(s, mini, { name: "\u200b", secret: secretOf("nobody") })).name, /^Guest/)
  assert.match(me(await hello(s, mini, { name: "\u200b".repeat(24) + "Anna", secret: secretOf("hidden") })).name, /^Guest/)
  for (const [i, name] of ["Ben (7)\u200b", "Ben \uff08\uff17\uff09", "Ben (\u200b7)"].entries()) assert.match(me(await hello(s, mini, { name, secret: secretOf("n" + i) })).name, i ? /^Ben \([23]\)$/ : /^Ben$/, "nobody chooses a number")
  assert.equal(me(a).name, "Anna")
})

test("people of the same name are shown apart, and undoing for others names who did it", async () => {
  const mini = await s.create(), a = await s.join(mini), b = await hello(s, mini, { name: "Anna", secret: secretOf("other") }), c = await hello(s, mini, { name: "anna (2)", secret: secretOf("third") })
  assert.equal(me(a).name, "Anna"); assert.equal(me(b).name, "Anna (2)"); assert.equal(me(c).name, "anna (3)", "nobody chooses a number")
  b.send(px(0)); await until("an edit", () => a.of("edit").length === 1)
  assert.equal(a.of("edit")[0]!.entry.by.name, "Anna (2)")
  a.ws.close(); b.ws.close()
  const back = await hello(s, mini, { name: "Anna", secret: secretOf("other") })
  assert.equal(me(back).name, "Anna (2)", "as in the history")
  const { entry } = a.of("edit")[0]!
  c.send({ t: "undo", entry: entry.id, undone: true }); await until("undone", () => back.of("edit").length === 1)
  assert.equal(back.of("edit")[0]!.entry.turnedBy, "anna (3)"); assert.equal(back.of("edit")[0]!.entry.by.name, "Anna (2)")
  back.send({ t: "undo", entry: entry.id, undone: false }); await until("redone by its author", () => back.of("edit").length === 2)
  assert.equal(back.of("edit")[1]!.entry.turnedBy, undefined)
  // The agent in a page takes back what it drew itself, not its person
  back.send(px(3, { agent: "Browser agent" })); await until("the agent's edit", () => back.of("edit").length === 3)
  const line = back.of("edit")[2]!.entry
  back.send({ t: "undo", entry: line.id, undone: true, agent: "Browser agent" }); await until("undone by the agent", () => back.of("edit").length === 4)
  assert.equal(back.of("edit")[3]!.by.id, line.by.id); assert.equal(back.of("edit")[3]!.entry.turnedBy, undefined)
  await sleep(50)
  assert.notEqual(me(back).id, me(await hello(s, await s.create(), { secret: secretOf("other") })).id, "different in every mini")
})
