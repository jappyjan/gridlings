// The SQLite file next to the drawings: accounts, sessions and who owns which mini.
// Opening it never replaces a database that is missing or damaged, and upgrades it safely.
import { existsSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

export const FILE = "gridlings.db"
/** Says that there must be a database. Without it, a lost one would look like a new site. */
export const EXPECTED = "gridlings.db.expected"
/** The database as it was before the last upgrade */
export const SAFE_COPY = "gridlings.db.before-upgrade"

/** How long the whole server waits for the database at most, while people draw */
export const BUSY_MS = 250

/** One step per version. Never change a step that has been released; add another. */
export const STEPS: ((db: DatabaseSync) => void)[] = [
  (db) => db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value ANY) STRICT;
    CREATE TABLE accounts (
      id TEXT PRIMARY KEY, github_id INTEGER NOT NULL UNIQUE, created_at INTEGER NOT NULL,
      plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'unlimited')),
      free_since INTEGER NOT NULL DEFAULT 0 -- when an unlimited plan ended
    ) STRICT;
    CREATE TABLE sessions (hash TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE, expires_at INTEGER NOT NULL) STRICT;
    CREATE INDEX sessions_account ON sessions (account);
    CREATE TABLE sign_ins (hash TEXT PRIMARY KEY, verifier TEXT NOT NULL, back TEXT NOT NULL, expires_at INTEGER NOT NULL) STRICT;
    -- Keyed by the name the drawing is stored under, whatever that looks like. No record means: we do not know.
    CREATE TABLE minis (
      id TEXT PRIMARY KEY, owner TEXT, kept_at INTEGER, changed_at INTEGER NOT NULL,
      secret TEXT,                       -- hash of what its creator has to show to keep it
      open INTEGER NOT NULL DEFAULT 0,   -- from before there were accounts: whoever has the link may keep it
      removing TEXT                      -- decided, and to be finished whatever happens
    ) STRICT;
    CREATE INDEX minis_owner ON minis (owner);
    CREATE INDEX minis_changed ON minis (changed_at) WHERE owner IS NULL;
    CREATE TABLE removed (id TEXT PRIMARY KEY, reason TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
  `),
]

const versionOf = (db: DatabaseSync) => db.prepare("PRAGMA user_version").get()!.user_version as number

/** All or nothing. */
export function inOneGo<T>(db: DatabaseSync, f: () => T): T {
  db.exec("BEGIN IMMEDIATE")
  try {
    const v = f()
    db.exec("COMMIT")
    return v
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK")
    throw e
  }
}

/** Throws, and leaves everything as it is, if there is anything wrong with it. */
export function openDatabase(dir: string, steps = STEPS, timeout = 5000): DatabaseSync {
  const file = join(dir, FILE), expected = join(dir, EXPECTED), there = existsSync(file)
  if (!there && existsSync(expected)) throw new Error(`${file} is missing, but there were accounts. Restore it from a backup. ${expected} says more.`)
  if (there && !statSync(file).size && existsSync(expected)) throw new Error(`${file} is empty, but there were accounts. Restore it from a backup.`)
  // A step may have to replace a table. With foreign keys on, that would quietly delete whatever belongs to its rows.
  const db = new DatabaseSync(file, { timeout, enableForeignKeyConstraints: false })
  try {
    if (there) {
      const result = Object.values(db.prepare("PRAGMA quick_check(1)").get() ?? {})[0]
      if (result !== "ok") throw new Error(`${file} is damaged: ${result}`)
    }
    const from = versionOf(db)
    if (from > steps.length) throw new Error(`${file} has version ${from}, but this program knows only ${steps.length}. Start the newer program again.`)
    // A database that never got its tables is as good as lost, too.
    if (!from && existsSync(expected)) throw new Error(`${file} holds nothing, but there were accounts. Restore it from a backup.`)
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON")
    if (from < steps.length) {
      if (from) {
        const copy = join(dir, SAFE_COPY)
        rmSync(copy + ".tmp", { force: true })
        db.prepare("VACUUM INTO ?").run(copy + ".tmp")
        renameSync(copy + ".tmp", copy)
      }
      inOneGo(db, () => {
        // Another container may have done it meanwhile.
        for (let v = versionOf(db); v < steps.length; v++) {
          steps[v]!(db)
          db.exec(`PRAGMA user_version = ${v + 1}`)
        }
        if (db.prepare("PRAGMA foreign_key_check").get()) throw new Error(`After the upgrade, some records in ${file} belong to nothing.`)
      })
    }
    if (!existsSync(expected)) writeFileSync(expected, `This site has accounts, in ${FILE}. If that file is missing or damaged, restore it from a backup.\nWithout it nobody can sign in, and no mini is removed.\nDelete this file only to start over without any accounts.\n`, { flush: true })
    db.exec(`PRAGMA foreign_keys = ON; PRAGMA busy_timeout = ${BUSY_MS}`)
    return db
  } catch (e) {
    db.close()
    throw e
  }
}

/** To notice when the file is taken away or replaced under a running server. */
export const identity = (dir: string) => { try { const s = statSync(join(dir, FILE)); return `${s.dev} ${s.ino}` } catch { return "" } }
