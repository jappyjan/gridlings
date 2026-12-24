// Who is asking. Behind a proxy that has to be read from headers, which a visitor can also
// send, so each header counts only where the proxy is known to have written it.
import type { IncomingMessage } from "node:http"
import { BlockList, isIP } from "node:net"

/** https://www.cloudflare.com/ips, as of 2026-12-24. CLOUDFLARE_IPS replaces the list. */
const CLOUDFLARE = `
173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22 141.101.64.0/18 108.162.192.0/18 190.93.240.0/20
188.114.96.0/20 197.234.240.0/22 198.41.128.0/17 162.158.0.0/15 104.16.0.0/13 104.24.0.0/14 172.64.0.0/13 131.0.72.0/22
2400:cb00::/32 2606:4700::/32 2803:f800::/32 2405:b500::/32 2405:8100::/32 2a06:98c0::/29 2c0f:f248::/32`

/** Null if any part of the list is not an address range. */
function ranges(list: string): BlockList | null {
  const all = new BlockList(), parts = list.split(/[\s,]+/).filter(Boolean)
  for (const part of parts) {
    const [net = "", bits = "", more] = part.split("/"), v = isIP(net)
    if (!v || more !== undefined || !/^\d{1,3}$/.test(bits) || Number(bits) > (v === 4 ? 32 : 128)) return null
    all.addSubnet(net, Number(bits), v === 4 ? "ipv4" : "ipv6")
  }
  return parts.length ? all : null
}

/** Eight numbers. The input must be a valid IPv6 address. */
function groups(ip: string): number[] {
  const tail = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip)
  if (tail) {
    const [a, b, c, d] = tail.slice(1).map(Number) as [number, number, number, number]
    ip = ip.slice(0, tail.index) + `${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}`
  }
  const [left, right] = ip.split("::"), hex = (s?: string) => (s ? s.split(":").map((g) => parseInt(g, 16)) : [])
  const l = hex(left), r = hex(right)
  return right === undefined ? l : [...l, ...Array<number>(8 - l.length - r.length).fill(0), ...r]
}

/** One spelling per address, with IPv4 written as IPv4 even inside IPv6. Null if it is no address. */
export function plain(text: unknown): string | null {
  const ip = typeof text === "string" ? text.trim().replace(/%.*$/, "") : ""
  if (isIP(ip) === 4) return ip
  if (isIP(ip) !== 6) return null
  const g = groups(ip)
  if (g.slice(0, 5).every((n) => !n) && g[5] === 0xffff) return [g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255].join(".")
  return g.map((n) => n.toString(16)).join(":")
}

/** What limits count by. One IPv6 household owns a whole /64. */
export const group = (ip: string) => (isIP(ip) === 6 ? ip.split(":").slice(0, 4).join(":") + "::/64" : ip)

export class Addresses {
  #proxy: "none" | "last" | "cloudflare"
  #only: boolean
  #ranges: BlockList
  #publicUrl?: string
  #publicOrigin?: string

  constructor(env: Record<string, string | undefined>, warn: (m: string) => void = console.error) {
    const on = (v?: string) => !!v && !/^(0|false|no|off)$/i.test(v.trim())
    this.#proxy = !on(env.TRUST_PROXY) ? "none" : env.TRUST_PROXY!.trim().toLowerCase() === "cloudflare" ? "cloudflare" : "last"
    this.#only = on(env.CLOUDFLARE_ONLY)
    this.#publicUrl = env.PUBLIC_URL?.replace(/\/$/, "")
    this.#publicOrigin = URL.parse(env.PUBLIC_URL ?? "")?.origin
    const own = env.CLOUDFLARE_IPS ? ranges(env.CLOUDFLARE_IPS) : null
    if (env.CLOUDFLARE_IPS && !own) warn("CLOUDFLARE_IPS is not a list of ranges such as 173.245.48.0/20. Using the built-in list.")
    if (this.#only && this.#proxy !== "cloudflare") warn("CLOUDFLARE_ONLY needs TRUST_PROXY=cloudflare. Without it, visitors behind a proxy may all be refused.")
    this.#ranges = own ?? ranges(CLOUDFLARE)!
  }

  #isCloudflare(ip: string) { return this.#ranges.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4") }
  /** Whoever connected to us, or to the proxy in front of us. The proxy writes the last entry itself. */
  #sender(req: IncomingMessage): string | null {
    const socket = plain(req.socket.remoteAddress)
    return this.#proxy === "none" ? socket : plain(String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)) ?? socket
  }

  /** The visitor's address, as limits count it. */
  visitor(req: IncomingMessage): string {
    const sender = this.#sender(req)
    if (!sender) return "?"
    // Only Cloudflare's word counts for this header; anyone else could write anything into it.
    const real = this.#proxy === "cloudflare" && this.#isCloudflare(sender) ? plain(req.headers["cf-connecting-ip"]) : null
    return group(real ?? sender)
  }

  /** False for requests that went around Cloudflare while only Cloudflare is allowed. */
  allowed(req: IncomingMessage): boolean {
    if (!this.#only) return true
    const sender = this.#sender(req)
    if (sender && this.#isCloudflare(sender)) return true
    // The container asks itself whether it is still well.
    const self = plain(req.socket.remoteAddress)
    return req.url === "/healthz" && !req.headers["x-forwarded-for"] && !!self && (self.startsWith("127.") || self === "0:0:0:0:0:0:0:1")
  }

  /** Whether another site's page sends this. Programs that are no browsers do not say where they come from. */
  foreign(req: IncomingMessage): boolean {
    const from = req.headers.origin
    if (from === undefined) return false
    if (from === this.#publicOrigin) return false
    const via = this.#proxy !== "none", host = String((via && req.headers["x-forwarded-host"]) || req.headers.host).toLowerCase()
    return URL.parse(from)?.host !== host
  }
  get cloudflare() { return this.#proxy === "cloudflare" }

  /** The address of this site, for links. */
  origin(req: IncomingMessage): string {
    if (this.#publicUrl) return this.#publicUrl
    const via = this.#proxy !== "none", host = String((via && req.headers["x-forwarded-host"]) || req.headers.host)
    return `${via && req.headers["x-forwarded-proto"] === "https" ? "https" : "http"}://${/^[\w.:[\]-]{1,255}$/.test(host) ? host : "localhost"}`
  }
}
