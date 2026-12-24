// Keeps one visitor from using up the server. There are no accounts, so visitors are told apart by address.
import type { IncomingMessage } from "node:http"

/** `burst` at once, then `perSecond`. */
export class Budget {
  #burst: number
  #perSecond: number
  #spent = new Map<string, { left: number; at: number }>()
  constructor(burst: number, perSecond: number) {
    this.#burst = burst
    this.#perSecond = perSecond
    setInterval(() => { for (const k of this.#spent.keys()) if (this.#left(k) >= burst) this.#spent.delete(k) }, 60_000).unref()
  }
  #left(who: string) {
    const s = this.#spent.get(who)
    return s ? Math.min(this.#burst, s.left + ((Date.now() - s.at) / 1000) * this.#perSecond) : this.#burst
  }
  take(who: string, cost = 1): boolean {
    const left = this.#left(who)
    if (left < cost) return false
    this.#spent.set(who, { left: left - cost, at: Date.now() })
    return true
  }
}

/** The visitor's address. Behind a proxy (TRUST_PROXY=1) that is the last one the proxy wrote down. */
export function visitor(req: IncomingMessage): string {
  const via = process.env.TRUST_PROXY ? String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)!.trim() : ""
  const ip = via || req.socket.remoteAddress || "?"
  // One IPv6 household owns a whole /64.
  return ip.includes(":") && !ip.startsWith("::") ? ip.split(":").slice(0, 4).join(":") : ip
}
