// Sends what `pnpm build` made: compressed where the visitor can read that, and not at all if they already have it.
import { open } from "node:fs/promises"
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http"
import { extname, join, normalize } from "node:path"
import { pipeline } from "node:stream"

export const DIST = join(import.meta.dirname, "../dist")

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
  ".json": "application/json", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp",
}
/** vite.config.ts puts a .br and a .gz next to these. Fonts and pictures are compressed already. */
export const SHRINKS = new Set([".html", ".js", ".css", ".svg", ".json"])

/** What a page may load. `from`: the addresses of a payment form, for the one page that has it. */
export function policy(from?: string) {
  if (!from) return "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-ancestors 'self'"
  // Frames from anywhere: to confirm a payment, SumUp's form opens one of the buyer's bank, and there are thousands of those.
  return `default-src 'self'; script-src 'self' ${from}; style-src 'self' 'unsafe-inline' ${from}; font-src 'self' ${from}; img-src 'self' data: blob: ${from}; connect-src 'self' ${from}; frame-src 'self' https: ${from}; frame-ancestors 'self'`
}
/** On every answer that is a page or belongs to one */
export const COMMON: OutgoingHttpHeaders = {
  "x-content-type-options": "nosniff",
  // The link of a mini is its key: keep it out of search engines and other sites' logs.
  "referrer-policy": "same-origin",
  "content-security-policy": policy(),
}

/** The compressions a visitor can read, best first */
export function readable(req: IncomingMessage): ("br" | "gzip")[] {
  const said = new Map(String(req.headers["accept-encoding"] ?? "").toLowerCase().slice(0, 500).split(",").map((part) => {
    const [name = "", q] = part.trim().split(/\s*;\s*q=/)
    return [name, q === undefined ? 1 : Number(q) || 0]
  }))
  return (["br", "gzip"] as const).filter((e) => (said.get(e) ?? said.get("*") ?? 0) > 0)
}
export const unchanged = (req: IncomingMessage, etag: string) =>
  String(req.headers["if-none-match"] ?? "").split(",").some((t) => t.trim().replace(/^W\//, "") === etag || t.trim() === "*")

/** False if there is no such file. */
export async function sendFile(req: IncomingMessage, res: ServerResponse, path: string, forever = false): Promise<boolean> {
  const name = normalize(join(DIST, path)), ext = extname(name)
  // What starts with a dot is for the server only.
  if (!name.startsWith(DIST + "/") || name.includes("\0") || /\/\./.test(name.slice(DIST.length)) || !(ext in TYPES)) return false
  let file, encoding = ""
  if (SHRINKS.has(ext)) for (const e of readable(req)) if ((file = await open(name + (e === "br" ? ".br" : ".gz")).catch(() => null))) { encoding = e; break }
  file ??= await open(name).catch(() => null)
  if (!file) return false
  const info = await file.stat().catch(() => null)
  if (!info?.isFile()) { await file.close(); return false }
  // Whoever has left meanwhile gets nothing, and pipeline() would not close the file.
  if (res.destroyed) { await file.close(); return true }
  const etag = `"${info.size.toString(36)}-${Math.trunc(info.mtimeMs).toString(36)}${encoding && `-${encoding}`}"`
  const headers: OutgoingHttpHeaders = {
    ...COMMON, etag, "content-type": TYPES[ext],
    "cache-control": forever || path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    ...(SHRINKS.has(ext) && { vary: "accept-encoding" }), ...(encoding && { "content-encoding": encoding }),
  }
  if (unchanged(req, etag)) { await file.close(); res.writeHead(304, headers).end(); return true }
  res.writeHead(200, { ...headers, "content-length": info.size })
  // Closes the file and the connection, also if the visitor leaves halfway or reading fails.
  pipeline(file.createReadStream(), res, () => {})
  return true
}
