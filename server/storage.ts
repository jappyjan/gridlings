// The files in DATA_DIR and how much room they take.
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { complain } from "./limits.ts"

/** A disk hands out space in blocks. */
export const onDisk = (bytes: number) => Math.ceil(bytes / 4096) * 4096
const RECOUNT_MS = 3_600_000

/** Lets only a few do something at the same time. */
export class Gate {
  #free: number
  #queue: (() => void)[] = []
  constructor(size: number) { this.#free = size }
  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.#free) this.#free--
    else await new Promise<void>((go) => this.#queue.push(go))
    try { return await job() } finally {
      const next = this.#queue.shift()
      if (next) next()
      else this.#free++
    }
  }
}

export class Storage {
  readonly dir: string
  #ceiling: number
  #used = 0
  /** Changes made while counting */
  #meanwhile = 0
  #ready: Promise<void>
  #writing = new Gate(8)

  constructor(dir: string, ceiling: number) {
    this.dir = dir
    this.#ceiling = ceiling
    this.#ready = mkdir(dir, { recursive: true }).then(() => this.#count()).catch((e) => console.error(`Could not read ${dir}:`, e))
    // Other programs may put files here too.
    setInterval(() => void this.#count().catch((e) => complain("count", `Could not read ${dir}:`, e)), RECOUNT_MS).unref()
  }

  async #count() {
    this.#meanwhile = 0
    let total = 0
    for (const f of await readdir(this.dir, { recursive: true, withFileTypes: true }))
      if (f.isFile()) total += onDisk((await stat(join(f.parentPath, f.name)).catch(() => null))?.size ?? 0)
    this.#used = total + this.#meanwhile
  }

  /** Counted once at the start and kept up to date by every write. */
  get full() { return this.#used >= this.#ceiling }
  get used() { return this.#used }
  /** Resolves when everything has been counted. */
  get ready() { return this.#ready }

  path(name: string) { return join(this.dir, name) }
  /** Null if there is no such file. */
  async info(name: string): Promise<{ size: number; mtimeMs: number } | null> {
    return stat(this.path(name)).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return null; throw e })
  }
  read(name: string) { return readFile(this.path(name), "utf8") }
  /** The first `bytes` of a file. */
  async start(name: string, bytes: number): Promise<string> { return (await this.bytes(name, bytes)).toString("utf8") }
  /** The whole file, or only its first `most` bytes */
  async bytes(name: string, most = Infinity): Promise<Buffer> {
    if (most === Infinity) return readFile(this.path(name))
    const file = await open(this.path(name))
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(most), 0, most, 0)
      return buffer.subarray(0, bytesRead)
    } finally { await file.close() }
  }

  /** Replaces the file at once or not at all. `make` runs when it is this file's turn, so few are in memory together. */
  write(name: string, make: () => string) { return this.#put(name, async () => Buffer.from(make())) }
  /** The same, for a file that is made from what was in it. Null: there was none. */
  replace(name: string, make: (old: Buffer | null) => Buffer) {
    return this.#put(name, async () => make(await this.bytes(name).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return null; throw e })))
  }
  #put(name: string, make: () => Promise<Buffer>) {
    const file = this.path(name), tmp = file + ".tmp"
    return this.#writing.run(async () => {
      try {
        const data = await make()
        const before = (await this.info(name))?.size ?? 0
        await writeFile(tmp, data, { flush: true }) // or a power cut could leave an empty file under the new name
        await rename(tmp, file)
        const change = onDisk(data.length) - onDisk(before)
        this.#used += change
        this.#meanwhile += change
      } catch (e) {
        await rm(tmp, { force: true }).catch(() => {})
        throw e
      }
    })
  }
  /** To a name that is not in use */
  move(from: string, to: string) { return rename(this.path(from), this.path(to)) }
  /** One after the other, so a crash in between leaves the later ones. Files that are not there are fine. */
  async remove(...names: string[]) {
    for (const name of names) {
      const size = (await this.info(name))?.size
      if (size === undefined) continue
      await rm(this.path(name))
      this.#used -= onDisk(size)
      this.#meanwhile -= onDisk(size)
    }
  }
}
