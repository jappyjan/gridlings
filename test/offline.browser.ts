// The installed app and what it shows without a connection, in a real browser with a throwaway data folder and a
// stand-in for GitHub. Run `pnpm build` first. SHOTS=<folder> also saves screenshots.
import assert from "node:assert/strict"
import { cp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises"
import { createServer, request } from "node:http"
import type { AddressInfo } from "node:net"
import { join, resolve } from "node:path"
import { chromium, type BrowserContext, type Page } from "playwright"
import { fromFile } from "../shared/doc.ts"
import { fr } from "../shared/lang/fr/app.ts"
import { fromPicture } from "../shared/picture.ts"
import { settings, startGitHub } from "./github.ts"
import { startServer, tempDir } from "./harness.ts"

const github = await startGitHub(), env = (url: string) => settings(github, url.replace("127.0.0.1", "localhost"))
// A copy of the app, because one of the tests builds another version.
const app = await tempDir()
for (const f of ["dist", "server", "shared", "package.json"]) await cp(f, join(app, f), { recursive: true })
await symlink(resolve("node_modules"), join(app, "node_modules"))
let s = await startServer(env, { at: app })
const { data } = s, port = Number(new URL(s.url).port), site = `http://localhost:${port}`
const away = () => s.end(), back = async (e: Parameters<typeof startServer>[0] = env) => { s = await startServer(e, { data, port, at: app }) }

const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] })
const step = (t: string) => console.log("✔", t), errors: string[] = []
const shot = async (p: Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, name + ".png") }) }
const until = async (what: string, f: () => Promise<unknown>) => { for (let i = 0; i < 200; i++) { if (await f().catch(() => false)) return; await new Promise((r) => setTimeout(r, 50)) } assert.fail(what) }
const says = async (p: Page, where: string, text: RegExp) => {
  let said = ""
  await until("", async () => text.test((said = (await p.locator(where).allTextContents()).join(" ")))).catch(() => assert.match(said, text, where))
}
const page = async (c: BrowserContext, name = "Annabel") => {
  const p = await c.newPage()
  await p.addInitScript((n) => { if (!localStorage.getItem("gridlings.name")) localStorage.setItem("gridlings.name", JSON.stringify(n)) }, name)
  p.on("pageerror", (e) => errors.push(e.message))
  return p
}
const context = (locale = "en-US") => browser.newContext({ locale, viewport: { width: 1280, height: 860 }, acceptDownloads: true })
/** The addresses of everything the service worker has stored */
const stored = (p: Page) => p.evaluate(async () => (await Promise.all((await caches.keys()).map(async (n) => (await (await caches.open(n)).keys()).map((r) => r.url)))).flat())
const ready = (p: Page, path: string) => until(`${path} is stored`, async () => (await stored(p)).some((u) => new URL(u).pathname === path))
const copies = (p: Page) => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("gridlings.copy.")).map((k) => k.slice(15)))
const start = async (p: Page, key: string, at = "/") => { await p.goto(site + at); await p.locator(`[data-start="${key}"]`).first().click(); await p.waitForURL("**/m/**"); await p.locator(".board").waitFor(); return p.url().split("/m/")[1]! }

try {
  // ---- without a connection ----
  const annas = await context(), anna = await page(annas)
  await anna.goto(site)
  await anna.getByRole("navigation", { name: "Language" }).getByRole("link", { name: "Deutsch" }).click()
  await anna.waitForURL("**/de"); await ready(anna, "/index.html"); await ready(anna, "/de/guides/draw-with-ai-agents")
  const id = await start(anna, "knight", "/de")
  assert.equal(await anna.locator("#title").inputValue(), "Ritter")
  const fresh = (await s.file(id)).rev
  await anna.locator(".board").focus(); await anna.keyboard.press("ArrowUp"); await anna.keyboard.press("Space")
  await until("it is drawn", async () => (await s.file(id)).rev > fresh)
  await anna.locator(".bar .secondary").first().click()
  const view = (await anna.locator("#share-view").inputValue()).split("/v/")[1]!
  await anna.keyboard.press("Escape")
  const looker = await annas.newPage()
  await looker.goto(`${site}/v/${view}`); await looker.locator(".board").waitFor()
  await until("both have a copy", async () => (await copies(anna)).length === 2)
  await looker.close()
  const doc = (await s.file(id)).doc
  await until("the copy follows the drawing", async () => (await anna.evaluate((id) => localStorage.getItem("gridlings.copy." + id), id))!.includes(JSON.stringify(doc.cells)))
  const kept = await anna.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith("gridlings.copy.")) as [string, string][])
  for (const [k, text] of kept) {
    assert.deepEqual(Object.keys(JSON.parse(text)).filter((x) => !["file", "at", "until"].includes(x)), [])
    assert.doesNotMatch(text, /Annabel|entries|people|history|secret|label/)
    const other = k.endsWith(id) ? view : id
    assert.ok(!text.includes(other), "a copy does not lead to the other link")
  }
  const secret = await anna.evaluate(() => localStorage.getItem("gridlings.secret")!.slice(1, -1))
  assert.ok(!JSON.stringify(kept).includes(secret))
  step("a copy holds the drawing and nothing about people")

  for (const u of (await stored(anna)).map((u) => new URL(u))) {
    assert.ok(!u.href.includes(id) && !u.href.includes(view), `${u} is no mini`)
    assert.doesNotMatch(u.pathname, /^\/(api|auth|mcp|live|m|v|healthz)\b|3mf$/)
  }
  const texts = await anna.evaluate(async () => { let all = ""; for (const n of await caches.keys()) { const c = await caches.open(n); for (const r of await c.keys()) if (/html|\/$|\/de/.test(r.url)) all += await (await c.match(r))!.text() } return all })
  assert.ok(!texts.includes(id) && !texts.includes(view) && !texts.includes("Annabel"))
  step("the stored app knows no mini and no account")

  await anna.close(); await away()
  const p = await page(annas)
  await p.goto(site + "/de")
  await says(p, ".offline-bar", /Du bist offline/); await says(p, ".past", /Ritter.*Kopie/)
  const size = p.viewportSize()!
  await p.setViewportSize({ width: 390, height: 844 })
  await until("the figure has the room between the message and the headline", () => p.evaluate(() => {
    const y = (what: string) => document.querySelector(what)!.getBoundingClientRect()
    return y(".scene3d").top === 0 && y(".top").bottom > y(".offline-bar").bottom && y(".words").top - y(".top").bottom > 150
  }))
  await p.setViewportSize(size)
  await p.locator('[data-start="empty"]').first().click(); await says(p, ".status", /offline/)
  assert.equal(p.url(), site + "/de"); await shot(p, "offline-start")
  assert.ok(await p.locator('[data-start="goblin"] img').evaluate((i: HTMLImageElement) => { i.loading = "eager"; return i.decode().then(() => i.naturalWidth > 0) }), "the pictures are there")
  await p.goto(site + "/de/guides/pixel-art-to-3d-print"); await p.getByRole("heading", { level: 1 }).waitFor(); await says(p, ".offline-bar", /offline/)
  for (const path of [`/m/${id}`, `/v/${view}`]) {
    await p.goto(site + path)
    await p.locator(".board").waitFor()
    assert.equal(await p.locator("h1.title").textContent(), "Ritter"); await says(p, ".copy-note", /Offline-Kopie, Stand: .*\d\d:\d\d/); await says(p, ".colours", /\d,\d/)
    // Nothing to change it with, and nothing that needs the server
    assert.equal(await p.locator(".tools, .paint, #title, #download").count(), 0); assert.equal(await p.locator('footer a[href="/de"]').count(), 1)
    assert.equal(await p.locator("html").getAttribute("lang"), "de")
    const [file] = await Promise.all([p.waitForEvent("download"), p.locator("#save-copy").click()])
    assert.deepEqual(fromFile(JSON.parse(fromPicture(await readFile(await file.path()))!)), doc)
    await p.locator(".view canvas").first().waitFor()
  }
  await shot(p, "offline-copy")
  await p.goto(`${site}/m/${"unknown".padEnd(id.length, "x")}`); await p.getByRole("heading", { name: "Du bist offline" }).waitFor(); await says(p, "main", /keine Kopie/); await shot(p, "offline-unknown")
  for (const path of ["/gallery", "/account", "/pricing", "/checkout?plan=year", "/cancel", "/withdraw", "/terms"]) { await p.goto(site + path); await p.getByRole("heading", { name: "Du bist offline" }).waitFor() }
  const dead = await annas.newPage(); await dead.goto(`${site}/m/${"unknown".padEnd(id.length, "x")}`); await dead.getByRole("heading", { name: "Du bist offline" }).waitFor()
  await p.goto(`${site}/m/${id}`); await says(p, ".copy-note", /Offline-Kopie/); await p.waitForTimeout(6000)
  await back()
  await p.locator(".tools").waitFor({ timeout: 20_000 }); assert.equal(await p.locator(".copy-note").count(), 0)
  await dead.getByRole("heading", { name: "Du bist offline" }).waitFor({ state: "detached", timeout: 12_000 }); await dead.close()
  const { rev } = await s.file(id)
  await p.locator(".board").focus(); await p.keyboard.press("ArrowUp"); await p.keyboard.press("ArrowRight"); await p.keyboard.press("Space")
  await until("it is the live mini again", async () => (await s.file(id)).rev > rev && (await p.locator(".offline").textContent()) === "")
  step("without a connection the app opens in its language, shows recent minis, and goes on by itself")

  // The network is cut while drawing: that goes on as ever.
  await annas.setOffline(true); await says(p, ".offline", /./)
  for (const key of ["ArrowLeft", "ArrowLeft", "Space"]) await p.keyboard.press(key) // to a pixel in another colour
  const before = (await s.file(id)).rev
  await annas.setOffline(false)
  await until("what was drawn meanwhile arrives", async () => (await s.file(id)).rev > before)
  step("a page that was open goes on drawing, and sends it later")

  // A server that takes longer than anybody waits: the page from the device comes first, then the real one, and that is it.
  let wait = 0
  const slow = createServer((req, res) => void setTimeout(() => {
    const r = request(s.url + req.url, { method: req.method, headers: { ...req.headers, host: `localhost:${port}` } }, (a) => { res.writeHead(a.statusCode!, a.headers); a.pipe(res) })
    r.on("error", () => res.destroy()); req.pipe(r)
  }, /text\/html/.test(req.headers.accept ?? "") ? wait : 0))
  await new Promise<void>((done) => slow.listen(0, "127.0.0.1", done))
  const far = `http://localhost:${(slow.address() as AddressInfo).port}`, patient = await page(await context("de-DE")), loads: string[] = []
  await patient.goto(far + "/de"); await ready(patient, "/index.html"); await patient.waitForFunction(() => navigator.serviceWorker.controller)
  wait = 3600
  patient.on("domcontentloaded", () => loads.push(patient.url()))
  await patient.goto(far + "/privacy"); await patient.getByRole("heading", { name: "Du bist offline" }).waitFor()
  await patient.getByRole("heading", { name: "Datenschutz" }).first().waitFor({ timeout: 15_000 }); await patient.waitForTimeout(6000)
  assert.equal(loads.length, 2); assert.equal(await patient.getByRole("heading", { name: "Du bist offline" }).count(), 0)
  await patient.context().close(); slow.closeAllConnections(); slow.close()
  step("a slow server does not make a page open again and again")

  // ---- when a copy goes ----
  const ask = (path: RegExp, how: () => { status: number; body: string }) => p.route(path, (r) => r.fulfill({ contentType: "application/json", ...how() }))
  const recheck = async () => { await Promise.all([p.waitForResponse(/api\/minis\?ids=/), p.goto(site + "/de")]); await p.waitForTimeout(200) }
  await p.goto(site + "/de")
  await ask(/api\/minis\?ids=/, () => ({ status: 503, body: '{"error":"busy"}' }))
  await recheck(); assert.equal((await copies(p)).length, 2, "a server in trouble costs no copy")
  await p.unroute(/api\/minis\?ids=/)
  await recheck(); assert.equal((await copies(p)).length, 2, "and neither does a mini that is fine")
  // Gone, as the start page learns it, also where there are no accounts
  const lost = await start(p, "slime", "/de"); await until("a copy", async () => (await copies(p)).includes(lost))
  await p.goto(site + "/de"); await away(); for (const f of await readdir(data)) if (f.startsWith(lost)) await rm(join(data, f))
  await back({}); await recheck()
  assert.ok(!(await copies(p)).includes(lost)); assert.ok((await copies(p)).includes(id))
  await p.goto(`${site}/m/${id}`); await p.locator(".board").waitFor()
  await away(); await back()
  // Deleted, with the page open and in the gallery of this browser
  await p.goto(site + "/de"); await p.locator(".account a").click(); await p.getByRole("link", { name: "Continue as user 101" }).click()
  await p.waitForURL("**/de*"); await p.locator('.account a[href="/gallery"]').waitFor()
  assert.ok(await p.evaluate(() => !!navigator.serviceWorker.controller), "the service worker was there while signing in")
  const mine = await start(p, "goblin", "/de"), second = await page(annas)
  await until("a copy", async () => (await copies(p)).includes(mine))
  await second.goto(site + "/gallery"); await second.locator(".kept li .danger, .kept li button").last().waitFor()
  await second.getByRole("button", { name: /löschen/i }).first().click(); await second.getByRole("dialog").getByRole("button", { name: /löschen/i }).click()
  await until("the copy is gone", async () => !(await copies(p)).includes(mine))
  await until("the open page says so", async () => (await p.locator(".board").count()) === 0)
  // The same with nobody there to hear it from the server
  const shut = await start(p, "potion", "/de"); await until("a copy", async () => (await copies(p)).includes(shut)); await p.goto(site + "/de")
  await second.goto(site + "/gallery"); await second.getByRole("button", { name: /löschen/i }).first().click(); await second.getByRole("dialog").getByRole("button", { name: /löschen/i }).click()
  await until("the copy is gone", async () => !(await copies(p)).includes(shut))
  step("copies go when their mini is gone, and stay when the server only has trouble")

  // A link that was replaced
  const swap = await start(p, "sword", "/de"); await until("a copy", async () => (await copies(p)).includes(swap))
  await second.goto(`${site}/m/${swap}`); await second.locator(".board").waitFor()
  await second.goto(site + "/de")
  const cookie = (await annas.cookies()).map((c) => `${c.name}=${c.value}`).join("; ")
  const done = await fetch(`${site}/api/minis/${swap}/links`, { method: "POST", headers: { cookie, origin: site }, body: JSON.stringify({ replace: "edit" }) })
  assert.ok(done.ok, `${done.status} ${await done.text()}`)
  await until("the copy of the old link is gone", async () => !(await copies(p)).includes(swap))
  // Only the twelve latest
  for (let i = 0; i < 13; i++) { const r = await fetch(site + "/api/minis", { method: "POST", body: "{}" }); const { id } = await r.json() as { id: string }; await second.goto(`${site}/m/${id}`); await second.locator(".board").waitFor() }
  await until("twelve copies", async () => (await copies(second)).length === 12); assert.ok(!(await copies(second)).includes(id))
  await second.close()
  // No room: everything else works as ever.
  const full = await page(await context())
  await full.addInitScript(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k.startsWith("gridlings.copy.")) throw new DOMException("full", "QuotaExceededError"); set.call(this, k, v) } })
  await start(full, "potion"); await full.waitForTimeout(1300); assert.deepEqual(await copies(full), []); await full.context().close()
  step("replaced links and older minis take their copies along, and without room there are none")

  // ---- a new version ----
  const drawing = await page(annas); await drawing.goto(`${site}/m/${await start(p, "mushroom", "/de")}`); await drawing.locator(".board").waitFor()
  await drawing.evaluate(() => { (window as any).same = true })
  const names = await readdir(join(app, "dist/assets")), [entry] = names.filter((f) => /^index-.*\.js$/.test(f)), [older] = names.filter((f) => /^account-.*\.js$/.test(f))
  await otherVersion(join(app, "dist"))
  const visit = await page(annas); await visit.goto(site + "/de")
  const running = (p: Page) => p.evaluate(() => new URL(document.querySelector<HTMLScriptElement>("script[type=module][src]")!.src).pathname)
  assert.notEqual(await running(visit), `/assets/${entry}`, "the next visit has the new version")
  await visit.evaluate(() => navigator.serviceWorker.ready.then((r) => r.update())); await visit.waitForTimeout(1500)
  assert.equal(await drawing.evaluate(() => (window as any).same), true, "the open drawing is not loaded again")
  const one = drawing.url().split("/m/")[1]!, was = (await s.file(one)).rev
  await drawing.locator(".board").focus(); await drawing.keyboard.press("ArrowUp"); await drawing.keyboard.press("Space"); await until("it can still be drawn", async () => (await s.file(one)).rev > was)
  // What the old version has not loaded yet is still there. Not from the memory of the browser: "no-store".
  assert.ok(older); assert.equal((await fetch(site + `/assets/${older}`)).status, 404)
  assert.ok(await drawing.evaluate(async (e) => (await fetch(e, { cache: "no-store" })).ok, `/assets/${older}`))
  // Neither does this server have the texts in another language that the old page asks for: it opens again and finds them.
  await Promise.all([drawing.waitForEvent("load"), drawing.locator(".language select").first().selectOption("es")]); await drawing.locator(".board").waitFor(); assert.equal(await drawing.locator("html").getAttribute("lang"), "es")
  await drawing.close(); await p.close(); await visit.goto(site + "/de"); await visit.waitForTimeout(1500); await visit.goto(site + "/de")
  await until("only the new version is stored", async () => { const n = await visit.evaluate(() => caches.keys()); return n.length === 1 && !(await stored(visit)).some((u) => u.endsWith(`/${entry}`)) })
  await ready(visit, "/index.html"); await ready(visit, "/de")
  await away(); await visit.goto(site + "/de"); await says(visit, ".offline-bar", /offline/); assert.notEqual(await running(visit), `/assets/${entry}`); await back()
  step("the next visit gets the new version, and an open drawing keeps its own")

  // ---- installing ----
  const french = await context("fr-FR"), f = await page(french)
  await f.goto(site + "/"); await ready(f, "/index.html"); await f.goto(site + "/fr"); await ready(f, "/fr")
  // Only the whole Chromium can tell, not the one without a window. On a page without a manifest it has to complain.
  const whole = await chromium.launch({ channel: "chromium", executablePath: process.env.CHROMIUM }).catch(() => null)
  if (whole) {
    const w = await (await whole.newContext()).newPage(), cdp = await w.context().newCDPSession(w)
    const complaints = async () => (await cdp.send("Page.getInstallabilityErrors")).installabilityErrors.map((e) => e.errorId).filter((e) => e !== "in-incognito")
    await w.goto(site + "/icon.svg"); assert.notDeepEqual(await complaints(), [])
    await w.goto(site + "/fr"); await until("it can be installed", async () => !(await complaints()).length)
    assert.deepEqual((await cdp.send("Page.getAppManifest")).errors, []); await whole.close()
    step("Chromium finds nothing that is in the way of installing")
  } else console.log("- NOT CHECKED: whether Chromium would install it. Run: pnpm exec playwright install chromium")
  const install = f.locator(".install"); assert.equal(await install.isVisible(), false)
  await f.evaluate(() => { const e = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt: async () => { (window as any).asked = e.defaultPrevented; return { outcome: "accepted" } } }); dispatchEvent(e) })
  await install.waitFor(); await shot(f, "install-button"); await install.click()
  await until("it was asked", () => f.evaluate(() => (window as any).asked)); await install.waitFor({ state: "hidden" }); await says(f, ".status", /install/); assert.equal(await f.evaluate(() => document.activeElement?.id), "open-file", "the keyboard goes on from there")
  await f.evaluate(() => dispatchEvent(new Event("appinstalled")))
  assert.equal(await f.evaluate(() => localStorage.getItem("gridlings.lang")), '"fr"')
  // As an iPhone tells it. Chromium does not let a test say that this is the installed app.
  const opened = await page(french); await opened.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }))
  await opened.goto(site + "/"); await opened.waitForURL("**/fr"); assert.equal(await opened.locator(".install").isVisible(), false)
  await away(); await opened.goto(site + "/"); await opened.waitForURL("**/fr"); await says(opened, ".offline-bar", /hors ligne/); assert.equal(await opened.locator("html").getAttribute("lang"), "fr")
  // A language that is not on this device must not lock anybody out of the start page.
  await opened.locator('.languages a[lang="es"]').click(); await until("it says so", async () => (await opened.locator(".languages .language-said").textContent()) === fr["language.offline"])
  assert.ok(await opened.locator(".languages .language-said").evaluate((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight }), "where the person can see it"); assert.equal(new URL(opened.url()).pathname, "/fr")
  await opened.evaluate(() => localStorage.setItem("gridlings.lang", '"es"'))
  await opened.goto(site + "/"); await says(opened, ".offline-bar", /./); await opened.locator('[data-start="knight"]').waitFor(); assert.equal(new URL(opened.url()).pathname, "/")
  // Somebody who was only ever at the German page types the short address.
  const only = await page(await context("de-DE")); await back(); await only.goto(site + "/de"); await ready(only, "/index.html"); await ready(only, "/de")
  await away(); await only.goto(site + "/"); await only.waitForURL("**/de"); await only.locator('[data-start="knight"]').waitFor(); await says(only, ".offline-bar", /offline/)
  await back()
  step("the app can be installed when the browser says so, and opens in the language of the person")
  // On phones the button hangs below the row of links, where the offer of another language is too. A tap must reach what is written there.
  await Promise.all([320, 412, 800].map(async (width) => {
    const c = await browser.newContext({ locale: "en", viewport: { width, height: width === 800 ? 360 : 740 } }), p = await c.newPage()
    for (const path of ["/", "/de", "/fr", "/es"]) {
      await p.goto(site + path)
      if (path !== "/") await p.locator(".offer:not([hidden])").waitFor()
      const covered = () => p.evaluate(() => {
        dispatchEvent(new Event("beforeinstallprompt", { cancelable: true }))
        return [".install", "#open-file", ".offer:not([hidden])"].flatMap((name) => {
          const e = document.querySelector<HTMLElement>(name); if (!e) return []
          const words = document.createRange(); words.selectNodeContents(e); const r = words.getBoundingClientRect()
          if (!r.width) return [name + " is not shown"]
          return [[r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]].some(([x, y]) => document.elementFromPoint(x!, y!) !== e) ? [name] : []
        })
      })
      await until("the button to install is there", async () => !(await covered()).includes(".install is not shown"))
      assert.deepEqual(await covered(), [], `${path} at ${width} px`)
    }
    await c.close()
  }))
  step("on phones nothing covers the button to install, the file or the other language")
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await s.stop()
  for (const d of [data, app]) await rm(d, { recursive: true, force: true })
  await github.close()
}
process.exit(0)

/** As if something had changed in every file: they all get other names. */
async function otherVersion(dist: string) {
  const assets = join(dist, "assets"), names = (await readdir(assets)).filter((f) => /\.(js|css)$/.test(f)), other = (f: string) => f.replace(/\.(js|css)$/, "2.$1")
  const files = [...names.map((f) => join(assets, f)), join(dist, "index.html"), join(dist, "sw.js"), join(dist, ".vite/manifest.json")]
  for (const f of files) {
    let text = await readFile(f, "utf8")
    for (const n of names) text = text.replaceAll(n, other(n))
    if (f.endsWith("sw.js")) text = text.replace(/version:?"?:?\s*["`](\w+)["`]/, (all, v) => all.replace(v, v + "2"))
    // The server keeps the files of one version only, as after a deployment. Browsers have the old ones.
    await writeFile(f, text)
    for (const z of [".br", ".gz"]) await rm(f + z, { force: true })
  }
  for (const n of names) { await rename(join(assets, n), join(assets, other(n))); for (const z of [".br", ".gz"]) await rm(join(assets, n + z), { force: true }) }
}
