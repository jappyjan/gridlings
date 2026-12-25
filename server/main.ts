import { open } from "node:fs/promises"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { extname, join, normalize } from "node:path"
import { pipeline } from "node:stream"
import { BadEdit, blank, type Doc } from "../shared/doc.ts"
import { STARTERS } from "../shared/starters.ts"
import { fileName, orcaPrinter } from "../shared/threemf.ts"
import { Accounts } from "./accounts.ts"
import { Addresses } from "./address.ts"
import { handleApi, start } from "./api.ts"
import { Billing, NOTIFY } from "./billing.ts"
import { Heavy } from "./heavy.ts"
import { complain, creations, LIMITS, lookups, printLookups, Refusal, requests, tooMany, tooManyMinis, work } from "./limits.ts"
import { isId, isView } from "./links.ts"
import { serveLive } from "./live.ts"
import { PrintLinks } from "./print-links.ts"
import { handleMcp, refuseMessages } from "./mcp.ts"
import { removeInTime } from "./removal.ts"
import { Rooms } from "./rooms.ts"
import { shop, signIn } from "./settings.ts"
import { CALLBACK, finishSignIn, startSignIn } from "./signin.ts"
import { Storage } from "./storage.ts"
import { notified, sources } from "./sumup.ts"

const PORT = Number(process.env.PORT ?? 4747)
const HOST = process.env.HOST ?? "127.0.0.1"
const DIST = join(import.meta.dirname, "../dist")
const storage = new Storage(process.env.DATA_DIR ?? join(import.meta.dirname, "../data"), LIMITS.storage)
const accounts = new Accounts(storage.dir, signIn(process.env), isId), rooms = new Rooms(storage, accounts)
const heavy = new Heavy(), billing = new Billing(accounts, shop(process.env, !!accounts.config), () => rooms.tellLives(), (who, paper) => heavy.paper(who, paper))
const addresses = new Addresses(process.env), printLinks = new PrintLinks()

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png",
}

/** All of them are the same file, which looks at the address. */
const PAGES = new Set(["/", "/gallery", "/account", "/privacy", "/imprint"])
/** Only where something is or was sold */
const SHOP_PAGES = new Set(["/pricing", "/checkout", "/terms", "/cancel", "/withdraw"])
const isPage = (path: string) => PAGES.has(path) || (SHOP_PAGES.has(path) && billing.here)
/** The form of the payment provider is loaded on one page only, and nothing else of theirs anywhere. */
const policy = (checkout: boolean) => {
  if (!checkout) return "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; frame-ancestors 'self'"
  // Frames from anywhere: to confirm a payment, SumUp's form opens one of the buyer's bank, and there are thousands of those.
  const from = billing.shop.sumup ? ` ${sources(billing.shop.sumup)}` : ""
  return `default-src 'self'; script-src 'self'${from}; style-src 'self' 'unsafe-inline'${from}; font-src 'self'${from}; img-src 'self' data: blob:${from}; connect-src 'self'${from}; frame-src 'self' https:${from}; frame-ancestors 'self'`
}

async function readJson(req: IncomingMessage, most: number): Promise<any> {
  if (Number(req.headers["content-length"]) > most) throw new Refusal(413, "Request too large.")
  const parts: Buffer[] = []
  let size = 0
  for await (const c of req) {
    if ((size += c.length) > most) throw new Refusal(413, "Request too large.")
    parts.push(c)
  }
  try { return JSON.parse(Buffer.concat(parts).toString() || "{}") } catch { throw new BadEdit("That is not valid JSON.") }
}
const send = (res: ServerResponse, code: number, v: unknown) => {
  res.writeHead(code, { "content-type": "application/json", "x-content-type-options": "nosniff" }).end(JSON.stringify(v))
}

async function sendFile(res: ServerResponse, path: string, priv = false, status = 200, checkout = false): Promise<boolean> {
  const name = normalize(join(DIST, path))
  if (!name.startsWith(DIST + "/") || name.includes("\0")) return false
  const file = await open(name).catch(() => null)
  if (!file) return false
  if (!(await file.stat().catch(() => null))?.isFile()) { await file.close(); return false }
  // Whoever has left meanwhile gets nothing, and pipeline() would not close the file.
  if (res.destroyed) { await file.close(); return true }
  // Whoever shows a preview of a link wants the whole address of the picture.
  const page = path === "/index.html" ? await file.readFile("utf8").finally(() => file.close()) : null
  res.writeHead(status, {
    "content-type": TYPES[extname(name)] ?? "application/octet-stream",
    "cache-control": path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
    // The link of a mini is its key: keep it out of search engines and other sites' logs.
    "referrer-policy": "same-origin",
    ...(priv && { "x-robots-tag": "noindex" }),
    "content-security-policy": policy(checkout),
  })
  if (page !== null) { res.end(page.replaceAll("__ORIGIN__", addresses.origin(res.req))); return true }
  // Closes the file and the connection, also if the visitor leaves halfway or reading fails.
  pipeline(file.createReadStream(), res, () => {})
  return true
}

async function sendPrint(res: ServerResponse, who: string, doc: Doc, orca?: string) {
  const data = await heavy.file(who, doc, orca)
  if (!data) throw new Refusal(404, "Nothing is drawn yet.")
  res.writeHead(200, {
    "content-type": "model/3mf", "content-length": data.length, "cache-control": "no-store", "x-content-type-options": "nosniff",
    "content-disposition": `attachment; filename="${fileName(doc)}"`,
  }).end(data)
}

async function route(req: IncomingMessage, res: ServerResponse) {
  if (!addresses.allowed(req)) throw new Refusal(403, "Open this site under its own address.")
  let url: URL, path: string
  try { url = new URL(req.url ?? "/", "http://x"); path = decodeURIComponent(url.pathname) } catch { throw new Refusal(400, "That address is not valid.") }
  if (path === "/healthz") return send(res, 200, { ok: true })
  const who = addresses.visitor(req), done = requests.take(who)
  if (typeof done === "string") throw new Refusal(429, tooMany(who))
  res.once("close", done)
  if (res.destroyed) done()
  if (path === "/mcp") {
    // Every request stands alone, so there is nothing to listen to (GET) or to end (DELETE).
    if (req.method !== "POST") { res.setHeader("allow", "POST"); throw new Refusal(405, "Send a POST request.") }
    if (!work.take(who)) throw new Refusal(429, tooMany(who))
    const body = await readJson(req, LIMITS.message), wrong = refuseMessages(who, body)
    if (wrong) throw new Refusal(wrong.status, wrong.error)
    return handleMcp({ rooms, heavy, who, origin: addresses.origin(req) }, req, res, body)
  }
  if (path === "/auth/github") return startSignIn(accounts, who, url, req, res)
  if (path === CALLBACK) return finishSignIn(accounts, who, url, req, res)
  if (path === NOTIFY && req.method === "POST" && billing.here) {
    // From the provider's server, so there is no page to check. It says only where to look, and is always thanked.
    const checkout = work.take(who, 0.2) ? notified(await readJson(req, 4096).catch(() => null)) : null
    if (checkout) void billing.notified(checkout).catch((e) => complain("notified", "Could not look at a payment:", e))
    return void res.writeHead(204).end()
  }
  const ask = { rooms, accounts, billing, addresses, printLinks, req, res, who, url, path, readJson: (most: number) => readJson(req, most), send: (code: number, v: unknown) => send(res, code, v) }
  if (path === "/api/minis" && req.method === "POST") {
    if (addresses.foreign(req)) throw new Refusal(403, "Do this on the page itself.")
    await rooms.mayCreate()
    if (creations.left(who) < 1) throw tooManyMinis(who)
    const from = (await readJson(req, 4096))?.start
    return start(ask, typeof from === "string" && Object.hasOwn(STARTERS, from) ? STARTERS[from]! : blank())
  }
  const file = /^\/api\/minis\/([\w-]+)\/mini\.3mf$/.exec(path)
  if (file) {
    if (!work.take(who, 6)) throw new Refusal(429, tooMany(who))
    const found = await lookups.find(who, () => rooms.enter(file[1]!))
    if (!found) return send(res, 404, { error: "No such mini." })
    return sendPrint(res, who, found.room.doc, orcaPrinter(url.searchParams.get("orca")))
  }
  // The name at the end is for the slicer. The mini may have a new one by now.
  const print = /^\/print\/([^/]+)\/[^/]+\.3mf$/.exec(path)
  if (print) {
    res.setHeader("cache-control", "no-store")
    const made = await printLookups.find(who, async () => printLinks.find(print[1]!))
    // Old links cost nothing, or a slicer that keeps trying one would use up the downloads too.
    if (made && !work.take(who, 6)) throw new Refusal(429, tooMany(who))
    const found = made && (await rooms.enter(made.link))
    if (!found) throw new Refusal(404, "This link does not work any more. Open the print file from the mini again.")
    return sendPrint(res, who, found.room.doc, made!.orca)
  }
  if (path.startsWith("/api/")) return (await handleApi(ask)) ? undefined : send(res, 404, { error: "Not found." })
  const page = /^\/([mv])\/(.*)$/s.exec(path), link = page?.[2] ?? ""
  if (page) {
    if (page[1] === "m" && isView(link)) return void res.writeHead(302, { location: `/v/${link}` }).end()
    const role = page[1] === "v" ? "view" : "edit"
    let there = true, status = 200
    try {
      there = !!(await lookups.find(who, async () => {
        const found = await rooms.access(link)
        return found?.role === role ? rooms.exists(found.id) : null
      }))
    } catch (e) {
      // The page itself says what became of it.
      if (!(e instanceof Refusal && e.status === 410)) throw e
      status = 410
    }
    if (!there) return void res.writeHead(302, { location: "/?missing" }).end()
    if (await sendFile(res, "/index.html", true, status)) return
  } else if (isPage(path) ? await sendFile(res, "/index.html", ["/gallery", "/account", "/checkout"].includes(path), 200, path === "/checkout") : await sendFile(res, path)) return
  res.writeHead(404, { "content-type": "text/plain" }).end(isPage(path) || page ? "The pages are missing. Run: pnpm build" : "There is no such page.")
}

// Whoever sends too slowly is cut off. The time for headers must be the shorter one, or Node swaps the two.
const http = createServer({ headersTimeout: 15_000, requestTimeout: 30_000, connectionsCheckingInterval: 5_000 }, (req, res) => {
  route(req, res).catch((e) => {
    const refused = e instanceof BadEdit
    // Someone who left in the middle of sending is no problem of ours.
    if (!refused && !req.destroyed) complain(String(e?.code ?? e?.message), "A request failed:", e)
    if (res.headersSent) return void res.destroy()
    const status = e instanceof Refusal ? e.status : refused ? 400 : 500, error = refused ? e.message : "The server has a problem. Try again in a few minutes."
    if (e instanceof Refusal && (status === 429 || status === 503)) res.setHeader("retry-after", String(e.retryAfter))
    // A page shows the text itself, not JSON.
    if (/^\/(m|v|auth|print)\//.test(req.url ?? "")) return void res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" }).end(error)
    send(res, status, { error })
  })
})
// Connections that do nothing. An agent may wait up to 50 seconds for its answer.
http.setTimeout(120_000)
http.maxConnections = LIMITS.connections + LIMITS.spareConnections
serveLive(http, rooms, accounts, addresses)
removeInTime(rooms, accounts, billing)

// "0.0.0.0" means everywhere, so include IPv6: Coolify sets it, then asks "localhost", which can be ::1.
http.listen(PORT, HOST === "0.0.0.0" ? undefined : HOST, () => console.log(`Gridlings: http://${HOST}:${PORT}`))
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => void rooms.close().finally(() => { billing.close(); accounts.close(); process.exit(0) }))
