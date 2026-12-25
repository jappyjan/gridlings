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
  // Paid plans. Money is in cents.
  (db) => db.exec(`
    -- What somebody bought. An active one makes the account unlimited, next to accounts.plan, which is what the owner granted.
    CREATE TABLE contracts (
      id TEXT PRIMARY KEY, account TEXT,  -- NULL once the account was deleted, like everything else that leads to a person
      provider TEXT NOT NULL, country TEXT NOT NULL, email TEXT,
      plan TEXT NOT NULL CHECK (plan IN ('month', 'year', 'lifetime')),
      price INTEGER NOT NULL,             -- for each period, as agreed. The settings may change, this never does.
      credit INTEGER NOT NULL DEFAULT 0,  -- unused time of the contract it replaces, taken off the price
      replaces TEXT, unused INTEGER,      -- which one, and how much of its time was left, in ms
      state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'active', 'ended')),
      created_at INTEGER NOT NULL, started_at INTEGER, ended_at INTEGER, why TEXT,
      period INTEGER NOT NULL DEFAULT 0,  -- the latest one that is paid
      paid_from INTEGER, paid_until INTEGER,
      anchor INTEGER, anchor_period INTEGER, -- when that period began. All later ones are counted from there, so the 31st stays the 31st.
      retry_at INTEGER, failing_since INTEGER, unclear INTEGER NOT NULL DEFAULT 0,
      cancelled_at INTEGER, wanted INTEGER, ends_at INTEGER, disputed_at INTEGER, reminded INTEGER NOT NULL DEFAULT 0,
      customer TEXT, card TEXT,           -- the provider's names for them
      confirmation TEXT                   -- what was agreed, as it was sent
    ) STRICT;
    CREATE INDEX contracts_account ON contracts (account, state);
    -- What the timer looks for every minute
    CREATE INDEX contracts_due ON contracts (paid_until) WHERE state = 'active';
    CREATE INDEX contracts_ends ON contracts (ends_at) WHERE state = 'active';
    CREATE INDEX contracts_disputed ON contracts (disputed_at) WHERE state = 'active' AND disputed_at IS NOT NULL;
    CREATE INDEX contracts_ended ON contracts (ended_at) WHERE state = 'ended';
    CREATE INDEX contracts_nobodys ON contracts (id) WHERE account IS NULL AND customer IS NOT NULL;
    -- Two tabs, two servers, two clicks: one order and one plan at a time.
    CREATE UNIQUE INDEX contracts_open ON contracts (account) WHERE state = 'open';
    CREATE UNIQUE INDEX contracts_active ON contracts (account) WHERE state = 'active';
    CREATE TABLE payments (
      id INTEGER PRIMARY KEY, contract TEXT NOT NULL REFERENCES contracts ON DELETE CASCADE,
      provider TEXT NOT NULL, country TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('card', 'first', 'renewal')), -- card: only saves one
      period INTEGER NOT NULL,
      reference TEXT NOT NULL UNIQUE,     -- stored before the provider is asked for anything
      amount INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'EUR',
      -- new: the provider may not know it. open: it may still be paid. extra: paid, but for nothing. dropped: it can never be paid.
      state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'open', 'paid', 'extra', 'failed', 'dropped')),
      created_at INTEGER NOT NULL, valid_until INTEGER NOT NULL, sent_at INTEGER, paid_at INTEGER, look_at INTEGER,
      covers_from INTEGER, covers_until INTEGER,
      checkout TEXT, tx TEXT              -- the provider's names for them
    ) STRICT;
    CREATE INDEX payments_contract ON payments (contract);
    CREATE INDEX payments_checkout ON payments (checkout);
    CREATE INDEX payments_look ON payments (look_at) WHERE look_at IS NOT NULL;
    -- A period is never paid twice, and nothing new is tried while an earlier try may still go through.
    CREATE UNIQUE INDEX payments_once ON payments (contract, period) WHERE kind <> 'card' AND state IN ('new', 'open', 'paid');
    CREATE TABLE refunds (
      id INTEGER PRIMARY KEY, payment INTEGER NOT NULL REFERENCES payments ON DELETE CASCADE, amount INTEGER NOT NULL,
      -- sent: nobody knows yet whether it arrived. Then the provider is asked before it is sent again.
      state TEXT NOT NULL DEFAULT 'due' CHECK (state IN ('due', 'sent', 'done')),
      created_at INTEGER NOT NULL, sent_at INTEGER, done_at INTEGER, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX refunds_payment ON refunds (payment);
    -- Saved cards the provider has to forget
    CREATE TABLE old_cards (id INTEGER PRIMARY KEY, provider TEXT NOT NULL, customer TEXT NOT NULL, card TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL) STRICT;
    -- Mail that is not sent yet
    CREATE TABLE mails (id INTEGER PRIMARY KEY, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL) STRICT;
  `),
  // Receipts as PDF, and copies for the owner's bookkeeping
  (db) => db.exec(`
    ALTER TABLE mails ADD COLUMN receipt INTEGER;    -- the payment whose papers are attached
    -- When it was copied to Invoice Ninja, how often that did not work, and when it is tried next
    ALTER TABLE payments ADD COLUMN copied_at INTEGER;
    ALTER TABLE payments ADD COLUMN copy_tries INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE payments ADD COLUMN copy_at INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE refunds ADD COLUMN copied_at INTEGER;
    ALTER TABLE refunds ADD COLUMN copy_tries INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE refunds ADD COLUMN copy_at INTEGER NOT NULL DEFAULT 0;
    CREATE INDEX payments_copy ON payments (copy_at) WHERE copied_at IS NULL AND amount > 0 AND state IN ('paid', 'extra');
    CREATE INDEX refunds_copy ON refunds (copy_at) WHERE copied_at IS NULL AND state = 'done';
  `),
  // The plan for commercial use. SQLite cannot change what a column allows, so the table is made anew, with every column and index it has by now.
  (db) => {
    const all = db.prepare("SELECT type, sql FROM sqlite_master WHERE tbl_name = 'contracts' AND sql IS NOT NULL").all() as { type: string; sql: string }[], table = all.find((x) => x.type === "table")!.sql
    if (table.includes("'commercial'")) return
    const made = table.replace("'lifetime')", "'lifetime', 'commercial')").replace(/^CREATE TABLE "?contracts"?/, "CREATE TABLE contracts_new")
    db.exec(`${made}; INSERT INTO contracts_new SELECT * FROM contracts; DROP TABLE contracts; ALTER TABLE contracts_new RENAME TO contracts;`)
    for (const x of all) if (x.type === "index") db.exec(x.sql)
  },
  // The language a contract was concluded in, and so of its mails and receipts. NULL is from before there was a choice: English.
  // It is there already if somebody went back to the version before, as the README says, and returns now.
  (db) => { if (!db.prepare("SELECT 1 FROM pragma_table_info('contracts') WHERE name = 'lang'").get()) db.exec("ALTER TABLE contracts ADD COLUMN lang TEXT") },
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
