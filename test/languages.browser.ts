// Every page and dialog in every language, on a phone and on a desktop: nothing is left in English and nothing is cut off.
// Run `pnpm build` first. SHOTS=<folder> also saves screenshots.
import assert from "node:assert/strict"
import { mkdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { chromium, type BrowserContext, type Page } from "playwright"
import { de } from "../shared/lang/de/app.ts"
import { en } from "../shared/lang/en/app.ts"
import { es } from "../shared/lang/es/app.ts"
import { fr } from "../shared/lang/fr/app.ts"
import { LANGUAGES, type Lang, type Plural } from "../shared/say.ts"
import { settings, startGitHub } from "./github.ts"
import { startServer } from "./harness.ts"

const APP: Record<Lang, Record<string, string | Plural>> = { en, de, fr, es }, HTML = { en: "en-GB", de: "de-DE", fr: "fr-FR", es: "es-ES" }
const github = await startGitHub(), s = await startServer((url) => ({ TRUST_PROXY: "1", ...settings(github, url.replace("127.0.0.1", "localhost")) })), site = s.url.replace("127.0.0.1", "localhost")
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] })
type Box = { x: number; y: number; width: number; height: number }
const step = (t: string) => console.log("✔", t), wrong: string[] = []
const until = async (what: string, f: () => Promise<unknown>) => { for (let i = 0; i < 200; i++) { if (await f().catch(() => false)) return; await new Promise((r) => setTimeout(r, 50)) } assert.fail(what) }
let visitor = 0
const context = (lang: Lang, width = 1440, height = 900, more: object = {}) => browser.newContext({ locale: HTML[lang], viewport: { width, height }, extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${++visitor}` }, ...more })
const page = async (c: BrowserContext, name = "Kim") => {
  const p = await c.newPage()
  p.setDefaultTimeout(15_000)
  if (name) await p.addInitScript((n) => { if (!localStorage.getItem("gridlings.name")) localStorage.setItem("gridlings.name", JSON.stringify(n)) }, name)
  p.on("pageerror", (e) => wrong.push(e.message))
  return p
}

/** What a page in this language may not show: the English texts that are other ones in this language */
const left = (lang: Lang) => Object.entries(en).flatMap(([k, v]) => (typeof v === "string" && !v.includes("{") && !v.includes("[") && v !== APP[lang][k] && !Object.values(APP[lang]).includes(v) ? [v] : []))
/** Looks at everything that is there now, also at what only screen readers say. */
async function look(p: Page, lang: Lang, what: string) {
  assert.equal(await p.locator("html").getAttribute("lang"), lang, what)
  const found = await p.evaluate(({ english, lang }) => {
    const all = new Set<string>(english), left: string[] = [], cut: string[] = []
    const shown = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    const name = (e: Element) => `${e.tagName.toLowerCase()}.${e.className} "${(e.textContent ?? "").trim().slice(0, 40)}"`
    for (const e of document.querySelectorAll("body *")) {
      if (e.closest("[lang]")!.getAttribute("lang") !== lang) continue
      for (const n of e.childNodes) if (n.nodeType === 3 && all.has(n.textContent!.trim())) left.push(n.textContent!)
      for (const a of ["aria-label", "title", "alt", "placeholder"]) if (all.has(e.getAttribute(a) ?? "")) left.push(`${a}: ${e.getAttribute(a)}`)
      if (!shown(e) || !e.textContent?.trim() || e.closest(".where, .language-said, .words, canvas, select")) continue
      const box = e.getBoundingClientRect(), style = getComputedStyle(e)
      if (!box.width || style.clipPath !== "none") continue
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())
      // Names that people give may end in "…". Whatever the program says may not.
      if (own && style.overflowX !== "visible" && e.scrollWidth > e.clientWidth + 1 && style.textOverflow !== "ellipsis" && !["auto", "scroll"].includes(style.overflowX)) cut.push(`cut off: ${name(e)}`)
      if (own && style.overflowX === "visible" && e.scrollWidth > e.clientWidth + 1 && style.display !== "inline") cut.push(`too long: ${name(e)}`)
      if (own && !e.closest(".people, .shots, .colours, .history, pre, code") && (box.right > innerWidth + 1 || box.left < -1)) cut.push(`outside: ${name(e)}`)
    }
    // Buttons and labels in one row must not lie on each other.
    const parts = [...document.querySelectorAll("button, a, select, label, summary")].filter((e) => shown(e) && e.getBoundingClientRect().width)
    for (const [i, a] of parts.entries()) for (const b of parts.slice(i + 1)) {
      if (a.parentElement !== b.parentElement || a.contains(b) || b.contains(a)) continue
      const x = a.getBoundingClientRect(), y = b.getBoundingClientRect()
      if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > 2 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 2) cut.push(`on each other: ${name(a)} and ${name(b)}`)
    }
    if (document.documentElement.scrollWidth > innerWidth) cut.push(`scrolls sideways: ${document.documentElement.scrollWidth}`)
    return [...left.map((t) => `English: ${t}`), ...cut]
  }, { english: left(lang), lang })
  wrong.push(...found.map((f) => `${what} (${lang}, ${p.viewportSize()!.width}): ${f}`))
  if (process.env.SHOTS) { await mkdir(process.env.SHOTS, { recursive: true }); await p.screenshot({ path: join(process.env.SHOTS, `${what}-${lang}-${p.viewportSize()!.width}.png`) }) }
}
const say = (lang: Lang, key: keyof typeof en) => (APP[lang][key] as string)

async function tour(lang: Lang, width: number, height: number) {
  const c = await context(lang, width, height), p = await page(c), front = lang === "en" ? "" : `/${lang}`, phone = width < 500
  for (const [what, path] of [["start", front || "/"], ["guide-1", `${front}/guides/pixel-art-to-3d-print`], ["guide-2", `${front}/guides/multicolour-3mf-bambu-studio-orcaslicer`], ["guide-3", `${front}/guides/draw-with-ai-agents`], ["privacy", "/privacy"], ["imprint", "/imprint"], ["gallery-out", "/gallery"], ["missing", `${front}/nothing`]] as const) {
    await p.goto(site + path); await p.locator("h1, h2").first().waitFor(); await until("no waiting text", async () => !(await p.locator("main").textContent())!.includes(say(lang, "gallery.loading"))); await look(p, lang, what)
  }
  await p.goto(`${site}${front || "/"}?missing`); await p.locator(".status").waitFor(); await look(p, lang, "start-missing")
  await p.locator('[data-start="knight"]').click(); await p.waitForURL("**/m/**"); await p.locator(".board").waitFor()
  const edit = p.url(); await look(p, lang, "editor")
  if (phone) for (const [i, b] of (await p.locator(".tabs button").all()).entries()) { await b.click(); await look(p, lang, `editor-tab-${i}`) }
  await p.locator("summary").evaluateAll((all) => all.forEach((d) => ((d.parentElement as HTMLDetailsElement).open = true))); await look(p, lang, "editor-settings")
  for (const id of ["people-here", "history", "more-files"]) { await p.evaluate((id) => document.getElementById(id)!.showPopover(), id); await look(p, lang, `editor-${id}`); await p.evaluate((id) => document.getElementById(id)!.hidePopover(), id) }
  // Every dialog, by the button that opens it
  if (phone) await p.locator(".tabs button").first().click()
  for (const key of ["head.share", "bar.keep"] as const) {
    await p.getByRole("button", { name: say(lang, key), exact: true }).first().click(); await p.locator("dialog[open]").waitFor(); await look(p, lang, `dialog-${key}`); await p.keyboard.press("Escape")
  }
  await p.locator(".board").focus(); await p.keyboard.press("ArrowDown"); await p.keyboard.press("Space")
  await p.evaluate(() => document.getElementById("history")!.showPopover()); await p.locator(".history li").first().waitFor(); await look(p, lang, "history")
  await p.locator(".history-head button").click(); await p.locator(".versions[open] .shots button").first().click(); await look(p, lang, "versions"); await p.keyboard.press("Escape")
  await p.evaluate(() => document.querySelectorAll<HTMLElement>("[popover]").forEach((e) => e.hidePopover()))
  // Somebody else, who has to say a name, and who only looks
  const other = await page(await context(lang, width, height), "")
  await other.goto(edit); await other.locator("#my-name").waitFor(); await other.keyboard.press("Enter"); await look(other, lang, "name")
  const view = await p.locator("#share-view").evaluate((e: HTMLInputElement) => e.value)
  await other.goto(view); await other.locator("#my-name").fill("Lou"); await other.keyboard.press("Enter"); await other.locator(".viewing .board").waitFor(); await look(other, lang, "view")
  await other.context().close()
  // With an account
  await p.goto(`${site}/auth/github?back=/gallery`); await p.locator("a").first().click(); await p.waitForURL("**/gallery*"); await p.locator("h1").waitFor(); await look(p, lang, "gallery-empty")
  await p.goto(site + (front || "/")); await p.locator('.account a[href="/gallery"]').waitFor(); await look(p, lang, "start-signed-in")
  await p.locator('[data-start="slime"]').click(); await p.waitForURL("**/m/**"); await p.locator(".board").waitFor(); await look(p, lang, "editor-owner")
  await p.goto(site + "/gallery"); await p.locator(".kept li").first().waitFor(); await look(p, lang, "gallery")
  await p.goto(site + "/account"); await p.locator(".danger").waitFor(); await look(p, lang, "account"); await p.locator(".danger").click(); await p.locator("dialog[open]").waitFor(); await look(p, lang, "account-delete")
  await c.close()
}

try {
  // Two languages at a time, so that slow machines can keep up
  for (const two of [["en", "de"], ["fr", "es"]] as const) await Promise.all(two.flatMap((lang) => [tour(lang, 360, 740), tour(lang, 1440, 900)]))
  assert.deepEqual([...new Set(wrong)], [])
  step("every page and dialog is in its language, whole, on a phone and on a desktop")

  // Which language applies: the choice, then the public page somebody came from, then the browser.
  const c = await context("es"), p = await page(c), lang = () => p.locator("html").getAttribute("lang")
  const words = new Set<string>(); p.on("request", (r) => words.add(new URL(r.url()).pathname))
  await p.goto(site + "/privacy"); assert.equal(await lang(), "es")
  await p.goto(site + "/"); assert.equal(await lang(), "en", "nobody is sent away from a public page"); await p.locator('.offer[lang="es"]').waitFor()
  await p.goto(site + "/fr"); assert.equal(await lang(), "fr"); await p.goto(site + "/privacy"); await p.locator("h1").waitFor(); assert.equal(await lang(), "fr")
  // The switch can be reached and used with the keyboard alone.
  await p.locator("footer select").focus(); await Promise.all([p.waitForEvent("load"), p.keyboard.press("d")]); await until("German", async () => (await lang()) === "de")
  await until("the keyboard is where it was", () => p.evaluate(() => !!document.activeElement?.matches("footer select")))
  await p.goto(site + "/fr"); assert.equal(await lang(), "fr", "the address decides"); await p.goto(site + "/imprint"); assert.equal(await lang(), "de", "the choice stays"); await p.reload(); assert.equal(await lang(), "de")
  step("the language follows the address, the choice, the page before and the browser, in this order")

  // After too many wrong links the server answers for every mini, and the page leaves its words alone. On a phone, nothing covers anything.
  const lost = await browser.newContext({ locale: "de", viewport: { width: 360, height: 740 }, extraHTTPHeaders: { "x-forwarded-for": "192.0.2.77" }, serviceWorkers: "block" }), r = await page(lost)
  await r.goto(site + "/"); await r.locator('.offer[lang="de"]').waitFor()
  assert.ok(await r.evaluate(() => {
    const box = (e: Element) => e.getBoundingClientRect(), offer = box(document.querySelector(".offer:not([hidden])")!)
    return [...document.querySelectorAll(".ways-in > *, .ways-in a, .words h1")].map(box).filter((b) => b.width).every((b) => b.bottom <= offer.top || b.top >= offer.bottom)
  }), "the offer covers nothing")
  await r.goto(site + "/guides/multicolour-3mf-bambu-studio-orcaslicer"); assert.equal(await r.locator("h1").evaluate((e) => getComputedStyle(e).fontVariantLigatures), "none", "fi would look like an A")
  await r.goto(site + "/de?missing"); await r.locator(".status:not(:empty)").waitFor()
  assert.ok(await r.evaluate(() => document.querySelector(".notice")!.getBoundingClientRect().bottom <= document.querySelector(".step h1")!.getBoundingClientRect().top), "the notice leaves the start buttons free")
  const { id: fine } = await (await lost.request.post(`${site}/api/minis`, { data: {} })).json() as { id: string }
  await Promise.all(Array.from({ length: 35 }, (_, i) => lost.request.get(`${site}/m/wrong-link-${"x".repeat(14)}${10 + i}`, { maxRedirects: 0 })))
  await r.goto(`${site}/m/${fine}`); await r.getByRole("heading", { name: say("de", "no.title") }).waitFor(); await r.waitForTimeout(1500)
  assert.equal(await r.locator("h1").textContent(), say("de", "no.title")); await lost.close()
  step("what the server says stays, and nothing covers the header or the buttons of a phone")

  // A page loads the texts of one language only, and the drawing does not wait for the 3D preview.
  const own = await context("fr", 1440, 900, { serviceWorkers: "block" }), q = await page(own), files = new Set<string>()
  q.on("request", (r) => files.add(new URL(r.url()).pathname))
  const held: (() => Promise<void>)[] = []
  await q.route(/preview-[^/]*\.js/, (r) => { held.push(() => r.continue()) })
  await q.goto(site + "/fr"); await q.locator('[data-start="knight"]').click(); await q.waitForURL("**/m/**"); await q.locator(".board").waitFor()
  const id = q.url().split("/m/")[1]!, rev = async () => (await s.file(id)).rev
  const fresh = await rev(); await q.locator(".board").focus(); await q.keyboard.press("ArrowUp"); await q.keyboard.press("Space"); await until("it is drawn without 3D", async () => (await rev()) > fresh)
  await until("3D was asked for", async () => held.length); assert.equal(await q.locator(".view canvas").count(), 0)
  for (const go of held) await go()
  const manifest = JSON.parse(await readFile("dist/.vite/manifest.json", "utf8")) as Record<string, { file: string }>
  const texts = Object.entries(manifest).flatMap(([k, v]) => { const l = /shared\/lang\/(\w\w)\//.exec(k)?.[1]; return l && files.has(`/${v.file}`) ? [l] : [] })
  assert.deepEqual([...new Set(texts)], ["fr"]); await own.close()
  step("only one language is loaded, and nobody waits for the 3D preview to draw")

  // Two people in one mini, each in their own language, and one of them changes it before everything is sent.
  const anna = await page(await context("de"), "Anna"), ben = await page(await context("es"), "Ben")
  await anna.goto(site + "/de"); await anna.locator('[data-start="knight"]').click(); await anna.waitForURL("**/m/**"); await anna.locator(".board").waitFor()
  // What Ben sends can be held back.
  let hold = false
  const letters: (() => void)[] = []
  await ben.routeWebSocket(/\/live\//, (ws) => { const server = ws.connectToServer(); ws.onMessage((m) => { if (hold) letters.push(() => server.send(m)); else server.send(m) }) })
  await ben.goto(anna.url()); await ben.locator(".board").waitFor()
  const mini = anna.url().split("/m/")[1]!, empty = (await s.file(mini)).rev
  await anna.locator(".board").focus(); await anna.keyboard.press("ArrowUp"); await anna.keyboard.press("Space")
  const line = (p: Page, l: Lang) => until(`the line in ${l}`, async () => (await p.locator("body").textContent())!.includes(say(l, "did.pencil")))
  await line(anna, "de"); await line(ben, "es")
  await until("her stroke is stored", async () => (await s.file(mini)).rev > empty); const before = (await s.file(mini)).rev
  const pick = (l: Lang) => ben.evaluate((l) => { const e = document.querySelector<HTMLSelectElement>(".language select")!; e.value = l; e.dispatchEvent(new Event("change")) }, l)
  await ben.context().setOffline(true); await until("Ben is offline", async () => !!(await ben.locator(".offline").textContent()))
  await pick("fr"); await until("he is told", async () => (await ben.locator(".language-said").first().textContent()) === es["language.offline"])
  await ben.context().setOffline(false); await until("Ben is back", async () => !(await ben.locator(".offline").textContent()))
  hold = true; await ben.evaluate(() => { (window as any).same = true })
  await ben.locator(".board").focus(); await ben.keyboard.press("ArrowRight"); await ben.keyboard.press("ArrowRight"); await ben.keyboard.press("Space")
  await pick("fr"); await until("it waits", async () => (await ben.locator(".language-said").first().textContent()) === es["language.waits"]); await ben.waitForTimeout(500)
  assert.equal(await ben.evaluate(() => (window as any).same), true, "the page stays until everything is sent"); assert.equal((await s.file(mini)).rev, before)
  hold = false; for (const go of letters) go()
  await until("what Ben drew is there", async () => (await s.file(mini)).rev > before)
  await until("Ben reads French", async () => (await ben.locator("html").getAttribute("lang")) === "fr" && (await ben.locator(".board").count()) === 1); await line(ben, "fr")
  assert.equal(ben.url(), anna.url())
  step(`people read one history in ${LANGUAGES.de}, ${LANGUAGES.es} and ${LANGUAGES.fr}, and changing the language loses nothing`)

  // On a phone, what the page says about the connection lies free, in every language.
  for (const l of ["en", "de", "fr", "es"] as const) {
    const c = await context(l, 360, 740), p = await page(c)
    await p.goto(anna.url()); await p.locator(".board").waitFor(); await c.setOffline(true); await until("offline", async () => !!(await p.locator(".offline").textContent())); await p.waitForTimeout(200)
    const [text, paint, log, board] = await Promise.all([".offline", ".paint", ".log", ".board"].map(async (w) => (await p.locator(w).boundingBox())!)) as [Box, Box, Box, Box]
    assert.ok(paint.y + paint.height <= text.y && text.y + text.height <= log.y + 1 && board.y + board.height <= paint.y + 1 && log.x + log.width <= 360, `${l}: ${JSON.stringify([text, paint, log, board])}`)
    if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `offline-editor-${l}-360.png`) })
    await c.close()
  }
  step("on a phone nothing covers the message that there is no connection")

  // A mini that is gone can still be saved, so choosing a language there must not open the page again.
  await anna.goto(`${site}/auth/github?back=/de`); await anna.locator("a").first().click(); await anna.locator('.account a[href="/gallery"]').waitFor()
  await anna.locator('[data-start="slime"]').click(); await anna.waitForURL("**/m/**"); await anna.locator(".board").waitFor()
  const doomed = anna.url().split("/m/")[1]!
  await until("it is in the gallery", async () => (await (await anna.context().request.get(site + "/api/gallery")).json()).minis.some((m: { id: string }) => m.id === doomed))
  await anna.evaluate(() => { (window as any).same = true })
  assert.ok((await anna.context().request.delete(`${site}/api/gallery/${doomed}`, { headers: { origin: site } })).ok())
  await anna.getByRole("heading", { name: say("de", "open.gone") }).waitFor()
  await anna.locator(".language select").first().selectOption("es")
  await anna.getByRole("heading", { name: say("es", "open.gone") }).waitFor(); assert.equal(await anna.locator("html").getAttribute("lang"), "es")
  assert.equal(await anna.evaluate(() => (window as any).same), true); await anna.getByRole("button", { name: say("es", "save.file") }).waitFor()
  step("the page of a mini that is gone changes its language and keeps the drawing")
  assert.deepEqual(wrong, [])
} finally {
  await browser.close()
  await s.stop()
  await github.close()
}
process.exit(0)
