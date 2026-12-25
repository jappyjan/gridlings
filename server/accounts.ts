// Who owns which mini and how long it stays. Only what is positively known here lets a mini
// be removed or locked: without a usable database, both simply stop and drawing goes on.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs"
import { join } from "node:path"
import type { DatabaseSync, SQLInputValue, StatementSync } from "node:sqlite"
import { lockedText, type Life } from "../shared/protocol.ts"
import { BUSY_MS, EXPECTED, FILE, identity, inOneGo, openDatabase, SAFE_COPY } from "./database.ts"
import { complain, Refusal } from "./limits.ts"
import { TERMS, type Operator, type SignIn } from "./settings.ts"

const DAY = 86_400_000
const SESSION_MS = 30 * DAY, SIGN_IN_MS = 10 * 60_000, REMEMBER_MS = 90 * DAY
/** Nothing expires so soon after a start, or after the database was away: people could not keep anything meanwhile. */
const CALM_MS = 3_600_000

/** expired: nobody kept it. ended: its free period is over. deleted: by its owner. */
export type Reason = "expired" | "ended" | "deleted"
export type Account = { id: string; plan: "free" | "unlimited" }
type Row = {
  id: string; owner: string | null; kept_at: number | null; changed_at: number; secret: string | null; open: number; removing: Reason | null
  plan: Account["plan"] | null; free_since: number | null
}
/** What is known besides the database: the latest change, and whether something next to the drawing says it is owned. */
export type Seen = { changed: number; marked: boolean }

/** The one place that decides whether an account is unlimited: the owner of the site granted it, or it is paid for. Neither ends the other. */
export const PLAN = "CASE WHEN a.plan = 'free' AND EXISTS (SELECT 1 FROM contracts c WHERE c.account = a.id AND c.state = 'active') THEN 'unlimited' ELSE a.plan END AS plan"

export const hash = (secret: string) => createHash("sha256").update(secret).digest("hex")
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
/** Whether this is the secret with that hash */
export const proves = (secret: unknown, hashed: string | null | undefined) => !!hashed && typeof secret === "string" && same(hash(secret.slice(0, 200)), hashed)
export const random = () => randomBytes(32).toString("base64url")
const CODE = "abcdefghjkmnpqrstuvwxyz23456789"
export const down = () => new Refusal(503, "Accounts are temporarily unavailable. Drawing still works. Try again in a few minutes.")

export const NOT_NOW = "This mini is not in your gallery, because accounts are temporarily unavailable. You can keep it once they are back."

export const goneText = (reason: Reason) => ({
  expired: `This mini was removed after ${TERMS.anonymous / 3_600_000} hours without changes.`,
  ended: "This mini was deleted because its free period had ended.",
  deleted: "This mini was deleted by its owner.",
})[reason]
export const gone = (reason: Reason) => new Refusal(410, goneText(reason))
const full = () => new Refusal(409, `You already have ${TERMS.most} of ${TERMS.most} minis. Delete one in your gallery to make room, or save this one as a file.`)

export class Accounts {
  /** Null while anything is missing in the settings. */
  readonly config: SignIn | null
  /** Who runs the site, also while sign-in is not set up */
  readonly operator?: Operator
  readonly dir: string
  #isMini: (id: string) => boolean
  #db?: DatabaseSync
  #known = new Map<string, StatementSync>()
  #identity = ""
  #activeSince = 0
  #trouble = ""
  /** Started while the database could not be used: their secrets, until they can be stored. */
  #later = new Map<string, string>()
  #calmSince = Date.now()
  /** The database was busy just now. Until then nothing is written that can wait. */
  #busyUntil = 0
  /** Of all servers on this data, only the one started last removes minis. The name begins with when that was. */
  #server = `${Date.now()} ${random()}`

  constructor(dir: string, config: SignIn | { missing: string[]; operator?: Operator }, isMini: (id: string) => boolean) {
    this.dir = dir
    this.#isMini = isMini
    this.config = "missing" in config ? null : config
    this.operator = config.operator
    if ("missing" in config && config.missing.length) console.error(`Accounts are off, and no mini is ever removed. Not set: ${config.missing.join(", ")}.`)
    this.#open(true)
  }

  /** Nothing can be looked up right now, so "no" may be wrong. */
  get unsure() { return this.status === "down" || Date.now() < this.#busyUntil }
  get status() { return !this.config ? "off" as const : this.#db ? "on" as const : "down" as const }

  // ---- the database, and what happens without it ----

  /** `first`: this server has just started, so any other on this data is an older one about to stop. */
  #open(first = false) {
    // Never used and not wanted: leave no trace.
    if (!this.config && !existsSync(join(this.dir, FILE)) && !existsSync(join(this.dir, EXPECTED))) return
    try {
      mkdirSync(this.dir, { recursive: true })
      // At the start nobody waits yet, so there is time: the container before this one may still be writing.
      const db = openDatabase(this.dir, undefined, first ? 5000 : BUSY_MS)
      this.#known.clear()
      this.#db = db
      try { inOneGo(db, () => this.#begin(first)) } catch (e) { this.#close(); throw e }
      this.#identity = identity(this.dir)
      if (this.#trouble) {
        console.error("The accounts are available again.")
        this.#calmSince = Date.now()
      }
      this.#trouble = ""
    } catch (e) { this.#fail(e) }
  }
  #begin(first: boolean) {
    // Whoever only gets the database back may be the older one of two by now. Then the other one decides.
    const latest = first || parseInt(String(this.#get("server") ?? 0)) <= parseInt(this.#server)
    if (latest) this.#set("server", this.#server)
    if (!this.config) return void (latest && this.#q("DELETE FROM meta WHERE key = 'active_since'").run())
    const now = Date.now()
    if (latest && !this.#get("active_since")) this.#set("active_since", now)
    this.#activeSince = Number(this.#get("active_since") ?? now)
    if (this.#get("adopted")) return
    // The first time ever: minis from before start their 24 hours now. One marked as owned is not one of them, nor one whose creator holds a secret.
    const files = new Set(readdirSync(this.dir))
    let n = 0
    for (const f of files) {
      const id = f.endsWith(".json") ? f.slice(0, -5) : ""
      if (id && this.#isMini(id) && !files.has(id + ".owned") && !this.#later.has(id)) n += Number(this.#q("INSERT OR IGNORE INTO minis (id, changed_at, open) VALUES (?, ?, 1)").run(id, now).changes)
    }
    this.#set("adopted", now)
    console.error(`Accounts are on. ${n} existing minis are removed in ${TERMS.anonymous / 3_600_000} hours, except for those that somebody changes or keeps.`)
  }
  #close() {
    const db = this.#db
    this.#db = undefined
    this.#known.clear()
    try { db?.close() } catch { /* it is of no use any more */ }
  }
  close() { this.#close() }
  #fail(e: unknown) {
    this.#close()
    const why = (e as Error)?.message ?? String(e)
    if (why !== this.#trouble) console.error(`The accounts cannot be used at the moment. Nobody can sign in or keep a mini, and nothing is removed or locked. Drawing goes on. Reason: ${why}`)
    this.#trouble = why
  }
  /** From time to time: is it still there, or there again? */
  check() {
    if (this.#db && identity(this.dir) !== this.#identity) this.#fail(new Error(`${join(this.dir, FILE)} was removed or replaced while the server was running.`))
    // Without the settings, and without a database at the start, there is none to wait for: a newer server made it.
    if (!this.#db && (this.config || this.#trouble)) this.#open()
    if (!this.#db || !this.#later.size) return
    this.#try(null, () => {
      inOneGo(this.#db!, () => {
        for (const [id, secret] of this.#later) this.#q("INSERT OR IGNORE INTO minis (id, changed_at, secret) VALUES (?, ?, ?)").run(id, Date.now(), secret)
      })
      this.#later.clear()
    })
  }
  /** Nobody owns it, and its 24 hours start once it can be stored. After a restart nothing is known about it, so it stays. */
  #postpone(id: string, owner?: Account): { owned: false; keep?: string; why?: string } {
    if (!this.config) return { owned: false }
    const keep = random()
    if (this.#later.size < 10_000) this.#later.set(id, hash(keep))
    return { owned: false, keep, ...(owner && { why: NOT_NOW }) }
  }

  #q(sql: string): StatementSync {
    let s = this.#known.get(sql)
    if (!s) this.#known.set(sql, (s = this.#db!.prepare(sql)))
    return s
  }
  #get(key: string) { return this.#q("SELECT value FROM meta WHERE key = ?").get(key)?.value }
  #set(key: string, value: SQLInputValue) { this.#q("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(key, value) }

  /** True if it is only busy; otherwise the database is given up until it opens again. */
  #excuse(e: unknown): boolean {
    const code = ((e as { errcode?: number })?.errcode ?? -1) & 0xff
    if (code !== 5 && code !== 6) { this.#fail(e); return false }
    this.#busyUntil = Date.now() + 10_000
    this.#calmSince = Date.now() // nobody could keep anything either
    complain("busy", "The database is busy:", e)
    return true
  }
  /** For what must not get in the way of drawing: without the database the answer is `or`. */
  #try<T>(or: T, f: () => T): T {
    if (!this.#db) return or
    try { return f() } catch (e) { this.#excuse(e); return or }
  }
  /** For what makes no sense without accounts. All or nothing; a Refusal undoes it too. */
  #must<T>(f: () => T): T {
    if (!this.config) throw new Refusal(404, "This site has no accounts.")
    if (!this.#db) throw down()
    try { return inOneGo(this.#db, f) } catch (e) {
      if (e instanceof Refusal) throw e
      this.#excuse(e)
      throw down()
    }
  }

  // ---- for the paid plans, which are in the same database ----

  /** All or nothing. Also while nobody can sign in: whoever paid can still cancel. */
  books<T>(f: (q: (sql: string) => StatementSync) => T): T {
    if (!this.#db) throw down()
    try { return inOneGo(this.#db, () => f((sql) => this.#q(sql))) } catch (e) {
      const code = (e as { errcode?: number })?.errcode
      if (e instanceof Refusal || code === undefined) throw e
      // A rule of the tables stopped it, such as one plan at a time. The database itself is fine.
      if ((code & 0xff) === 19) complain("rule", `A change to the paid plans was stopped, because it breaks a rule of the database: ${(e as Error).message}`)
      if ((code & 0xff) === 19) throw new Refusal(409, "Something else happened to your plan at the same moment. Reload the page and look before you try again.")
      this.#excuse(e)
      throw down()
    }
  }
  /** Of all servers on this data, this is the one started last. Only that one charges, refunds and sends mail on its own. */
  get latest() { return this.#try(false, () => this.#get("server") === this.#server) }

  // ---- how long a mini stays ----

  #row(id: string) {
    return this.#q(`SELECT m.*, ${PLAN}, a.free_since FROM minis m LEFT JOIN accounts a ON a.id = m.owner WHERE m.id = ?`).get(id) as Row | undefined
  }
  /** When an owned mini is locked and deleted. Null: never, also if anything about it is unclear. */
  #period(r: Row): { lock: number; end: number } | null {
    if (r.plan !== "free" || !r.kept_at) return null
    const lock = r.kept_at + TERMS.free
    // Whoever was unlimited until now, or could not get here, still has the time to export everything.
    return { lock, end: Math.max(lock, this.#activeSince, r.free_since ?? 0) + TERMS.locked }
  }
  #until(r: Row, seen: Seen) { return Math.ceil(Math.max(r.changed_at, seen.changed, this.#activeSince)) + TERMS.anonymous }
  #due(r: Row | undefined, seen: Seen): Reason | null {
    if (!r || r.removing) return null
    if (r.owner !== null) return (this.#period(r)?.end ?? Infinity) <= Date.now() ? "ended" : null
    return !seen.marked && this.#until(r, seen) <= Date.now() ? "expired" : null
  }
  #life(r: Row | undefined, seen: Seen): Life | null {
    if (!r) return null
    if (r.owner === null) return { state: "anonymous", ...(!seen.marked && { until: this.#until(r, seen), ...(r.open && { open: true }) }) }
    const p = this.#period(r)
    return !p ? { state: "kept" } : Date.now() >= p.lock ? { state: "locked", until: p.end } : { state: "kept", until: p.lock }
  }
  /** Null: there is nothing to say, because accounts are off or down, or nothing is known about it. */
  life(id: string, seen: Seen, forOwner = false): Life | null {
    const life = this.status === "on" ? this.#try(null, () => this.#life(this.#row(id), seen)) : null
    return life?.state === "kept" && !forOwner ? { state: "kept" } : life
  }
  /** The one place that decides whether a mini may be changed: why not, or null. */
  refuses(id: string): string | null {
    const life = this.life(id, { changed: 0, marked: false })
    return life?.state === "locked" ? lockedText(life) : null
  }

  // ---- minis ----

  /** Before its file is written. `owner` counts only if there is room; `why` says so if not. */
  record(id: string, owner?: Account): { owned: boolean; keep?: string; why?: string } {
    if (!this.#db) return this.#postpone(id, owner)
    try {
      return inOneGo(this.#db, () => {
        const now = Date.now(), room = !!owner && this.#hasRoom(owner.id)
        if (room) {
          this.#q("INSERT INTO minis (id, owner, kept_at, changed_at) VALUES (?, ?, ?, ?)").run(id, owner.id, now, now)
          return { owned: true }
        }
        // While accounts are off nobody can be given a secret, so it is like a mini from before.
        const keep = this.config ? random() : undefined
        this.#q("INSERT INTO minis (id, changed_at, secret, open) VALUES (?, ?, ?, ?)").run(id, now, keep ? hash(keep) : null, keep ? 0 : 1)
        return { owned: false, keep, ...(owner && { why: `It is not in your gallery: you already have ${TERMS.most} of ${TERMS.most} minis. Delete one there, then you can keep this one.` }) }
      })
    } catch (e) {
      this.#excuse(e)
      return this.#postpone(id, owner)
    }
  }
  /** Its file could not be written, so there is no such mini. */
  forget(id: string) { this.#later.delete(id); this.#try(null, () => this.#q("DELETE FROM minis WHERE id = ?").run(id)) }
  /** Only helps the timer to find the right ones: the drawing itself knows better, so this may be late or missing. */
  changed(id: string, at: number) { if (Date.now() >= this.#busyUntil) this.#try(null, () => this.#q("UPDATE minis SET changed_at = ?1 WHERE id = ?2 AND changed_at < ?1").run(at, id)) }

  #hasRoom(account: string) {
    const a = this.#q(`SELECT ${PLAN} FROM accounts a WHERE a.id = ?`).get(account)
    return !!a && (a.plan === "unlimited" || this.#count(account) < TERMS.most)
  }
  #count(account: string) { return this.#q("SELECT count(*) n FROM minis WHERE owner = ? AND removing IS NULL").get(account)!.n as number }

  #mayClaim(id: string, who: Account, secret: unknown, marked: boolean): "yes" | "already" {
    const r = this.#row(id)
    const reason = r?.removing ?? this.gone(id)
    if (reason) throw gone(reason)
    if (!r && this.#later.has(id)) throw down()
    if (!r) throw new Refusal(409, "This mini cannot be put into a gallery, because nothing is known about who started it. Save it as a file instead.")
    if (r.owner === who.id) return "already"
    if (r.owner !== null) throw new Refusal(409, "Somebody already keeps this mini.")
    if (!proves(secret, r.secret) && !(r.open && !marked)) throw new Refusal(403, "Only the person who started this mini can keep it. You can save it as a file.")
    if (!this.#hasRoom(who.id)) throw full()
    return "yes"
  }
  /** Throws why not. Changes nothing. */
  mayClaim(id: string, who: Account, secret: unknown, marked: boolean) { return this.#must(() => this.#mayClaim(id, who, secret, marked)) }
  /** Only after the mark is on the disk: should this fail halfway, the mini counts as owned. */
  claim(id: string, who: Account, secret: unknown, marked: boolean) {
    this.#must(() => {
      if (this.#mayClaim(id, who, secret, marked) === "yes") this.#q("UPDATE minis SET owner = ?, kept_at = ?, secret = NULL, open = 0 WHERE id = ?").run(who.id, Date.now(), id)
    })
  }
  /** For minis from before this was stored next to their links */
  startedWith(id: string, secret: unknown) { return this.#try(false, () => { const r = this.#row(id); return !!r && r.owner === null && proves(secret, r.secret) }) }
  owns(who: Account, id: string) { return this.#try(false, () => { const r = this.#row(id); return r?.owner === who.id && !r.removing }) }
  minis(who: Account) {
    return this.#must(() => (this.#q("SELECT id, changed_at FROM minis WHERE owner = ? AND removing IS NULL ORDER BY changed_at DESC, id").all(who.id) as { id: string; changed_at: number }[]))
  }

  // ---- removal: first decided here, then carried out, then only remembered ----

  /** Those the timer has to look at more closely. */
  candidates(): string[] {
    const now = Date.now()
    if (this.status !== "on" || now < this.#calmSince + CALM_MS) return []
    return this.#try([], () => {
      if (this.#get("server") !== this.#server) {
        complain("not the latest", "Another server was started later on this data, so this one removes no minis. If the other one is gone, restart this one.")
        return []
      }
      // Those of unlimited accounts stay anyway.
      const old = this.#q(`SELECT id FROM (SELECT m.id, ${PLAN} FROM minis m LEFT JOIN accounts a ON a.id = m.owner WHERE m.removing IS NULL AND ((m.owner IS NULL AND m.changed_at <= ?) OR m.kept_at <= ?)) WHERE plan IS NOT 'unlimited'`).all(now - TERMS.anonymous, now - TERMS.free - TERMS.locked)
      return (old as { id: string }[]).map((r) => r.id)
    })
  }
  isDue(id: string, seen: Seen) { return this.#try(null, () => this.#due(this.#row(id), seen)) }
  /** Looks once more, and decides. Nothing can come in between. */
  decide(id: string, seen: Seen): Reason | null {
    if (this.status !== "on") return null
    return this.#try(null, () => inOneGo(this.#db!, () => {
      const why = this.#get("server") === this.#server ? this.#due(this.#row(id), seen) : null
      if (why) this.#q("UPDATE minis SET removing = ? WHERE id = ?").run(why, id)
      return why
    }))
  }
  /** By its owner */
  discard(who: Account, id: string) {
    return this.#must(() => !!this.#q("UPDATE minis SET removing = 'deleted' WHERE id = ? AND owner = ? AND removing IS NULL").run(id, who.id).changes)
  }
  decided(): string[] { return this.#try([], () => (this.#q("SELECT id FROM minis WHERE removing IS NOT NULL").all() as { id: string }[]).map((r) => r.id)) }
  /**
   * Why it is being removed, or null. If a crash or a restore came in between, much may have happened since: one that
   * was changed, is marked as owned after all or has more time now stays. While accounts are off, only what its owner deleted goes.
   */
  removing(id: string, seen: Seen): Reason | null {
    return this.#try(null, () => {
      const r = this.#row(id), why = r?.removing
      // Without an owner, the time of one that had one can only be over for good: the account was deleted.
      if (!r || !why || why === "deleted" || (why === "ended" && r.owner === null)) return why ?? null
      if (!this.config) return null
      if (this.#due({ ...r, removing: null }, seen)) return why
      this.#q("UPDATE minis SET removing = NULL WHERE id = ?").run(id)
      return null
    })
  }
  /** Everything stored for it is gone. Its links can say so, too. */
  finished(id: string, reason: Reason, links: (string | undefined)[] = []) {
    this.#try(null, () => inOneGo(this.#db!, () => {
      this.#q("DELETE FROM minis WHERE id = ? AND removing IS NOT NULL").run(id)
      this.#q("INSERT OR REPLACE INTO removed (id, reason, at) VALUES (?, ?, ?)").run(id, reason, Date.now())
      for (const l of links) if (l && l !== id) this.#q("INSERT OR REPLACE INTO removed (id, reason, at) VALUES (?, ?, ?)").run(l, reason, Date.now())
    }))
  }
  /** Why there is no such mini any more, for 90 days */
  gone(id: string): Reason | null {
    return this.#try(null, () => (this.#q("SELECT reason FROM removed WHERE id = ?1 UNION ALL SELECT removing FROM minis WHERE id = ?1 AND (removing = 'deleted' OR (removing IS NOT NULL AND ?2))").get(id, this.config ? 1 : 0)?.reason ?? null) as Reason | null)
  }
  /** Removed so long ago that nobody has to be told any more */
  past(): string[] { return this.#try([], () => (this.#q("SELECT id FROM removed WHERE at <= ?").all(Date.now() - REMEMBER_MS) as { id: string }[]).map((r) => r.id)) }
  forgetRemoved(id: string) { this.#try(null, () => this.#q("DELETE FROM removed WHERE id = ?").run(id)) }
  purge() {
    const now = Date.now()
    this.#try(null, () => {
      this.#q("DELETE FROM sessions WHERE expires_at <= ?").run(now)
      this.#q("DELETE FROM sign_ins WHERE expires_at <= ?").run(now)
    })
    // It still holds accounts deleted since.
    const copy = join(this.dir, SAFE_COPY)
    try { if (statSync(copy).mtimeMs < now - TERMS.backupDays * DAY) rmSync(copy) } catch { /* there is none */ }
  }

  // ---- people ----

  /** What the browser has to bring back from GitHub. Works once, for ten minutes. */
  leave(verifier: string, back: string): string {
    const state = random()
    this.#must(() => {
      // Nobody needs so many. The oldest make room, so they cannot fill the disk.
      this.#q("DELETE FROM sign_ins WHERE expires_at <= ? OR hash IN (SELECT hash FROM sign_ins ORDER BY expires_at DESC LIMIT -1 OFFSET 5000)").run(Date.now())
      this.#q("INSERT INTO sign_ins (hash, verifier, back, expires_at) VALUES (?, ?, ?, ?)").run(hash(state), verifier, back, Date.now() + SIGN_IN_MS)
    })
    return state
  }
  comeBack(state: string): { verifier: string; back: string } | null {
    return this.#must(() => {
      const s = this.#q("DELETE FROM sign_ins WHERE hash = ? RETURNING verifier, back, expires_at").get(hash(state)) as { verifier: string; back: string; expires_at: number } | undefined
      return s && s.expires_at > Date.now() ? { verifier: s.verifier, back: s.back } : null
    })
  }

  /** Returns the new session's token. `old`: the one this browser had. */
  signIn(githubId: number, old?: string): string {
    const token = random(), now = Date.now()
    this.#must(() => {
      const fresh = "u-" + Array.from({ length: 10 }, () => CODE[randomInt(CODE.length)]).join("")
      this.#q("INSERT INTO accounts (id, github_id, created_at) VALUES (?, ?, ?) ON CONFLICT (github_id) DO NOTHING").run(fresh, githubId, now)
      const { id } = this.#q("SELECT id FROM accounts WHERE github_id = ?").get(githubId) as { id: string }
      if (old) this.#q("DELETE FROM sessions WHERE hash = ?").run(hash(old))
      this.#q("INSERT INTO sessions (hash, account, expires_at) VALUES (?, ?, ?)").run(hash(token), id, now + SESSION_MS)
    })
    return token
  }
  /** Null if nobody is signed in with it, or nobody can tell. */
  who(token: string | undefined): Account | null {
    if (!token || this.status !== "on") return null
    return this.#try(null, () => (this.#q(`SELECT a.id, ${PLAN} FROM sessions s JOIN accounts a ON a.id = s.account WHERE s.hash = ? AND s.expires_at > ?`).get(hash(token), Date.now()) as Account | undefined) ?? null)
  }
  count(who: Account) { return this.#try(0, () => this.#count(who.id)) }
  signOut(token: string, everywhere = false) {
    this.#must(() => everywhere
      ? this.#q("DELETE FROM sessions WHERE account = (SELECT account FROM sessions WHERE hash = ?)").run(hash(token))
      : this.#q("DELETE FROM sessions WHERE hash = ?").run(hash(token)))
  }
  /** Returns the minis that go with it. `expected`: how many the person agreed to lose. `also`: what else ends with it. */
  deleteAccount(who: Account, expected: unknown, also: (q: (sql: string) => StatementSync) => void): string[] {
    return this.#must(() => {
      const n = this.#count(who.id)
      if (n !== expected) throw new Refusal(409, `The number of your minis has changed: there are ${n} now. Check again, then confirm once more.`)
      const ids = (this.#q("SELECT id FROM minis WHERE owner = ?").all(who.id) as { id: string }[]).map((r) => r.id)
      also((sql) => this.#q(sql))
      this.#q("UPDATE minis SET removing = coalesce(removing, 'deleted'), owner = NULL WHERE owner = ?").run(who.id)
      this.#q("DELETE FROM accounts WHERE id = ?").run(who.id) // and with it the sessions
      return ids
    })
  }
}
export const SESSION_SECONDS = SESSION_MS / 1000, SIGN_IN_SECONDS = SIGN_IN_MS / 1000
