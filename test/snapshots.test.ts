// Earlier versions: a drawing that was wiped or spoiled can be brought back, however busy it was since.
import "./env.ts"
import assert from "node:assert/strict"
import { randomInt } from "node:crypto"
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { deflateRawSync } from "node:zlib"
import { after, afterEach, beforeEach, test } from "node:test"
import { applyAll, blank, DEFAULT_PRINT, setTo, type Doc, type Op } from "../shared/doc.ts"
import { STARTERS } from "../shared/starters.ts"
import { LIMITS } from "../server/limits.ts"
import { change, person, Rooms, type Room } from "../server/rooms.ts"
import { EVERY_MS, MOST, sameDoc, sizeOf, Snapshots, thin, type Shot } from "../server/snapshots.ts"
import { onDisk, Storage } from "../server/storage.ts"
import { startServer, tempDir, until, visitor } from "./harness.ts"
import { Browser, withServer } from "./visit.ts"

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, real = Date.now, log = console.error, dirs: string[] = []
const anna = person("human:a", "Anna", "human"), ben = person("human:b", "Ben", "human"), yes = () => true
let ahead = 0, said: string[] = []
beforeEach(() => { ahead = 0; said = []; Date.now = () => real() + ahead; console.error = (...m) => void said.push(m.join(" ")) })
afterEach(() => { Date.now = real; console.error = log })
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))))
const temp = async () => { const d = await tempDir(); dirs.push(d); return d }
const dot = (n: number): Op[] => [{ t: "px", cells: [[n % 16, (n >> 4) % 24, "kr"[(n / 384 | 0) % 2]!]] }]
const wipe = (d: Doc): Op[] => [{ t: "px", cells: Array.from(d.cells, (_, i): [number, number, string] => [i % d.w, i / d.w | 0, "."]) }]
const shot = async (r: Room, n: number) => { const s = r.snapshots.list.at(n)!; return (await r.snapshots.read([s.id])).get(s.id)! }

/** As hard to compress as a drawing can be, and different every time */
const KEYS = [..."abcdefghijklmnop"]
const noise = (): Doc => ({
  name: Array.from({ length: 60 }, () => String.fromCharCode(randomInt(0x4e00, 0x9f00))).join(""), w: 64, h: 64,
  cells: Array.from({ length: 4096 }, () => KEYS[randomInt(16)]).join(""),
  palette: KEYS.map((key) => ({ key, name: Array.from({ length: 40 }, () => String.fromCharCode(randomInt(0x4e00, 0x9f00))).join(""), hex: "#" + randomInt(1 << 24).toString(16).padStart(6, "0"), height: +(randomInt(1, 30) * 0.2).toFixed(4) })),
  print: { ...DEFAULT_PRINT },
})

test("a wiped drawing comes back exactly, although more than 200 edits came after it", async () => {
  const dir = await temp(), rooms = new Rooms(new Storage(dir, 1e9)), room = await rooms.create(STARTERS.knight!)
  for (let i = 0; i < 20; i++) room.edit(anna, dot(i), "Draw")
  const good = room.doc
  ahead += 20 * MINUTE
  room.edit(ben, wipe(good), "Wipe")
  for (let i = 0; i < 250; i++) { ahead += 1000; room.edit(ben, dot(i), "Tiny") }
  assert.ok(!room.entries.some((e) => e.label === "Wipe"), "the history does not reach back that far")
  await rooms.saveAll()
  // Also after a restart
  const next = (await new Rooms(new Storage(dir, 1e9)).get(room.id))!, wanted = next.snapshots.list.find((s) => s.at > real() + 19 * MINUTE)!
  assert.equal(next.snapshots.list.length, 2)
  const spoiled = next.doc, heard: any[] = [], seen: any[] = []
  next.on("message", (m) => heard.push(m)); next.on("view", (m) => seen.push(m))
  const entry = (await next.restore(anna, wanted.id, yes))!
  assert.deepEqual(next.doc, good)
  assert.equal(entry.restored, wanted.at); assert.match(entry.label, /^Restored the version from .* \(UTC\)$/); assert.equal(entry.by.name, "Anna")
  assert.equal(heard.filter((m) => m.t === "edit").length, 1, "live for those who draw"); assert.equal(seen.filter((m) => m.t === "change").length, 1, "and who look")
  // Undone from the history
  next.setUndone(ben, entry.id, true); assert.deepEqual(next.doc, spoiled); assert.equal(entry.turnedBy, "Ben")
  next.setUndone(anna, entry.id, false); assert.deepEqual(next.doc, good)
  // And long after that, from the copy made before it
  for (let i = 0; i < 250; i++) next.edit(ben, dot(i + 3), "Tiny")
  const copy = next.snapshots.list.filter((s) => s.before)
  assert.equal(copy.length, 1)
  await next.restore(ben, copy[0]!.id, yes); assert.deepEqual(next.doc, spoiled)
  await next.saveIfChanged(); next.close()
})

test("24 hours of constant editing push out nothing from the start", async () => {
  const dir = await temp(), rooms = new Rooms(new Storage(dir, 1e9)), room = await rooms.create(STARTERS.knight!), start = room.doc
  for (let m = 0; m < 24 * 60; m++) { room.edit(ben, m % 7 ? dot(m) : wipe(room.doc), "Again"); room.edit(ben, dot(m + 1), "Again"); ahead += MINUTE }
  assert.ok(room.snapshots.list.length > 90 && room.snapshots.list.length <= MOST.day, String(room.snapshots.list.length))
  assert.deepEqual(await shot(room, -1), start)
  // Then a year of it
  for (let h = 0; h < 366 * 24; h += 3) { ahead += 3 * HOUR; room.edit(ben, dot(h), "On") }
  const ages = room.snapshots.list.map((s) => Date.now() - s.at)
  assert.ok(ages.filter((a) => a > DAY && a <= 30 * DAY).length >= 28); assert.ok(ages.filter((a) => a > 30 * DAY).length >= 11 && ages.length <= MOST.day + MOST.daily + MOST.monthly)
  await room.saveIfChanged()
  assert.equal((await stat(join(dir, room.id + ".snaps"))).size, sizeOf(room.snapshots.list as Shot[]))
  room.close()
})

test("restoring now and then does not stop the regular versions", async () => {
  const rooms = new Rooms(new Storage(await temp(), 1e9)), room = await rooms.create(STARTERS.knight!)
  room.edit(anna, dot(1), "Draw")
  const first = room.snapshots.list[0]!.id
  for (let i = 0; i < 30; i++) { ahead += 5 * MINUTE; room.edit(anna, [{ t: "name", name: `Name ${i}` }], "Renamed"); await room.restore(ben, first, yes) }
  assert.ok(room.snapshots.list.filter((s) => !s.before).length >= 9)
  assert.equal(room.snapshots.list.filter((s) => s.before).length, MOST.before)
  await room.saveIfChanged(); room.close()
})

test("a copy made by restoring does not stand in for the regular version", async () => {
  const rooms = new Rooms(new Storage(await temp(), 1e9)), room = await rooms.create(STARTERS.knight!)
  room.edit(anna, dot(1), "Draw"); const first = room.snapshots.list[0]!.id, good = room.doc
  // Somebody looks at the first version and goes back at once. So far only the copy has the finished drawing.
  ahead += 5 * MINUTE
  room.setUndone(anna, (await room.restore(anna, first, yes))!.id, true); assert.deepEqual(room.doc, good)
  // Hours later it is wiped, and then all copies are pushed out.
  ahead += 6 * HOUR
  room.edit(ben, wipe(good), "Wipe")
  for (let i = 0; i < 24; i++) { ahead += 2 * MINUTE; room.edit(ben, [{ t: "name", name: `Name ${i}` }], "Renamed"); await room.restore(ben, first, yes) }
  const docs = await room.snapshots.read(room.snapshots.list.map((s) => s.id))
  assert.ok([...docs.values()].some((d) => sameDoc(d, good)))
  await room.saveIfChanged(); room.close()
})

test("a clock that is set back neither stops new versions nor lets every edit make one", async () => {
  const rooms = new Rooms(new Storage(await temp(), 1e9)), room = await rooms.create(STARTERS.knight!)
  for (let i = 0; i < 30; i++) { room.edit(anna, dot(i), "Draw"); ahead += 16 * MINUTE }
  room.edit(anna, dot(31), "Draw"); const before = room.snapshots.list.length
  ahead -= 3 * MINUTE; for (let i = 0; i < 100; i++) { ahead += 500; room.edit(ben, dot(i + 40), "Tiny") }
  assert.equal(room.snapshots.list.length, before)
  ahead -= 40 * DAY; for (let i = 0; i < 100; i++) { ahead += 500; room.edit(ben, dot(i + 90), "Tiny") }
  assert.equal(room.snapshots.list.length, before + 1)
  await room.saveIfChanged(); room.close()
})

test("of a day, its first version stays, and of 30 days the first of those", () => {
  const start = Math.floor(real() / (30 * DAY)) * 30 * DAY, shots = Array.from({ length: 75 * 4 }, (_, i): Shot => ({ id: i, at: start + i * 6 * HOUR + 1000, hash: "h" + i, bytes: 100 }))
  // Seen at the end of day 75: all of the last day, the first of each day before it, and the first of the first period
  let kept: Shot[] = []
  for (const s of shots) kept = thin([...kept, s], s.at)
  const now = shots.at(-1)!.at, ids = kept.map((s) => s.id), recent = shots.filter((s) => now - s.at < DAY).map((s) => s.id)
  assert.deepEqual(ids.slice(-recent.length), recent)
  assert.ok(ids.slice(0, -recent.length).every((id) => id % 4 === 0), "the first of its day")
  assert.equal(ids[0], 0, "the very first"); assert.ok(ids.includes(30 * 4), "the first of the second period")
})

test("undoing a restore that no edit could make leaves alone what others drew since", async () => {
  const rooms = new Rooms(new Storage(await temp(), 1e9)), room = await rooms.create(STARTERS.knight!)
  const high = (height: number): Op[] => [{ t: "swatch", swatch: { ...STARTERS.knight!.palette[0]!, height } }]
  room.edit(anna, [{ t: "print", patch: { layer: 0.32 } }], "Layer"); room.edit(anna, high(6), "Height")
  const odd = room.doc, { w, h } = odd; assert.equal(odd.palette[0]!.height, 6.08, "rounded to layers, and more than can be entered")
  ahead += 20 * MINUTE; room.edit(anna, high(1), "Height"); room.edit(anna, dot(0), "Draw")
  const later = room.doc, entry = (await room.restore(ben, room.snapshots.list[0]!.id, yes))!
  assert.ok(sameDoc(room.doc, odd))
  room.edit(anna, [{ t: "swatch", swatch: { key: "z", name: "New", hex: "#123456", height: 0.56 } }, { t: "px", cells: [[w - 1, h - 1, "z"], [w - 2, h - 1, "r"]] }], "Later")
  room.setUndone(ben, entry.id, true)
  assert.equal(room.doc.cells.at(-1), "z"); assert.equal(room.doc.cells.at(-2), "r"); assert.equal(room.doc.cells[0], later.cells[0]); assert.deepEqual(room.doc.palette.slice(0, later.palette.length), later.palette)
  // A name, a setting and a colour that the restore did not touch stay as others made them
  const colour = { ...later.palette[1]!, hex: "#abcdef" }
  room.setUndone(ben, entry.id, false); assert.equal(room.doc.palette[0]!.height, 6.08)
  room.edit(anna, [{ t: "name", name: "Mine" }, { t: "print", patch: { baseDiameter: 40 } }, { t: "swatch", swatch: colour }], "Later")
  room.setUndone(ben, entry.id, true)
  assert.equal(room.doc.name, "Mine"); assert.equal(room.doc.print.baseDiameter, 40); assert.equal(room.doc.palette[1]!.hex, "#abcdef"); assert.equal(room.doc.palette[0]!.height, later.palette[0]!.height)
  await room.saveIfChanged(); room.close()
})

test("undoing a restore keeps what was drawn since, also with a colour that had to move", async () => {
  const rooms = new Rooms(new Storage(await temp(), 1e9)), room = await rooms.create(STARTERS.knight!), { w, h, palette } = room.doc
  room.edit(anna, [{ t: "unswatch", key: palette[1]!.key }], "Removed"); const after = room.doc
  const entry = (await room.restore(ben, room.snapshots.list[0]!.id, yes))!; assert.deepEqual(room.doc, STARTERS.knight)
  room.edit(anna, [{ t: "px", cells: [[w - 1, h - 1, palette.at(-1)!.key]] }], "Later")
  room.setUndone(ben, entry.id, true)
  assert.equal(room.doc.cells.at(-1), palette.at(-1)!.key); assert.equal(room.doc.cells.slice(0, -1), after.cells.slice(0, -1)); assert.deepEqual(room.doc.palette, after.palette)
  await room.saveIfChanged(); room.close()
})

test("while the versions cannot be stored, not every edit tries again", async () => {
  const storage = new Storage(await temp(), 1e9), rooms = new Rooms(storage), room = await rooms.create(STARTERS.knight!), replace = storage.replace
  let tries = 0
  storage.replace = async () => { tries++; throw new Error("ENOSPC") }
  for (let i = 0; i < 50; i++) { room.edit(anna, dot(i), "Draw"); await new Promise((r) => setImmediate(r)) }
  assert.equal(tries, 1); await room.save(); assert.equal(room.unsaved, false)
  storage.replace = replace; await room.saveIfChanged(); assert.ok(room.saved); room.close()
})

test("all of them fit, even of the largest drawings, and above the limit the one missed least goes", async () => {
  const at = Date.now(), dir = await temp(), storage = new Storage(dir, 1e9), id = "brave-owl-abcdef", s = await Snapshots.open(storage, id)
  // As full as it gets: a year of days, one busy day, and ten restores
  const times = [...Array.from({ length: 400 }, (_, d) => at - (400 - d) * DAY), ...Array.from({ length: 97 }, (_, q) => at + q * EVERY_MS)], end = at + 97 * EVERY_MS
  for (const t of times) s.beforeChange(noise(), t)
  for (let i = 0; i < 10; i++) s.beforeRestore(noise(), end + i)
  const all = s.list as Shot[], count = (f: (s: Shot) => boolean) => all.filter(f).length
  assert.equal(count((x) => !!x.before), MOST.before); assert.ok(count((x) => !x.before && end - x.at < DAY) >= 95); assert.ok(all.length >= 145, String(all.length))
  const size = sizeOf(all), largest = Math.max(...all.map((x) => x.bytes))
  assert.ok(largest > 4500, String(largest)); assert.ok(size <= LIMITS.snapshotBytes, `${size} bytes`)
  assert.ok((largest + 120) * (MOST.day + MOST.daily + MOST.monthly + MOST.before) + 100 < LIMITS.snapshotBytes, "also if every single one was the largest")
  await s.store(); assert.ok((await stat(join(dir, id + ".snaps"))).size <= LIMITS.snapshotBytes)

  const some = [0, 100, 101, 300, 900].map((m, i): Shot => ({ id: i, at: at + m * MINUTE, hash: "h" + i, bytes: 1000 }))
  assert.deepEqual(thin(some, at + 900 * MINUTE, 4600).map((x) => x.id), [0, 2, 3, 4])
})

test("any two drawings lead to each other exactly, also with 16 colours in another order", () => {
  const knight = STARTERS.knight!, full = noise(), turned = { ...full, palette: full.palette.toReversed() }, other = { ...noise(), palette: noise().palette.map((s, i) => ({ ...s, key: "ABCDEFGHIJKLMNOP"[i]! })) }
  other.cells = other.cells.toUpperCase()
  const odd = { ...full, palette: full.palette.map((s, i) => (i ? s : { ...s, height: 0.123456 })) }
  const all = [knight, blank(), blank(8, 64), full, turned, other, odd, { ...knight, name: "", print: { ...knight.print, stand: "none" as const } }]
  for (const a of all) for (const b of all) {
    if (sameDoc(a, b)) continue
    const { ops, back } = change(a, b)
    assert.ok(ops.length && back.length)
    assert.ok(sameDoc(applyAll(a, ops).doc, b) && sameDoc(applyAll(b, back).doc, a))
  }
  // With edits that open pages know already, unless a colour would have to go and come back
  const more = { ...knight, name: "More", w: 20, cells: ".".repeat(20 * knight.h), palette: [...knight.palette, { key: "z", name: "Z", hex: "#123456", height: 1 }] }
  for (const [a, b] of [[knight, more], [more, knight]] as const) assert.ok(!change(a, b).ops.some((o) => o.t === "look"))
  assert.ok(change(full, turned).ops.some((o) => o.t === "look"))
  assert.ok(setTo(full, turned).length)
})

test("six restores in ten minutes, for everyone together", async () => {
  const dir = await temp(), rooms = new Rooms(new Storage(dir, 1e9)), room = await rooms.create(STARTERS.knight!)
  room.edit(anna, dot(1), "Draw"); const { id } = room.snapshots.list[0]!
  for (let i = 0; i < LIMITS.restores; i++) { await room.restore(i % 2 ? anna : ben, id, yes); room.edit(anna, dot(i + 2), "Draw") }
  await assert.rejects(room.restore(ben, id, yes), /restored 6 times in the last 10 minutes\. Try again in 10 minutes/)
  for (let i = 0; i < 210; i++) room.edit(ben, dot(i), "Tiny")
  await rooms.saveAll()
  const next = (await new Rooms(new Storage(dir, 1e9)).get(room.id))!
  await assert.rejects(next.restore(ben, id, yes), /restored 6 times/, "also after a restart"); next.close()
  ahead += 10 * MINUTE + 1000
  assert.ok(await room.restore(ben, id, yes))
  await assert.rejects(room.restore(ben, id, yes), /already looks like this/)
  await assert.rejects(room.restore(ben, 12345, yes), /not kept any more/)
  room.edit(anna, dot(5), "Draw")
  assert.equal(await room.restore(ben, id, () => false), null, "not if the link was replaced while it was read")
  await room.saveIfChanged(); room.close()
})

test("when the storage is full, drawing goes on and the versions that are there stay", async () => {
  const dir = await temp(), storage = new Storage(dir, 1e9), rooms = new Rooms(storage), room = await rooms.create(STARTERS.knight!)
  for (let i = 0; i < 4; i++) { room.edit(anna, dot(i), "Draw"); ahead += 20 * MINUTE }
  await rooms.saveAll()
  const before = room.snapshots.list.map((s) => s.id), size = async () => (await stat(join(dir, room.id + ".snaps"))).size, was = await size()
  const all = await Promise.all((await readdir(dir)).map(async (f) => onDisk((await stat(join(dir, f))).size)))
  assert.equal(storage.used, all.reduce((a, b) => a + b, 0), "they count, like every other file")
  Object.defineProperty(storage, "full", { get: () => true })
  for (let i = 0; i < 60; i++) { room.edit(anna, dot(i + 9), "Draw"); ahead += 20 * MINUTE }
  await rooms.saveAll()
  const now = new Set(room.snapshots.list.map((s) => s.id))
  assert.ok(before.every((id) => now.has(id))); assert.equal(room.unsaved, false); assert.equal(room.rev > 50, true)
  assert.ok(onDisk(await size()) <= onDisk(was), "they take no more room than before")
  // One can still be restored
  assert.ok(await room.restore(ben, before.at(-1)!, yes))
  await room.saveIfChanged(); room.close()
})

test("a damaged file does not stop the mini, and is not written over", async () => {
  const dir = await temp(), rooms = new Rooms(new Storage(dir, 1e9)), room = await rooms.create(STARTERS.knight!), file = join(dir, room.id + ".snaps")
  room.edit(anna, dot(1), "Draw"); await rooms.saveAll()
  const broken = (await readFile(file)).subarray(0, 300)
  await writeFile(file, broken)
  let next = (await new Rooms(new Storage(dir, 1e9)).get(room.id))!
  assert.deepEqual(next.doc, room.doc); assert.equal(next.snapshots.list.length, 0); assert.match(said.join("\n"), /cannot be read/)
  assert.deepEqual(await readFile(file), broken, "left as it is")
  next.edit(anna, dot(2), "Draw"); await next.saveIfChanged()
  assert.deepEqual(await readFile(file + ".damaged"), broken); assert.match(said.join("\n"), /is now called/)
  assert.equal(next.snapshots.list.length, 1); next.close()
  // One damaged drawing costs only that one
  const whole = await readFile(file); whole.fill(7, whole.length - 40); await writeFile(file, whole)
  next = (await new Rooms(new Storage(dir, 1e9)).get(room.id))!
  await assert.rejects(next.restore(anna, next.snapshots.list[0]!.id, yes), /damaged and cannot be restored/)
  // For now only unreadable: what is in it is added once it can be read
  const good = await rooms.create(STARTERS.knight!); good.edit(anna, dot(1), "Draw"); await rooms.saveAll()
  const storage = new Storage(dir, 1e9), bytes = storage.bytes, replace = storage.replace
  storage.bytes = async () => { throw new Error("EIO") }; storage.replace = async () => { throw new Error("EIO") }
  next = (await new Rooms(storage).get(good.id))!
  ahead += 20 * MINUTE; next.edit(anna, dot(2), "Draw"); await next.saveIfChanged()
  assert.equal(next.snapshots.stored, false); assert.equal(next.unsaved, false, "the drawing is saved all the same")
  storage.bytes = bytes; storage.replace = replace
  await next.saveIfChanged()
  assert.equal(next.snapshots.list.length, 2); assert.deepEqual(await shot(next, -1), STARTERS.knight); next.close()
})

test("over the wire: anyone who draws may restore, on owned minis too, and they go with the mini", () => withServer(async (s) => {
  const owner = await new Browser(s).signIn(101)
  for (const mini of [(await owner.create("knight")).id, (await new Browser(s).create("knight")).id]) {
    const a = await s.join(mini), b = await s.join(mini, "Ben", visitor()), start = a.of("welcome")[0]!.doc
    a.send({ t: "edit", mid: "w", ops: wipe(start), label: "Wipe" }); await until("wiped", () => b.of("edit").length === 1)
    b.send({ t: "versions" }); await until("the list", () => b.of("versions").length)
    const [v] = b.of("versions")[0]!.list
    b.send({ t: "version", ids: [v!.id, 5, "x"] }); await until("the pictures", () => b.of("version").length === 2)
    assert.deepEqual(b.of("version").find((m) => m.id === v!.id)!.doc, start); assert.equal(b.of("version").find((m) => m.id === 5)!.doc, undefined)
    assert.equal(a.of("version").length + a.of("versions").length, 0, "only who asked"); assert.equal(a.of("edit").length, 1)
    b.send({ t: "restore", id: v!.id }); await until("everyone has it back", () => a.of("edit").length === 2 && b.of("versions").length === 2)
    assert.equal(a.of("edit")[1]!.entry.restored, v!.at); assert.equal(a.of("edit")[1]!.by.name, "Ben")
    assert.deepEqual((await (await fetch(`${s.url}/api/minis/${mini}/mini.3mf`)).arrayBuffer()).byteLength > 1000, true)
    await until("stored", async () => (await readdir(s.data)).includes(mini + ".snaps"))
    if (mini === (await owner.gallery())[0]?.id) await owner.go("DELETE", `/api/gallery/${mini}`)
    else { await s.leave(); await s.advance(25 * HOUR) }
    await until("nothing is left", async () => !(await readdir(s.data)).some((f) => f.startsWith(mini)))
  }
}))

test("an open page from before the update still gets a drawing it cannot be led to", async () => {
  const data = await temp(), id = "brave-owl-abc234", odd = { ...STARTERS.knight!, palette: STARTERS.knight!.palette.map((p, i) => (i ? p : { ...p, height: 0.123456 })) }
  await writeFile(join(data, id + ".json"), JSON.stringify({ doc: odd, rev: 3, entries: [] }))
  const s = await startServer({}, { data })
  try {
    const now = await s.join(id), old = s.open(id)
    await until("open", () => old.ws.readyState === 1); old.send({ t: "hello", id: "old", name: "Old" }); await until("welcome", () => old.of("welcome").length)
    now.send({ t: "edit", mid: "1", ops: [{ t: "swatch", swatch: { ...odd.palette[0]!, height: 2 } }], label: "Height" }); await until("both", () => old.of("edit").length === 1)
    now.send({ t: "versions" }); await until("the list", () => now.of("versions").length)
    now.send({ t: "restore", id: now.of("versions")[0]!.list[0]!.id }); await until("restored", () => now.of("edit").length === 2)
    await until("the old page connects again", () => old.closed)
    assert.equal((await s.join(id)).of("welcome")[0]!.doc.palette[0]!.height, 0.123456)
  } finally { await s.stop() }
})
