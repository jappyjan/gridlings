// The snapshot command while minis and a SQLite database are being written, and the way back.
import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import { chmod, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after, test } from "node:test"
import { promisify } from "node:util"
import { startServer, tempDir, until, type Client } from "./harness.ts"

const stored = (mini: string, c: Client) => ["DELETE.db", "WAL.db", mini + ".json", mini + ".links", mini + ".snaps", c.of("welcome")[0]!.view + ".link"].sort()

const run = promisify(execFile), dirs: string[] = []
const temp = async () => { const d = await tempDir(); dirs.push(d); return d }
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))))
const backup = (DATA_DIR: string, BACKUP_DIR?: string) => {
  const env: Record<string, string | undefined> = { ...process.env, DATA_DIR, BACKUP_DIR }
  return run(process.execPath, ["server/backup.ts"], { env }).then(({ stdout }) => ({ code: 0, text: stdout }), (e) => ({ code: e.code as number, text: String(e.stderr) }))
}
/** Runs the command from the README as it stands there, only with other folders and without Docker. */
async function restore(work: string, data: string) {
  const script = /sh -euc '([^']+)'/.exec(await readFile("README.md", "utf8"))![1]!
  const here = script.replaceAll("/tmp/r", join(await temp(), "r")).replaceAll("/work/", work + "/").replaceAll(/(?<= )\/data(?=[ \/\n])/g, data).replace(/ && chown .*/, "")
  assert.ok(here.includes(`find ${data} -mindepth 1 -delete`) && !/ \/(data|work)\b/.test(here))
  return run("sh", ["-euc", here]).then((r) => r.stdout, (e) => { throw new Error(String(e.stdout)) })
}
const exists = (p: string) => stat(p).then(() => true, () => false)

/** Two tables that every transaction keeps equal, written all the time. */
const WRITER = `
  const { DatabaseSync } = require("node:sqlite"), db = new DatabaseSync(process.argv[1])
  db.exec("PRAGMA journal_mode = " + process.argv[2] + "; PRAGMA busy_timeout = 20000; CREATE TABLE a (n INTEGER, t TEXT); CREATE TABLE b (n INTEGER, t TEXT)")
  setTimeout(() => process.exit(), 60000) // should nobody be left to stop it
  let n = 0
  const step = () => {
    db.exec("BEGIN IMMEDIATE")
    for (let i = 0; i < 20; i++) { db.prepare("INSERT INTO a VALUES (?, ?)").run(++n, "x".repeat(500)); db.prepare("INSERT INTO b VALUES (?, ?)").run(n, "x".repeat(500)) }
    db.exec("COMMIT")
    setTimeout(step, 3)
  }
  step()`

test("a snapshot under write load is consistent, and a server starts from its archive", async () => {
  const s = await startServer(), to = await temp(), writers = ["WAL", "DELETE"].map((mode) => spawn(process.execPath, ["-e", WRITER, join(s.data, `${mode}.db`), mode], { stdio: "ignore" }))
  let draw: NodeJS.Timeout | undefined
  try {
    const mini = await s.create("knight"), c = await s.join(mini)
    let i = 0
    draw = setInterval(() => c.send({ t: "edit", mid: `m${i}`, ops: [{ t: "px", cells: [[i % 18, 0, "skbyr"[(i++ / 18 | 0) % 5]]] }], label: "Draw" }), 5)
    const rows = (file: string) => { try { const db = new DatabaseSync(file, { readOnly: true, timeout: 20_000 }); try { return db.prepare("SELECT count(*) n FROM a").get()!.n as number } finally { db.close() } } catch { return 0 } }
    await until("the writers have started", () => rows(join(s.data, "WAL.db")) > 100 && rows(join(s.data, "DELETE.db")) > 100)
    for (let round = 0; round < 2; round++) {
      const r = await backup(s.data, to)
      assert.equal(r.code, 0, r.text)
      assert.match(r.text, /Snapshot complete: 6 files/)
      assert.deepEqual(await readdir(to), ["latest"])
      assert.deepEqual((await readdir(join(to, "latest", "data"))).sort(), stored(mini, c))
      for (const mode of ["WAL", "DELETE"]) {
        const db = new DatabaseSync(join(to, "latest", "data", mode + ".db"), { readOnly: true })
        assert.equal(Object.values(db.prepare("PRAGMA integrity_check").get()!)[0], "ok")
        const [a, b] = ["a", "b"].map((t) => db.prepare(`SELECT count(*) n, max(n) top FROM ${t}`).get()!) as [any, any]
        assert.deepEqual({ ...a }, { ...b }); assert.ok(a.n >= 100 && a.n === a.top && a.n % 20 === 0)
        db.close()
        await rm(join(to, "latest", "data", mode + ".db-shm"), { force: true }); await rm(join(to, "latest", "data", mode + ".db-wal"), { force: true })
      }
    }
    clearInterval(draw)

    // As Coolify does it: the whole volume in one archive. Then the steps from the README.
    const place = await temp(), restored = await temp(), archive = join(place, "backup.tar.gz")
    await writeFile(join(restored, "present.json"), "1")
    // An archive of something else must not cost the data that is there.
    await run("tar", ["-czf", archive, "-C", s.data, mini + ".json"])
    await assert.rejects(restore(place, restored), /holds no snapshot/)
    assert.deepEqual(await readdir(restored), ["present.json"])
    await run("tar", ["-czf", archive, "-C", to, "."])
    assert.match(await restore(place, restored), /"files": 6/)
    assert.deepEqual((await readdir(restored)).sort(), stored(mini, c))
    assert.match((await run("tar", ["-tzf", join(place, "data-before-restore.tar.gz")])).stdout, /present\.json/)
    // Doing it again must not replace the copy of the old data.
    await assert.rejects(restore(place, restored), /Move it away/)
    const again = await startServer({}, { data: restored })
    try {
      const m = await again.tool("get_mini", { mini })
      assert.equal(m.name, "Knight"); assert.equal(m.height, 25)
      assert.equal(m.rows[5], (await s.tool("get_mini", { mini })).rows[5])
      assert.ok((await again.tool("undo", { mini })).rows)
    } finally { await again.stop() }
  } finally {
    clearInterval(draw)
    for (const w of writers) w.kill("SIGKILL")
    await s.stop()
  }
})

test("a failed snapshot says why, exits with an error and keeps the last one", async () => {
  const data = await temp(), to = await temp(), kept = join(to, "latest", "data", "a.json"), fails = async (why: RegExp, ...args: [string, string?]) => {
    const r = await backup(...args)
    assert.equal(r.code, 1); assert.match(r.text, /^Backup failed\./m); assert.match(r.text, why)
  }
  await writeFile(join(data, "a.json"), "1")
  assert.equal((await backup(data, to)).code, 0)

  // Something in the data cannot be copied
  const bad = join(data, "bad.db")
  await writeFile(bad, Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(5000, 7)]))
  await writeFile(join(data, "a.json"), "2")
  await fails(/bad\.db/, data, to)
  assert.equal(await readFile(kept, "utf8"), "1"); assert.deepEqual(await readdir(to), ["latest"])
  await rm(bad)

  await fails(/does not exist/, data, join(to, "nowhere"))
  await fails(/must not contain/, data, join(data, "backup"))
  await fails(/no data in/, join(data, "nowhere"), to)
  if (!(await exists("/backup"))) await fails(/\/backup does not exist/, data)
  await fails(/is empty, but the last snapshot is not/, await temp(), to)
  assert.equal(await readFile(kept, "utf8"), "1")

  // Two at the same time, and one that was killed in the middle
  await mkdir(join(to, "next"))
  await fails(/Another snapshot/, data, to)
  await utimes(join(to, "next"), 1, 1)
  assert.equal((await backup(data, to)).code, 0)
  assert.equal(await readFile(kept, "utf8"), "2")
  // One that was killed between the two renames: what it had set aside is the last snapshot again
  await rename(join(to, "latest"), join(to, "previous"))
  await fails(/is empty, but the last snapshot is not/, await temp(), to)
  assert.deepEqual(await readdir(to), ["latest"]); assert.equal(await readFile(kept, "utf8"), "2")
  if (process.getuid?.() !== 0) {
    await chmod(to, 0o500)
    await fails(/not writable/, data, to)
    await chmod(to, 0o700)
  }
})
