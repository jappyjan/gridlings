// Reports, pictures, files and PDFs take up to seconds of computing. One worker thread makes them,
// one visitor after the other, and what it made is kept while the drawing stays the same.
import { Worker } from "node:worker_threads"
import type { Doc } from "../shared/doc.ts"
import type { Report } from "../shared/solid.ts"
import { LIMITS, Refusal } from "./limits.ts"
import type { Paper } from "./papers.ts"
import type { Drawing, Job } from "./worker.ts"

const TIMEOUT_MS = 60_000

type Waiting = { job: Job; done: (v: any) => void; fail: (e: Error) => void }

export class Heavy {
  /** Visitors take turns, so one with many jobs does not hold up the others. */
  #queues = new Map<string, Waiting[]>()
  #waiting = 0
  #now?: Waiting
  #timer?: NodeJS.Timeout
  #worker?: Worker
  /** A drawing never changes: an edit makes a new one. So it can stand for its revision. */
  #reports = new WeakMap<Doc, Promise<Report>>()
  #shelf = new Map<string, { made: Promise<Uint8Array<ArrayBuffer> | null>; bytes: number }>()
  #shelved = 0
  #ids = new WeakMap<Doc, number>()
  #count = 0

  report(who: string, doc: Doc): Promise<Report> {
    let r = this.#reports.get(doc)
    if (!r) {
      this.#reports.set(doc, (r = this.#run<Report>(who, { kind: "report", doc })))
      r.catch(() => this.#reports.delete(doc))
    }
    return r
  }
  picture(who: string, doc: Doc) { return this.#make(who, { kind: "picture", doc }) as Promise<Uint8Array<ArrayBuffer>> }
  /** Null if nothing is drawn. */
  file(who: string, doc: Doc, orca?: string) { return this.#make(who, { kind: "file", doc, orca }) }

  /** Not kept: hardly anybody gets the same one twice. */
  async paper(who: string, paper: Paper) { return Buffer.from(await this.#run<Uint8Array>(who, { kind: "paper", paper })) }

  #make(who: string, job: Drawing): Promise<Uint8Array<ArrayBuffer> | null> {
    let id = this.#ids.get(job.doc)
    if (!id) this.#ids.set(job.doc, (id = ++this.#count))
    const key = `${id} ${job.kind} ${job.orca ?? ""}`, known = this.#shelf.get(key)
    if (known) { this.#shelf.delete(key); this.#shelf.set(key, known); return known.made }
    const item = { made: this.#run<Uint8Array<ArrayBuffer> | null>(who, job), bytes: 0 }
    this.#shelf.set(key, item)
    item.made.then((data) => {
      if (!data) { this.#shelf.delete(key); return }
      this.#shelved += item.bytes = data.length
      for (const [k, old] of this.#shelf) {
        if (this.#shelved <= LIMITS.shelf && this.#shelf.size <= 1000) break
        if (!old.bytes) continue // still being made
        this.#shelf.delete(k)
        this.#shelved -= old.bytes
      }
    }, () => this.#shelf.delete(key))
    return item.made
  }

  #run<T>(who: string, job: Job): Promise<T> {
    if (this.#waiting >= LIMITS.jobs) return Promise.reject(new Refusal(503, "The server is very busy. Try again in a minute."))
    return new Promise<T>((done, fail) => {
      const mine = this.#queues.get(who)
      if (mine) mine.push({ job, done, fail })
      else this.#queues.set(who, [{ job, done, fail }])
      this.#waiting++
      this.#next()
    })
  }

  #next() {
    const turn = this.#queues.entries().next().value
    if (this.#now || !turn) return
    const [who, mine] = turn
    this.#now = mine.shift()!
    this.#waiting--
    this.#queues.delete(who)
    if (mine.length) this.#queues.set(who, mine) // back to the end of the line
    this.#timer = setTimeout(() => this.#broke(new Error("A job took too long.")), TIMEOUT_MS)
    this.#start().postMessage(this.#now.job)
  }

  #start(): Worker {
    if (this.#worker) return this.#worker
    const w = (this.#worker = new Worker(new URL("./worker.ts", import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: LIMITS.workerHeapMb } }))
    w.on("message", (made) => {
      if (this.#worker !== w) return // too late: its job was given up
      const now = this.#finish(); now?.done(made); this.#next()
    })
    w.on("error", (e) => { if (this.#worker === w) this.#broke(e as Error) })
    w.on("exit", () => { if (this.#worker === w) this.#broke(new Error("The worker stopped.")) })
    w.unref() // listening for messages would undo this
    return w
  }
  #finish() {
    clearTimeout(this.#timer)
    const now = this.#now
    this.#now = undefined
    return now
  }
  /** Only the job at hand fails; the next one gets a new worker. */
  #broke(e: Error) {
    void this.#worker?.terminate()
    this.#worker = undefined
    this.#finish()?.fail(e)
    this.#next()
  }
}
