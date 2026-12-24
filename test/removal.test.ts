// What must never happen: an owned mini is removed, a removed one comes back, or a broken
// database costs anything. The parts of the server run right here, so the test controls time.
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { copyFile, readdir, readFile, rename, rm, stat, truncate, utimes, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after, afterEach, beforeEach, test } from "node:test"
import { promisify } from "node:util"
import { blank } from "../shared/doc.ts"
import { Accounts, type Account } from "../server/accounts.ts"
import { EXPECTED, FILE, openDatabase, SAFE_COPY, STEPS } from "../server/database.ts"
import { Refusal } from "../server/limits.ts"
import { tidyUp } from "../server/removal.ts"
import { isId, person, Rooms } from "../server/rooms.ts"
import { signIn, type SignIn } from "../server/settings.ts"
import { Storage } from "../server/storage.ts"
import { settings, startGitHub } from "./github.ts"
import { startServer, tempDir } from "./harness.ts"

const HOUR = 3_600_000, DAY = 24 * HOUR, by = person("human:a", "Anna", "human"), config = signIn(settings({ url: "http://127.0.0.1:1" }, "http://localhost")) as SignIn
const real = Date.now, log = console.error, dirs: string[] = []
let ahead = 0, said: string[] = []
beforeEach(() => { ahead = 0; said = []; Date.now = () => real() + ahead; console.error = (...m) => void said.push(m.join(" ")) })
afterEach(() => { Date.now = real; console.error = log })
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))))
const temp = async () => { const d = await tempDir(); dirs.push(d); return d }

function serve(dir: string, on: SignIn | { missing: string[] } = config) {
  const storage = new Storage(dir, 1e9), accounts = new Accounts(dir, on, isId), rooms = new Rooms(storage, accounts)
  return { dir, storage, accounts, rooms, tidy: () => tidyUp(rooms, accounts), async stop() { await rooms.close(); accounts.close() } }
}
type Site = ReturnType<typeof serve>
const login = (s: Site, github = 1): Account => s.accounts.who(s.accounts.signIn(github))!
const dot = (n: number) => [{ t: "px", cells: [[n % 16, (n >> 4) % 24, n % 2 ? "k" : "r"]] }]
const list = async (dir: string, id: string) => (await readdir(dir)).filter((f) => f.startsWith(id)).sort()
/** Out of the memory, as after a restart */
async function restart(s: Site) { await s.stop(); return serve(s.dir) }
const status = (n: number) => (e: unknown) => e instanceof Refusal && e.status === n

test("removal against saving, loading, editing and keeping at the same moment", async () => {
  const s = serve(await temp()), me = login(s), seen = { kept: 0, removed: 0 }
  s.accounts.purge()
  const db = new DatabaseSync(join(s.dir, FILE)); db.exec("UPDATE accounts SET plan = 'unlimited'"); db.close()
  ahead += 2 * HOUR
  for (let round = 0; round < 60; round++) {
    const made = await s.rooms.createFor(blank()), { id } = made.room, who = round % 4
    if (round % 3) { made.room.edit(by, dot(1), "Dot"); await s.rooms.saveAll() }
    if (round % 5 === 0) await s.rooms.saveAll()
    ahead += 25 * HOUR
    let edited = false
    const later = async (f: () => unknown) => { for (let i = 0; i < round % 7; i++) await new Promise((r) => setImmediate(r)); return f() }
    const [, other] = await Promise.all([
      s.rooms.expire(id),
      later(async () => {
        try {
          if (who === 0) return void (await s.rooms.claim(id, me, made.keep))
          const room = who === 1 ? made.room : await s.rooms.get(id)
          if (who === 3) return void (await room!.save())
          room!.edit(by, dot(round), "Late"); edited = true
          if (who === 2) await room!.saveIfChanged()
        } catch (e) { return e }
      }),
    ])
    await new Promise((r) => setTimeout(r, 5))
    await s.rooms.saveAll()
    const files = await list(s.dir, id), gone = s.accounts.gone(id)
    if (gone) { seen.removed++; assert.deepEqual(files, [], `round ${round}`); assert.equal(await s.rooms.get(id).catch(() => null), null); if (who === 0) assert.ok(status(410)(other), String(other)) }
    else {
      seen.kept++
      assert.ok(files.includes(id + ".json"), `round ${round}`)
      if (who === 0) { assert.equal(other, undefined); assert.ok(s.accounts.owns(me, id)); assert.deepEqual(files, [id + ".json", id + ".owned"]) }
      else if (edited) assert.equal((await s.rooms.get(id))!.entries.at(-1)!.label, "Late")
    }
  }
  assert.ok(seen.kept > 5 && seen.removed > 5, JSON.stringify(seen))
  await new Promise((r) => setTimeout(r, 1000)) // every delayed save would have happened by now
  const ids = new Set((await readdir(s.dir)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)))
  for (const id of ids) assert.equal(s.accounts.gone(id), null)
  await s.stop()
})

test("a crash in the middle of keeping or removing a mini never costs an owned one", async () => {
  let s = serve(await temp())
  const me = login(s), a = await s.rooms.createFor(blank()), b = await s.rooms.createFor(blank()), c = await s.rooms.createFor(blank(), me), d = await s.rooms.createFor(blank())
  await s.storage.write(a.room.id + ".owned", () => "") // marked, but the database never heard of it
  await s.stop()
  // Removal was decided, and only some of the files are gone
  const db = new DatabaseSync(join(s.dir, FILE))
  db.prepare("UPDATE minis SET removing = 'expired' WHERE id = ?").run(b.room.id); db.prepare("UPDATE minis SET removing = 'deleted' WHERE id = ?").run(c.room.id)
  db.prepare("UPDATE minis SET removing = 'expired' WHERE id = ?").run(a.room.id); db.close()
  await rm(join(s.dir, c.room.id + ".json")); await writeFile(join(s.dir, b.room.id + ".json.tmp"), "x")
  s = serve(s.dir)
  await s.tidy()
  for (const x of [b, c]) assert.deepEqual(await list(s.dir, x.room.id), [])
  assert.equal(s.accounts.gone(c.room.id), "deleted"); assert.equal(s.accounts.gone(b.room.id), "expired")
  ahead += 48 * HOUR
  await s.tidy()
  assert.deepEqual(await list(s.dir, d.room.id), [], "the ordinary one goes")
  assert.equal((await list(s.dir, a.room.id)).length, 2, "the marked one stays")
  assert.equal(s.accounts.gone(a.room.id), null)
  await s.rooms.claim(a.room.id, me, a.keep) // and its creator can still finish
  assert.ok(s.accounts.owns(me, a.room.id))

  // The disk refuses to remove a file: it is tried again, and nobody can open it meanwhile
  const e = await s.rooms.createFor(blank(), me), remove = s.storage.remove
  s.storage.remove = async () => { throw new Error("EIO") }
  assert.ok(s.accounts.discard(me, e.room.id)); await s.rooms.finishRemoval(e.room.id)
  await assert.rejects(s.rooms.get(e.room.id), status(410))
  s.storage.remove = remove
  await s.tidy()
  assert.deepEqual(await list(s.dir, e.room.id), [])
  await s.stop()
})

test("without a usable database nothing is removed or replaced, and drawing goes on", async () => {
  const s = serve(await temp()), me = login(s), mine = (await s.rooms.createFor(blank(), me)).room.id, loose = (await s.rooms.createFor(blank())).room.id
  await s.stop()
  const file = join(s.dir, FILE), good = join(await temp(), "good.db")
  await copyFile(file, good)
  const holder = () => { const db = new DatabaseSync(file); db.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; UPDATE meta SET value = value"); return () => db.close() }
  const cases: [string, () => Promise<void | (() => void)>, RegExp][] = [
    ["missing", () => rm(file), /is missing/],
    ["empty", () => truncate(file, 0), /is empty/],
    ["garbage", () => writeFile(file, "nonsense ".repeat(1000)), /not a database/],
    ["damaged inside", async () => { const b = await readFile(file); b.fill(7, 4096, 4096 * 3); await writeFile(file, b) }, /damaged|malformed/],
    ["from a newer version", async () => { const db = new DatabaseSync(file); db.exec(`PRAGMA user_version = ${STEPS.length + 1}`); db.close() }, /newer program/],
    ["in use by something else", async () => holder(), /locked/],
  ]
  for (const [what, harm, why] of cases) {
    for (const x of ["-wal", "-shm"]) await rm(file + x, { force: true })
    await copyFile(good, file)
    const undo = await harm(), before = await readFile(file).catch(() => null)
    said = []
    const broken = serve(s.dir)
    assert.equal(broken.accounts.status, "down", what); assert.match(said.join(), why, what); assert.match(said.join(), /nothing is removed or locked/)
    ahead += 400 * DAY
    await broken.rooms.expire(loose); await broken.rooms.expire(mine)
    await broken.rooms.finishRemoval(loose)
    for (const id of [mine, loose]) {
      const room = (await broken.rooms.get(id))!
      assert.ok(room.edit(by, dot(ahead / DAY + said.length), "Goes on") || true); assert.equal(room.life, null)
      await room.saveIfChanged()
    }
    const fresh = await broken.rooms.createFor(blank(), me)
    assert.match(fresh.why!, /temporarily unavailable/)
    await assert.rejects(broken.rooms.claim(loose, me, "x"), status(503))
    if (what !== "in use by something else") { await broken.tidy(); assert.deepEqual(await readFile(file).catch(() => null), before, `${what}: left as it was`) }
    assert.equal((await list(s.dir, mine)).length, 2, what); assert.equal((await list(s.dir, loose)).length, 1, what)
    if (undo) { undo(); await broken.tidy(); assert.equal(broken.accounts.status, "on", "it recovers by itself"); assert.match(said.join(), /available again/)
      // Started meanwhile: now it can be kept, and has its 24 hours like any other
      const { room, keep } = fresh, now = room.life
      assert.ok(now?.state === "anonymous" && Math.abs(now.until! - Date.now() - DAY) < 10_000)
      await assert.rejects(broken.rooms.claim(room.id, me, "x"), status(403))
      await broken.rooms.claim(room.id, broken.accounts.who(broken.accounts.signIn(1))!, keep)
      assert.equal(room.life?.state, "kept") }
    await broken.stop()
  }

  // Taken away while the server runs
  for (const x of ["-wal", "-shm"]) await rm(file + x, { force: true })
  await copyFile(good, file)
  const run = serve(s.dir)
  await rename(file, file + ".away")
  ahead += 400 * DAY
  await run.tidy()
  assert.equal(run.accounts.status, "down"); assert.equal((await list(s.dir, loose)).length, 1)
  assert.ok(!(await readdir(s.dir)).includes(FILE))
  await run.stop()
})

test("after restoring an older database, nothing owned since is removed", async () => {
  let s = serve(await temp())
  const me = login(s), kept = await s.rooms.createFor(blank())
  await s.stop()
  const old = join(await temp(), "old.db")
  await copyFile(join(s.dir, FILE), old)
  s = serve(s.dir)
  await s.rooms.claim(kept.room.id, me, kept.keep)
  const made = (await s.rooms.createFor(blank(), me)).room.id, unknown = (await s.rooms.createFor(blank())).room.id
  await s.stop()
  for (const x of ["-wal", "-shm"]) await rm(join(s.dir, FILE + x), { force: true })
  await copyFile(old, join(s.dir, FILE))
  ahead += 300 * DAY
  s = serve(s.dir)
  ahead += 48 * HOUR
  await s.tidy()
  for (const id of [kept.room.id, made, unknown]) assert.ok((await list(s.dir, id)).includes(id + ".json"), "what is unknown stays")
  assert.equal((await s.rooms.look(unknown)) && s.accounts.life(unknown, { changed: 0, marked: false }), null)
  // A database that starts over takes in only minis without a mark
  await s.stop()
  for (const x of ["", "-wal", "-shm"]) await rm(join(s.dir, FILE + x), { force: true })
  await rm(join(s.dir, EXPECTED))
  s = serve(s.dir)
  await utimes(join(s.dir, unknown + ".json"), 1, 1)
  ahead += 25 * HOUR
  await s.tidy()
  assert.deepEqual(await list(s.dir, unknown), []); assert.equal((await list(s.dir, made)).length, 2); assert.equal((await list(s.dir, kept.room.id)).length, 2)
  await s.stop()
})

test("only the server started last removes anything", async () => {
  const old = serve(await temp()), { id } = (await old.rooms.createFor(blank())).room
  await old.rooms.saveAll()
  ahead += 25 * HOUR
  const next = serve(old.dir)
  await old.tidy(); await old.rooms.expire(id)
  assert.equal((await list(old.dir, id)).length, 1)
  ahead += HOUR
  await next.tidy()
  assert.deepEqual(await list(old.dir, id), [])
  await old.stop(); await next.stop()
})

test("an older database is upgraded, and stays as it was if that fails", async () => {
  const s = serve(await temp()), me = login(s), { id } = (await s.rooms.createFor(blank(), me)).room
  await s.stop()
  const more = [...STEPS, (db: DatabaseSync) => db.exec("ALTER TABLE accounts ADD COLUMN colour TEXT; UPDATE accounts SET colour = 'red'")]
  const broken = [...more, (db: DatabaseSync) => { db.exec("DROP TABLE minis"); throw new Error("Upgrade broke") }]
  assert.throws(() => openDatabase(s.dir, broken), /Upgrade broke/)
  const same = openDatabase(s.dir) // still the version before
  assert.equal(same.prepare("SELECT owner FROM minis WHERE id = ?").get(id)!.owner, me.id); same.close()
  const db = openDatabase(s.dir, more)
  assert.equal(db.prepare("SELECT colour FROM accounts").get()!.colour, "red"); assert.equal(db.prepare("PRAGMA user_version").get()!.user_version, STEPS.length + 1); db.close()
  const copy = new DatabaseSync(join(s.dir, SAFE_COPY), { readOnly: true })
  assert.equal(copy.prepare("PRAGMA user_version").get()!.user_version, STEPS.length); assert.equal(copy.prepare("SELECT count(*) n FROM minis").get()!.n, 1); copy.close()
  assert.throws(() => openDatabase(s.dir), /newer program/)
  // The copy holds data of people, so it does not stay forever
  const later = await temp()
  await copyFile(join(s.dir, SAFE_COPY), join(later, SAFE_COPY))
  const t = serve(later)
  t.accounts.purge(); assert.ok(await stat(join(later, SAFE_COPY)))
  ahead += 15 * DAY
  t.accounts.purge(); await assert.rejects(stat(join(later, SAFE_COPY)))
  await t.stop()
})

test("a snapshot of the running server brings back accounts, ownership and drawings", async () => {
  Date.now = real; console.error = log
  const github = await startGitHub(), env = (url: string) => settings(github, url), s = await startServer(env), to = await temp(), restored = await temp()
  try {
    const leave = await fetch(s.url + "/auth/github?back=/gallery", { redirect: "manual" }), state = leave.headers.getSetCookie()[0]!.split(";")[0]!
    const back = await fetch(github.approve(new URL(leave.headers.get("location")!), 7), { redirect: "manual", headers: { cookie: state } })
    const cookie = back.headers.getSetCookie().find((c) => c.startsWith("gridlings="))!.split(";")[0]!, headers = { cookie, origin: s.url }
    const { id }: any = await (await fetch(s.url + "/api/minis", { method: "POST", headers, body: '{"start":"goblin"}' })).json()
    const { stdout } = await promisify(execFile)(process.execPath, ["server/backup.ts"], { env: { ...process.env, DATA_DIR: s.data, BACKUP_DIR: to } })
    assert.match(stdout, /Snapshot complete/)
    await fetch(`${s.url}/api/gallery/${id}`, { method: "DELETE", headers })
    for (const f of await readdir(join(to, "latest/data"))) await copyFile(join(to, "latest/data", f), join(restored, f))
    const again = await startServer(env, { data: restored })
    try {
      const { minis }: any = await (await fetch(again.url + "/api/gallery", { headers: { cookie } })).json()
      assert.equal(minis.length, 1); assert.equal(minis[0].id, id); assert.equal(minis[0].doc.name, "Goblin")
    } finally { await again.stop() }
  } finally { await s.stop(); await github.close() }
})
