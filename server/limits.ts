// Every limit in one place. An account is optional, so visitors are told apart by address.
import { BadEdit, LARGEST_FILE } from "../shared/doc.ts"
import type { Said } from "../shared/say.ts"

const MB = 1024 * 1024
export const setting = (name: string, or: number) => {
  const v = process.env[name]
  if (!v) return or
  if (Number.isFinite(Number(v)) && Number(v) > 0) return Number(v)
  console.error(`${name}=${v} is not a positive number. Using ${or}.`)
  return or
}

export const LIMITS = {
  // ---- the whole server; together these fit a container with 1 GB of memory ----
  /** Everything in DATA_DIR. Above it nobody can start a new mini. */
  storage: setting("MAX_STORAGE_MB", 2048) * MB,
  connections: setting("MAX_CONNECTIONS", 1000),
  rooms: setting("MAX_ROOMS", 500),
  /** History of all minis in memory */
  history: setting("MAX_HISTORY_MB", 128) * MB,
  /** Data sent to all clients that they have not picked up yet */
  unsent: setting("MAX_UNSENT_MB", 128) * MB,
  /** Agents waiting for a change */
  waiting: setting("MAX_WAITING", 200),
  /** Reports, pictures and files waiting for their turn */
  jobs: 300,
  /** Pictures and files kept for the next one who asks */
  shelf: 32 * MB,
  /** Memory for the thread that makes them, in MB */
  workerHeapMb: 256,
  /** Temporary links to print files, for slicers */
  printLinks: 10_000,
  printLinkMs: 10 * 60_000,
  /** HTTP connections in addition to the open pages */
  spareConnections: 3000,

  // ---- one mini ----
  roomConnections: 50,
  /** Of these, so many may only look. The others are always free for people who draw. */
  roomViewers: 40,
  /** And of those, so many from one address: a link in a public post must not be blocked by one visitor. */
  visitorViewers: 20,
  roomAgents: 20,
  historyLines: 200,
  historyBytes: MB,
  entryBytes: 256 * 1024,
  /** Instead of historyBytes while the storage or the memory for history is full. The latest change always stays. */
  historyBytesWhenFull: 64 * 1024,
  /** All earlier versions together, compressed */
  snapshotBytes: MB,
  /** How often a mini can be set back to an earlier version within 10 minutes */
  restores: 6,
  /** A larger file is not parsed whole: only the drawing is taken from it. */
  parseBytes: 4 * MB,

  // ---- one visitor or connection ----
  visitorConnections: 60,
  visitorWaiting: 5,
  /** Of the temporary links that still work */
  visitorPrintLinks: 150,
  /** Requests being answered at the same time, also to someone who does not pick up the answer */
  visitorRequests: 200,
  clientUnsent: 4 * MB,
  /** Largest message or request */
  message: 256 * 1024,
  messagesPerSecond: 300,
  /** Messages waiting for their turn. Pages never send so many in one go; tiny ones would fill the memory. */
  queued: 2000,
  batch: 10,
  /** Largest file with a mini */
  importBytes: LARGEST_FILE,
}

/** A refusal with its own HTTP status. It takes a code and not a sentence, so that everybody reads it in their own language. */
export class Refusal extends BadEdit {
  status: number
  /** Seconds, for answers that ask to come back later */
  retryAfter: number
  constructor(status: number, why: Said, retryAfter = 60) {
    super("no.notApplied")
    this.why = why
    this.status = status
    this.retryAfter = retryAfter
  }
}

/** What only agents get to see: plain English */
export const refuseAgent = (status: number, why: string) => Object.assign(new Refusal(status, ["no.notApplied"]), { why })

/** So many visitors at most are remembered. The one seen longest ago is forgotten first. */
const REMEMBERED = 20_000

/** `burst` at once, then `perSecond`. */
export class Budget {
  #burst: number
  #perSecond: number
  #spent = new Map<string, { left: number; at: number }>()
  constructor(burst: number, perSecond: number) {
    this.#burst = burst
    this.#perSecond = perSecond
    setInterval(() => { for (const k of this.#spent.keys()) if (this.left(k) >= burst) this.#spent.delete(k) }, 60_000).unref()
  }
  left(who: string) {
    const s = this.#spent.get(who)
    return s ? Math.min(this.#burst, s.left + ((Date.now() - s.at) / 1000) * this.#perSecond) : this.#burst
  }
  take(who: string, cost = 1): boolean {
    if (this.left(who) < cost) return false
    this.spend(who, cost)
    return true
  }
  /** For costs known only afterwards. May go below zero; the visitor then waits until it is made up for. */
  spend(who: string, cost: number) {
    const left = Math.max(-this.#burst, Math.min(this.#burst, this.left(who) - cost))
    this.#spent.delete(who)
    this.#spent.set(who, { left, at: Date.now() })
    if (this.#spent.size > REMEMBERED) this.#spent.delete(this.#spent.keys().next().value!)
  }
  get size() { return this.#spent.size }
}

/** Things held for a while, such as connections: so many per visitor and in total. */
export class Slots {
  #each: number
  #total: number
  #held = new Map<string, number>()
  #all = 0
  constructor(each: number, total: number) { this.#each = each; this.#total = total }
  /** Returns how to give the slot back, or which limit is in the way. */
  take(who: string): (() => void) | "visitor" | "total" {
    const n = this.#held.get(who) ?? 0
    if (n >= this.#each) return "visitor"
    if (this.#all >= this.#total) return "total"
    this.#held.set(who, n + 1)
    this.#all++
    let held = true
    return () => {
      if (!held) return
      held = false
      this.#all--
      const left = this.#held.get(who)! - 1
      if (left) this.#held.set(who, left)
      else this.#held.delete(who)
    }
  }
}

/** Requests that cost computing time. How much each takes is in mcp.ts, api.ts and main.ts. */
export const work = new Budget(200, 4)
export const creations = new Budget(30, 1 / 120)
/** Starting to sign in, and coming back from it */
export const signIns = new Budget(20, 1 / 30)
/** Attempts to keep a mini, so nobody can guess the secret of one */
export const claims = new Budget(30, 1 / 20)
/** Orders and new cards: each one makes something at the payment provider */
export const orders = new Budget(12, 1 / 60)
/** The public forms to cancel and to withdraw. Both send mail. */
export const notices = new Budget(5, 1 / 600)
/** Of these, the ones that lead to no contract, for the whole site: nobody can flood the owner of the site through them */
export const strangers = new Budget(100, 1 / 120)
/** And the mails to one address that belongs to no contract */
export const strangersMail = new Budget(2, 1 / 43_200)
/** The answers to the forms for one contract, whoever sends them */
export const noticeMail = new Budget(5, 1 / 43_200)
/** Beyond that, the owner still hears of a contract once a day */
export const noticeOwner = new Budget(1, 1 / 86_400)
/** Changes of the address for the mails about a plan, for each account */
export const addresses = new Budget(5, 1 / 14_400)
/** Agent names a visitor has not used lately */
const names = new Budget(30, 1 / 20)
/** Bytes sent to everyone because of what a visitor does */
export const traffic = new Budget(32 * MB, 16 * MB)
/** Milliseconds of computing for a visitor's live edits and for loading the minis they open */
export const computing = new Budget(1500, 400)
export const connections = new Slots(LIMITS.visitorConnections, LIMITS.connections)
/** Whoever only looks never takes the last places on the server. */
export const viewing = new Slots(LIMITS.visitorConnections, Math.ceil(LIMITS.connections * 0.8))
export const waiting = new Slots(LIMITS.visitorWaiting, LIMITS.waiting)
/** Of these, the agents that may only look */
export const watching = new Slots(LIMITS.visitorWaiting, Math.ceil(LIMITS.waiting * 0.8))
export const requests = new Slots(LIMITS.visitorRequests, Infinity)

export const tooMany = (who: string): Said => ["no.tooMany", { who }]
export const tooManyMinis = (who: string) => new Refusal(429, ["no.tooManyMinis", { who }], 120)

const familiar = new Map<string, number>()
/** An agent coming back under a name it used within the hour is free. */
export function mayUseName(who: string, name: string): boolean {
  const key = `${who} ${name}`, known = (familiar.get(key) ?? 0) > Date.now() - 3_600_000
  if (!known && !names.take(who)) return false
  familiar.delete(key)
  familiar.set(key, Date.now())
  if (familiar.size > REMEMBERED) familiar.delete(familiar.keys().next().value!)
  return true
}

/** One limit on wrong links for every way into a mini, so nobody can try them out one after the other. */
export class Lookups {
  #wrong = new Budget(30, 1 / 10)
  #busy = new Map<string, { running: number; queue: { go: () => void; fail: (e: Error) => void }[] }>()

  tooMany = (who: string): Said => ["no.wrongLinks", { who }]
  blocked(who: string) { return this.#wrong.left(who) < 1 && !this.#busy.has(who) }

  /** `look` returns null if there is no such mini. Throws without looking once there were too many. */
  async find<T>(who: string, look: () => Promise<T | null>): Promise<T | null> {
    let b = this.#busy.get(who)
    if (!b) this.#busy.set(who, (b = { running: 0, queue: [] }))
    const mine = b
    // Lookups still running count as wrong until they turn out right, so many at once cannot slip through.
    await new Promise<void>((go, fail) => { mine.queue.push({ go, fail }); this.#next(who, mine) })
    try {
      const found = await look()
      if (found === null) this.#wrong.spend(who, 1)
      return found
    } finally {
      mine.running--
      this.#next(who, mine)
    }
  }
  #next(who: string, b: { running: number; queue: { go: () => void; fail: (e: Error) => void }[] }) {
    while (b.queue.length) {
      if (this.#wrong.left(who) - b.running >= 1) { b.running++; b.queue.shift()!.go() }
      else if (!b.running) b.queue.shift()!.fail(new Refusal(429, this.tooMany(who)))
      else return
    }
    if (!b.running) this.#busy.delete(who)
  }
}
export const lookups = new Lookups()
/** The temporary links for slicers. A slicer that tries an old one again must not lock its person out of their minis. */
export const printLookups = new Lookups()

const logged = new Map<string, number>()
/** At most once a minute for the same `about`, so nobody can flood the log. */
export function complain(about: string, ...what: unknown[]) {
  if ((logged.get(about) ?? 0) > Date.now() - 60_000) return
  if (logged.size > 1000) logged.clear()
  logged.set(about, Date.now())
  console.error(...what)
}
