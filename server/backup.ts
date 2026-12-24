// Copies DATA_DIR to a second volume while the server keeps running: node server/backup.ts
//
// Minis are replaced as a whole when they are saved, so a plain copy of each is always
// complete. SQLite databases are copied by SQLite itself. The new snapshot replaces the old
// one only when it is finished. README.md says how to schedule this and how to restore.
import { copyFile, mkdir, open, readdir, readFile, rename, rm, stat, statfs, utimes, writeFile } from "node:fs/promises"
import { dirname, join, relative, resolve } from "node:path"
import { backup, DatabaseSync } from "node:sqlite"
import { EXPECTED, FILE, SAFE_COPY } from "./database.ts"

const FROM = resolve(process.env.DATA_DIR ?? join(import.meta.dirname, "../data"))
const TO = resolve(process.env.BACKUP_DIR ?? "/backup")
const latest = join(TO, "latest"), next = join(TO, "next"), previous = join(TO, "previous")

class Failed extends Error {}
const there = (path: string) => stat(path).then(() => true, () => false)
const code = (e: unknown) => (e as NodeJS.ErrnoException)?.code
const inside = (a: string, b: string) => !relative(b, a).startsWith("..")

async function checkPlaces() {
  if (inside(FROM, TO) || inside(TO, FROM)) throw new Failed(`${TO} and ${FROM} must not contain each other.`)
  if (!(await stat(FROM).catch(() => null))?.isDirectory()) throw new Failed(`There is no data in ${FROM}. Check DATA_DIR.`)
  if (!(await stat(TO).catch(() => null))?.isDirectory()) throw new Failed(`${TO} does not exist. Add a volume mounted there.`)
  // Without a volume the folder is part of the container: the snapshot would vanish with it, unnoticed.
  const mounts = process.env.BACKUP_DIR ? null : await readFile("/proc/self/mountinfo", "utf8").catch(() => null)
  if (mounts && !mounts.split("\n").some((l) => l.split(" ")[4] === TO)) throw new Failed(`No volume is mounted at ${TO}. Add one, then deploy again.`)
}

/** One at a time. A run that was killed leaves its folder behind, but no longer touches it. */
async function begin() {
  const age = await stat(next).then((s) => Date.now() - s.mtimeMs, () => null)
  if (age !== null && age < 60_000) throw new Failed("Another snapshot is being made right now.")
  // The last run may have been stopped between the two renames.
  if (!(await there(latest)) && (await there(previous))) await rename(previous, latest)
  for (const old of [next, previous]) await rm(old, { recursive: true, force: true })
  await mkdir(next).catch((e) => {
    throw new Failed(code(e) === "EACCES" ? `${TO} is not writable. It must belong to the user "node" (1000).` : `Could not write to ${TO}: ${(e as Error).message}`)
  })
  setInterval(() => void utimes(next, new Date(), new Date()).catch(() => {}), 10_000).unref()
}

type File = { path: string; size: number; sqlite: boolean }
async function list(): Promise<File[]> {
  const files: File[] = []
  for (const f of await readdir(FROM, { recursive: true, withFileTypes: true })) {
    const path = join(f.parentPath, f.name)
    if (!f.isFile() || f.name.endsWith(".tmp") || f.name === SAFE_COPY) continue // that one would keep deleted accounts for twice as long
    try {
      const file = await open(path)
      try {
        const { buffer } = await file.read(Buffer.alloc(16), 0, 16, 0)
        files.push({ path, size: (await file.stat()).size, sqlite: buffer.toString("latin1") === "SQLite format 3\0" })
      } finally { await file.close() }
    } catch (e) { if (code(e) !== "ENOENT") throw e } // removed since it was listed
  }
  // These belong to a database and are part of its copy.
  const parts = new Set(files.filter((f) => f.sqlite).flatMap((f) => ["-wal", "-shm", "-journal"].map((x) => f.path + x)))
  // Databases last: they know who owns a mini, and must not be older than the drawings.
  return files.filter((f) => !parts.has(f.path)).sort((a, b) => Number(a.sqlite) - Number(b.sqlite))
}

async function copyDatabase(from: string, to: string) {
  const db = new DatabaseSync(from, { readOnly: true, timeout: 30_000 })
  // All pages in one go: in several steps it would start over whenever the server writes in between.
  try { await backup(db, to, { rate: 0x7fffffff }) } finally { db.close() }
  const copy = new DatabaseSync(to)
  try {
    const result = Object.values(copy.prepare("PRAGMA quick_check(1)").get() ?? {})[0]
    if (result !== "ok") throw new Failed(`The copy of ${from} is damaged: ${result}`)
  } finally { copy.close() }
  for (const x of ["-wal", "-shm"]) await rm(to + x, { force: true })
}

async function run() {
  await checkPlaces()
  await begin()
  try {
    const files = await list(), bytes = files.reduce((n, f) => n + f.size, 0)
    if (!files.length && (await readdir(join(latest, "data")).catch(() => [])).length) throw new Failed(`${FROM} is empty, but the last snapshot is not. The last snapshot was kept. Check the volume at ${FROM}.`)
    // The last snapshot may be the only one that still knows who owns what.
    if ((await there(join(FROM, EXPECTED))) && !files.some((f) => f.sqlite && f.path === join(FROM, FILE))) throw new Failed(`${join(FROM, FILE)} is missing or damaged. The last snapshot was kept. Restore the database from it, see README.md.`)
    const disk = await statfs(TO), free = disk.bavail * disk.bsize
    const needed = bytes * 1.1 + 10e6 // some room to spare
    if (free < needed) throw new Failed(`Not enough space in ${TO}: a snapshot needs ${mb(needed)} free, there are ${mb(free)}.`)
    const folder = join(next, "data")
    await mkdir(folder)
    let done = 0
    for (const f of files) {
      const to = join(folder, relative(FROM, f.path))
      await mkdir(dirname(to), { recursive: true })
      try { await (f.sqlite ? copyDatabase(f.path, to) : copyFile(f.path, to)); done++ } catch (e) {
        if (code(e) === "ENOENT" && !(await there(f.path))) continue // removed meanwhile
        throw e instanceof Failed || code(e) === "ENOSPC" ? e : new Failed(`Could not copy ${f.path}: ${(e as Error).message}`)
      }
    }
    await writeFile(join(next, "snapshot.json"), JSON.stringify({ made: new Date().toISOString(), files: done, bytes }, null, 2) + "\n")
    if (await there(latest)) await rename(latest, previous)
    await rename(next, latest)
    await rm(previous, { recursive: true, force: true })
    console.log(`Snapshot complete: ${done} files, ${mb(bytes)} in ${latest}`)
  } catch (e) {
    if (!(await there(latest)) && (await there(previous))) await rename(previous, latest).catch(() => {})
    await rm(next, { recursive: true, force: true }).catch(() => {})
    throw e
  }
}
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

run().catch((e) => {
  console.error(`Backup failed. ${e instanceof Failed ? e.message : code(e) === "ENOSPC" ? `There is no space left in ${TO}.` : ((e as Error)?.stack ?? e)}`)
  process.exitCode = 1
})
