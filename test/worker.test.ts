// What the service worker takes, stores and leaves alone, without a browser. Run `pnpm build` first.
// test/offline.browser.ts shows that it really opens the app without a connection.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { createContext, runInContext } from "node:vm"
import { DIST } from "../server/files.ts"
import { GUIDES } from "../shared/places.ts"

const code = await readFile(join(DIST, "sw.js"), "utf8").catch(() => { throw new Error("There is no dist folder. Run `pnpm build` first.") })
const ORIGIN = "https://minis.example"
type Net = (path: string) => Response | Promise<Response>
const html = (text: string) => new Response(text, { headers: { "content-type": "text/html", date: new Date().toUTCString() } })
/** Only answers of the network can say that they were redirected. */
const redirected = (r: Response) => Object.defineProperty(r, "redirected", { value: true })

/** The worker as it is built, with a network, a storage and pages of our own. Its seconds are milliseconds here. */
function worker(net: Net, open = 1) {
  const on = new Map<string, (e: any) => void>(), store = new Map<string, Map<string, Response>>(), asked: string[] = []
  let skipped = 0
  const fetch = async (what: Request | string, how?: RequestInit) => {
    const url = new URL(typeof what === "string" ? what : what.url, ORIGIN)
    asked.push(url.pathname + url.search)
    if (typeof what === "string") assert.equal(how?.credentials, "omit", "what is stored is asked for without cookies")
    return net(url.pathname + url.search)
  }
  const cache = (name: string) => {
    const all = store.get(name) ?? new Map<string, Response>()
    store.set(name, all)
    const add = async (path: string) => { const r = await net(path); if (!r.ok) throw new TypeError(path); asked.push(path); all.set(path, r) }
    return { match: async (path: string) => all.get(path)?.clone(), put: async (path: string, r: Response) => void all.set(path, r), add, addAll: (paths: string[]) => Promise.all(paths.map(add)) }
  }
  const self = {
    addEventListener: (type: string, f: (e: any) => void) => void on.set(type, f), skipWaiting: async () => void skipped++,
    clients: { claim: async () => {}, matchAll: async () => Array(open).fill({}) },
  }
  runInContext(code, createContext({
    self, fetch, URL, Response, Promise, Date, console, location: { origin: ORIGIN },
    setTimeout: (f: (...a: unknown[]) => void, ms: number, ...a: unknown[]) => setTimeout(f, ms / 100, ...a),
    caches: { open: async (n: string) => cache(n), keys: async () => [...store.keys()], delete: async (n: string) => store.delete(n) },
  }))
  const send = async (type: string, more: object = {}) => { const waits: Promise<unknown>[] = []; on.get(type)!({ waitUntil: (p: Promise<unknown>) => waits.push(p), ...more }); await Promise.all(waits) }
  return {
    store, asked, send, get skipped() { return skipped }, paths: () => [...store.values()].flatMap((c) => [...c.keys()]),
    /** Undefined if it leaves the request to the browser */
    get(path: string, { method = "GET", mode = "navigate", origin = ORIGIN } = {}): Promise<Response> | undefined {
      let answer: Promise<Response> | undefined
      on.get("fetch")!({ request: { method, mode, url: origin + path }, respondWith: (r: Promise<Response>) => { answer = r } })
      return answer
    },
  }
}
/** Everything is there. The pages are of the same version as the worker. */
const entry = /"(\/assets\/index-[^"]+\.js)"/.exec(code)![1]!
const site: Net = (path) => html(/^\/(assets|pictures)\/|\.\w+$/.test(path) && path !== "/index.html" ? path : `<script type="module" src="${entry}"></script><main id="app"><img src="/pictures/a.webp?v=1">${path}</main>`)
async function installed(net: Net = site, lang = "de") {
  let now = net
  const w = worker((path) => now(path))
  await w.send("install"); await w.send("activate"); await w.send("message", { data: { t: "keep", lang } })
  return { w, use(next: Net) { now = next } }
}

test("it leaves alone what belongs to a mini or an account, what is no GET and what is not ours", async () => {
  const { w } = await installed()
  for (const path of ["/api", "/api/site", "/api/minis?ids=a", "/auth/github", "/auth/github/callback?code=x&state=y", "/mcp", "/live/brave-owl", "/healthz", "/api/minis/a/mini.3mf", "/print/a/knight.3mf", "/print/a"])
    for (const mode of ["navigate", "cors"]) assert.equal(w.get(path, { mode }), undefined, `${path} ${mode}`)
  for (const method of ["POST", "HEAD", "DELETE"]) assert.equal(w.get("/de", { method }), undefined, method)
  assert.equal(w.get("/assets/a.js", { mode: "cors", origin: "https://other.example" }), undefined)
  // Orders, plans, receipts and what is typed into the public forms
  for (const path of ["/api/plan", "/api/orders/GL-A/check", "/api/plan/receipt/1", "/api/plan/contract/GL-A", "/api/cancel", "/api/withdraw", "/api/sumup"]) assert.equal(w.get(path, { mode: "cors" }), undefined, path)
  // And what is ours it takes: otherwise nothing above would mean anything.
  for (const path of ["/de", "/m/brave-owl", "/apis", "/authors", "/printers"]) assert.ok(w.get(path), path)
})

test("nothing about paid plans is stored: neither a page, nor its program, nor what it says", async () => {
  const { w } = await installed(), before = w.paths().sort()
  for (const path of ["/pricing", "/checkout", "/checkout?order=GL-AAAAA-BBBBB", "/terms", "/cancel", "/withdraw", "/account"]) assert.equal((await w.get(path)!).status, 200, path)
  assert.deepEqual(w.paths().sort(), before)
  const manifest = JSON.parse(await readFile(join(DIST, ".vite/manifest.json"), "utf8")) as Record<string, { file: string; css?: string[] }>
  const shop = Object.entries(manifest).flatMap(([k, v]) => (/web\/(pricing|checkout|plan|notices)\.ts|(^|\/)(pricing|checkout|plan|notices)\.ts|lang\/\w\w\/(shop|terms)\.ts/.test(k) || /assets\/shop-/.test(v.file) ? [v.file, ...(v.css ?? [])] : []))
  assert.ok(shop.length >= 13, shop.join(" "))
  for (const f of shop) assert.ok(!code.includes(f), f)
  // The program and texts of everything else are there.
  assert.match(code, /assets\/gallery-/); assert.match(code, /assets\/legal-/)
})

test("whatever the server answers counts, and only a missing or late one is replaced", async () => {
  const { w, use } = await installed()
  for (const status of [200, 302, 404, 410, 429, 503]) {
    use(() => new Response(null, { status })); assert.equal((await w.get("/m/brave-owl")!).status, status)
  }
  use(() => redirected(html("moved"))); assert.equal(await (await w.get("/m/brave-owl")!).text(), "moved")
  // Nobody there: the page itself if it is stored, else the empty one, and both know that they are from the device.
  use(() => { throw new TypeError("no network") })
  assert.match(await (await w.get("/de")!).text(), /<main id="app" data-offline>.*\/de</)
  assert.match(await (await w.get("/m/brave-owl")!).text(), /<main id="app" data-offline>.*\/index\.html</)
  await assert.rejects(w.get("/icon-512.png", { mode: "no-cors" })!)
  // Three seconds are three hundredths here.
  const slow = (ms: number): Net => () => new Promise((done) => setTimeout(done, ms, html("late")))
  use(slow(5)); assert.equal(await (await w.get("/de")!).text(), "late")
  use(slow(150)); assert.match(await (await w.get("/privacy")!).text(), /data-offline/)
  assert.equal(await (await w.get("/privacy")!).text(), "late", "the second time it waits")
  assert.ok(!w.paths().some((p) => /brave-owl|privacy/.test(p)), "answers are not stored")
})

test("it stores the app, one language and English for agents, each only once", async () => {
  const w = worker(site)
  await w.send("install")
  // A new page and a new worker both ask, at the same time.
  await Promise.all([1, 2, 3].map(() => w.send("message", { data: { t: "keep", lang: "de" } })))
  const paths = w.paths()
  for (const path of ["/de", "/index.html", "/de/manifest.webmanifest", "/pictures/a.webp?v=1", "/icon.svg", entry, ...GUIDES.map((g) => `/de/guides/${g}`)]) assert.ok(paths.includes(path), path)
  assert.ok(!paths.some((p) => p === "/" || /^\/(fr|es)\b/.test(p)))
  for (const path of ["/de", "/index.html", ...GUIDES.map((g) => `/de/guides/${g}`)]) assert.equal(w.asked.filter((p) => p === path).length, 1, path)
  const { words } = JSON.parse(/\{"version":.*?"guides":\[.*?\]\}/s.exec(code)![0]) as { words: Record<string, string[]> }
  for (const [lang, files] of Object.entries(words)) for (const f of files) assert.equal(paths.includes(f), lang === "de" || lang === "en", `${lang} ${f}`)
})

test("it stores no page of another version, no refusal and nothing that leads elsewhere", async () => {
  const pages = (r: () => Response): Net => (path) => (/^\/(de|index\.html)/.test(path) && !path.includes("manifest") ? r() : site(path))
  for (const [why, net] of [["another version", pages(() => html(`<script type="module" src="/assets/index-other.js"></script>`))], ["a refusal", pages(() => new Response("", { status: 429 }))], ["a redirect", pages(() => redirected(html("")))]] as const)
    assert.ok(!(await installed(net)).w.paths().some((p) => p === "/de" || p === "/index.html"), why)
})

test("files with a mark in their address come from the device, and others from the server first", async () => {
  const { w, use } = await installed()
  use(() => html("new"))
  assert.equal(await (await w.get(entry, { mode: "cors" })!).text(), entry)
  assert.match(await (await w.get("/pictures/a.webp?v=1", { mode: "no-cors" })!).text(), /a\.webp/)
  assert.equal(await (await w.get("/icon.svg", { mode: "no-cors" })!).text(), "new")
})

test("a new version waits for open pages, and clears away the old one when it takes over", async () => {
  for (const [open, takes] of [[1, 1], [2, 0]] as const) {
    const w = worker(site, open)
    w.store.set("gridlings-old", new Map()); w.store.set("other", new Map())
    await w.send("install"); assert.equal(w.skipped, 0, "never by itself"); assert.ok(w.store.has("gridlings-old"))
    await w.send("message", { data: { t: "take", entry: "/assets/index-other.js" } }); assert.equal(w.skipped, 0, "not for a page of another version")
    await w.send("message", { data: { t: "take", entry } }); assert.equal(w.skipped, takes)
    await w.send("activate"); assert.ok(!w.store.has("gridlings-old") && w.store.has("other"))
  }
})
