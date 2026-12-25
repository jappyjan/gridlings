// The service worker: opens the app without a connection. It imports nothing, because browsers run it as one plain file.
// It never touches what belongs to a mini or an account, and what it stores has only public addresses.
// How to switch it off is in the README, see "Service worker".
export {}

type Event_ = Event & { waitUntil(p: Promise<unknown>): void }
type FetchEvent_ = Event_ & { request: Request; respondWith(r: Promise<Response>): void }
type MessageEvent_ = Event_ & { data: unknown }
declare const self: {
  addEventListener(type: "install" | "activate", f: (e: Event_) => void): void
  addEventListener(type: "fetch", f: (e: FetchEvent_) => void): void
  addEventListener(type: "message", f: (e: MessageEvent_) => void): void
  skipWaiting(): Promise<void>
  clients: { claim(): Promise<void>; matchAll(o: { type: "window"; includeUncontrolled: true }): Promise<unknown[]> }
}
/** The build puts these in, see vite.config.ts. `words` are the files that only one language needs. */
declare const __FILES__: { version: string; all: string[]; words: Record<string, string[]>; guides: string[] }
const FILES = __FILES__, NAME = "gridlings-", CACHE = NAME + FILES.version
/** The empty page for everything that has no page of its own here: also for a mini, whose address is never stored. */
const FRAME = "/index.html"
const PATIENCE = 3000, DAY = 86_400_000
const NOT_OURS = /^\/(api|auth|mcp|live|print|healthz)(\/|$)|\.3mf$/, STORED = /^\/(assets|pictures)\/|^\/[\w-]+\.(png|svg)$|\/manifest\.webmanifest$/

// Answers differ only in how they are compressed, which is undone by the time they are here.
const stored = async (path: string) => (await caches.open(CACHE)).match(path, { ignoreVary: true })
/** Never with cookies: it must be the same for everybody. */
const get = (path: string) => fetch(path, { credentials: "omit", cache: "no-cache" })

/** Everything the app needs, whatever the language */
const install = async () => (await caches.open(CACHE)).addAll([...FILES.all, "/icon.svg", "/icon-192.png"])

/** A new page and a new worker both ask for it, at nearly the same time. */
const keeping = new Map<string, Promise<void>>()
function keepOnce(lang: string): Promise<void> {
  if (!keeping.has(lang)) keeping.set(lang, keep(lang).finally(() => keeping.delete(lang)))
  return keeping.get(lang)!
}
/** The public pages in one language, with their pictures and the texts of the app. English comes along: agents in a page are answered in it. */
async function keep(lang: string) {
  const words = FILES.words[lang]
  if (!words) return
  const cache = await caches.open(CACHE), front = lang === "en" ? "" : `/${lang}`
  const add = async (path: string) => { if (!(await cache.match(path, { ignoreVary: true }))) await cache.add(path) }
  await Promise.all([...new Set([...words, ...FILES.words.en!]), `${front}/manifest.webmanifest`].map(add))
  for (const path of [front || "/", ...FILES.guides.map((g) => `${front}/guides/${g}`), FRAME]) {
    const old = await cache.match(path, { ignoreVary: true })
    if (old && Date.now() - Date.parse(old.headers.get("date") ?? "") < DAY) continue
    const page = await get(path)
    if (!page.ok || page.redirected) continue
    const html = await page.clone().text()
    // From another version than this worker: its scripts are not here.
    if (![...html.matchAll(/<script type="module"[^>]* src="([^"]+)"/g)].every((m) => FILES.all.includes(m[1]!))) return
    await Promise.all([...html.matchAll(/<img src="(\/pictures\/[^"]+)"/g)].map((m) => add(m[1]!)))
    await cache.put(path, page)
  }
}

/** Pages that had to open as the empty one because the server was slow. That one tries again by itself, and must then get
 * the answer however long it takes: otherwise a server that is always slow would have it start over for ever. */
const late = new Set<string>()

async function page(request: Request, path: string): Promise<Response> {
  const answer = fetch(request)
  if (late.delete(path)) return answer.catch(() => fallback(path, answer))
  // Whatever arrives counts, also a redirect or a refusal.
  const first = await Promise.race([answer.catch(() => null), new Promise<null>((done) => setTimeout(done, PATIENCE, null))])
  return first ? answer : fallback(path, answer)
}
async function fallback(path: string, answer: Promise<Response>): Promise<Response> {
  const own = await stored(path), old = own ?? (await stored(FRAME))
  if (!old) return answer
  // A mini goes on by itself without opening again, and its address is not for this list.
  if (!own && !/^\/[mv]\//.test(path)) late.add(path)
  // The page can say at once that there is no connection.
  return new Response((await old.text()).replace(`<main id="app"`, "$& data-offline"), { headers: old.headers })
}
async function file(request: Request, key: string, forever: boolean): Promise<Response> {
  if (forever) return (await stored(key)) ?? fetch(request)
  return fetch(request).catch(async (e) => { const old = await stored(key); if (old) return old; throw e })
}

self.addEventListener("install", (e) => e.waitUntil(install()))
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  // This runs once no page uses the version before any more.
  for (const name of await caches.keys()) if (name.startsWith(NAME) && name !== CACHE) await caches.delete(name)
  await self.clients.claim()
})()))
self.addEventListener("message", (e) => {
  const m = e.data as { t?: string; lang?: string; entry?: string }
  if (m?.t === "keep") e.waitUntil(keepOnce(String(m.lang)).catch(() => {})) // the next visit tries again
  if (m?.t === "take" && FILES.all.includes(String(m.entry)))
    e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((open) => (open.length <= 1 ? self.skipWaiting() : undefined)))
})
self.addEventListener("fetch", (e) => {
  const { request } = e, { origin, pathname, search } = new URL(request.url)
  if (request.method !== "GET" || origin !== location.origin || NOT_OURS.test(pathname)) return
  if (request.mode === "navigate") return e.respondWith(page(request, pathname))
  if (STORED.test(pathname)) e.respondWith(file(request, pathname + search, pathname.startsWith("/assets/") || search.startsWith("?v=")))
})
