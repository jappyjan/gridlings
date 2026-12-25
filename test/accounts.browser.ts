// The pages around accounts in a real browser, with a stand-in for GitHub and a throwaway
// data folder. Run `pnpm build` first. SHOTS=<folder> also saves screenshots.
import assert from "node:assert/strict"
import { readFile, utimes, writeFile as write } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { chromium, type BrowserContext, type Page } from "playwright"
import { unzipSync } from "fflate"
import { toFile } from "../shared/doc.ts"
import { fromPicture } from "../shared/picture.ts"
import { STARTERS } from "../shared/starters.ts"
import { settings, startGitHub } from "./github.ts"
import { startServer } from "./harness.ts"

const DAY = 86_400_000, github = await startGitHub(), env = (url: string) => settings(github, url.replace("127.0.0.1", "localhost"))
let s = await startServer(env)
const port = Number(new URL(s.url).port), site = s.url.replace("127.0.0.1", "localhost")
const browser = await chromium.launch({ args: ["--enable-features=WebMCP,WebMCPTesting", "--enable-experimental-web-platform-features", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] })
const step = (t: string) => console.log("✔", t), errors: string[] = []
const shot = async (p: Page, name: string, fullPage = false) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, name + ".png"), fullPage }) }
const context = async (width = 1280, height = 860) => browser.newContext({ viewport: { width, height }, acceptDownloads: true })
const page = async (c: BrowserContext) => {
  const p = await c.newPage()
  p.on("pageerror", (e) => errors.push(e.message))
  p.on("console", (m) => { if (m.type() === "error" && !/WebSocket|ERR_CONNECTION|Failed to load resource|error occurred when fetching the script/.test(m.text())) errors.push(m.text()) })
  return p
}
/** Whoever comes through a link says a name first. */
const enter = async (p: Page, name: string) => { await p.locator("#my-name").fill(name); await p.keyboard.press("Enter"); await p.locator(".board").waitFor() }
const until = async (what: string, f: () => Promise<boolean>) => { for (let i = 0; i < 200; i++) { if (await f().catch(() => false)) return; await new Promise((r) => setTimeout(r, 50)) } assert.fail(what) }
const says = (p: Page, where: string, text: RegExp) => until(`${where} says ${text}`, async () => text.test((await p.locator(where).allTextContents()).join(" ")))
/** Changes the database as if time had passed. */
const sql = (text: string, ...args: (string | number)[]) => { const db = new DatabaseSync(join(s.data, "gridlings.db"), { timeout: 5000 }); try { db.prepare(text).run(...args) } finally { db.close() } }
const fits = async (p: Page) => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${p.url()} does not scroll sideways`)
/** The title and every button of the open dialog can be told from its background. */
const readable = async (p: Page) => assert.deepEqual(await p.evaluate(() => {
  const light = (c: string) => { const [r, g, b] = c.match(/[\d.]+/g)!.map((x) => { const v = Number(x) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! }
  const d = document.querySelector("dialog[open]")!
  return [...d.querySelectorAll("h1, p, a, button")].filter((e) => {
    const own = getComputedStyle(e), back = own.backgroundColor === "rgba(0, 0, 0, 0)" ? getComputedStyle(d).backgroundColor : own.backgroundColor
    const [a, b] = [light(own.color), light(back)].sort((x, y) => y - x)
    return (a! + 0.05) / (b! + 0.05) < 4.5
  }).map((e) => e.textContent)
}), [], "readable dialog")

try {
  const annas = await context(), anna = await page(annas), ben = await page(await context())
  await anna.goto(site)
  await says(anna, ".keeping", /need no account.*24 hours/)
  await shot(anna, "01-home-signed-out")
  await anna.getByRole("button", { name: /Knight/ }).click()
  await anna.waitForURL("**/m/**")
  const link = anna.url(), id = link.split("/").at(-1)!
  await says(anna, ".life", /Nobody keeps this mini yet\. It will be removed tomorrow at \d\d:\d\d/)
  await shot(anna, "02-editor-anonymous-creator")
  await ben.goto(link); await ben.getByRole("link", { name: "Sign in with GitHub" }).waitFor(); await shot(ben, "03-name"); await enter(ben, "Ben")
  await says(ben, ".life", /Only the person who started it can keep it/)
  assert.equal(await ben.getByRole("button", { name: "Keep this mini" }).count(), 0)
  await shot(ben, "03-editor-anonymous-guest")
  step("the date and how to keep the mini are there from the first moment")

  // Cancelled, then done; drawn right before leaving
  await anna.getByRole("button", { name: "Keep this mini" }).click()
  await readable(anna); await shot(anna, "04-keep-dialog")
  await anna.getByRole("dialog").getByRole("button", { name: "Sign in with GitHub" }).click()
  await anna.getByRole("link", { name: "Cancel" }).click()
  await says(anna, ".life", /Signing in was cancelled/)
  assert.equal(anna.url(), link)
  // Too long at GitHub: the way back is forgotten, the mini is not
  await anna.getByRole("button", { name: "Keep this mini" }).click()
  await anna.getByRole("dialog").getByRole("button", { name: "Sign in with GitHub" }).click()
  await annas.clearCookies({ name: "gridlings-signin" })
  await anna.getByRole("link", { name: "Continue as user 101" }).click()
  await says(anna, ".life", /Signing in did not work/)
  assert.equal(anna.url(), link)
  // A link with a wrong secret does not cost the right one
  await anna.goto(`${link}#keep=${"x".repeat(43)}`); await until("the address is clean", async () => anna.url() === link)
  await anna.reload(); await anna.locator(".board").waitFor()
  await shot(anna, "05-sign-in-cancelled")
  await anna.locator(".board").focus()
  for (let i = 0; i < 12; i++) { await anna.keyboard.press("ArrowLeft"); await anna.keyboard.press("Space") }
  await anna.getByRole("button", { name: "Keep this mini" }).click()
  await anna.getByRole("dialog").getByRole("button", { name: "Sign in with GitHub" }).click()
  await anna.getByRole("link", { name: "Continue as user 101" }).click()
  await says(anna, ".life", /This mini is in your gallery\. Free until/)
  assert.equal(anna.url(), link)
  await says(ben, ".life", /Somebody keeps this mini in their gallery/)
  assert.equal(await anna.evaluate(() => localStorage.getItem("gridlings.keep")), "[]")
  assert.notEqual((await s.file(id)).doc.cells, STARTERS.knight!.cells, "what was drawn right before is there")
  await shot(anna, "06-editor-kept-owner")
  step("keeping goes through sign-in and back by itself, and everyone sees it")

  // Without the clicks: one in each state, and one made by an agent
  const make = async (name: string) => { await anna.goto(site); await anna.getByRole("button", { name: new RegExp(name) }).first().click(); await anna.waitForURL("**/m/**"); return anna.url().split("/").at(-1)! }
  await anna.goto(site)
  await says(anna, ".keeping", /straight into your gallery/)
  const old = await make("Goblin"), locked = await make("Dragon|Potion|Wizard|Slime|Ghost|Mushroom")
  sql("UPDATE minis SET kept_at = ? WHERE id = ?", Date.now() - 80 * DAY, old); sql("UPDATE minis SET kept_at = ? WHERE id = ?", Date.now() - 95 * DAY, locked)
  await anna.goto(site + "/gallery")
  await until("three minis", async () => (await anna.locator(".kept li").count()) === 3)
  await says(anna, ".kept", /Read-only, because its free period has ended/); await says(anna, ".kept", /then read-only for 30 days/); await says(anna, "p", /3 of 20 minis/)
  await shot(anna, "07-gallery", true)
  const field = anna.getByRole("textbox", { name: "Name" }).nth(await anna.locator(".kept li").evaluateAll((all, i) => all.findIndex((li) => li.innerHTML.includes(i)), id))
  await field.fill("Sir Pixel"); await field.press("Enter")
  await until("Ben sees the new name", async () => (await ben.locator("#title").inputValue()) === "Sir Pixel")
  const [zip] = await Promise.all([anna.waitForEvent("download"), anna.getByRole("button", { name: "Save all as ZIP" }).click()])
  const inside = unzipSync(await readFile(await zip.path()))
  assert.equal(Object.keys(inside).length, 3); assert.ok(inside["sir-pixel.gridlings.png"])
  const [file] = await Promise.all([anna.waitForEvent("download"), anna.getByRole("button", { name: "Save Sir Pixel as a file" }).click()])
  const saved = { name: file.suggestedFilename(), mimeType: "image/png", buffer: await readFile(await file.path()) }, text = fromPicture(saved.buffer)!
  assert.equal(saved.name, "sir-pixel.gridlings.png")
  if (process.env.SHOTS) await write(join(process.env.SHOTS, saved.name), saved.buffer)
 ; assert.doesNotMatch(text, /Guest|entries|keep/)
  step("the gallery shows, renames and saves")

  await anna.goto(`${site}/m/${locked}`)
  await says(anna, ".life", /Read-only, because its free period has ended/)
  assert.equal(await anna.locator(".tools").evaluate((e) => (e as HTMLElement).inert), true)
  await anna.locator(".board").focus()
  for (let i = 0; i < 4; i++) { await anna.keyboard.press("Space"); await anna.keyboard.press("ArrowUp") }
  await says(anna, ".toast", /read-only because its free period has ended/)
  await shot(anna, "08-editor-locked-owner")
  await anna.getByRole("button", { name: "Share" }).click()
  await says(anna, "dialog[open]", /It is read-only/); assert.equal(await anna.getByText("Bring an agent").isVisible(), false)
  await shot(anna, "08-share-locked"); await anna.keyboard.press("Escape")
  await anna.getByRole("button", { name: "Download 3MF" }).click()
  await Promise.all([anna.waitForEvent("download"), anna.getByRole("button", { name: /^Bambu Studio and others/ }).click()])
  await anna.goto(`${site}/m/${old}`)
  await says(anna, ".life", /then read-only for 30 days, then deleted/)
  await shot(anna, "09-editor-ends-soon")
  step("a locked mini can be looked at and downloaded, not changed")

  // Files
  await ben.goto(site)
  const chooser = ben.waitForEvent("filechooser")
  await ben.getByRole("button", { name: "Open a file" }).click()
  await (await chooser).setFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") })
  await says(ben, ".status", /not a Gridlings file/)
  // A picture without a mini in it: any screenshot
  await ben.locator("input[type=file]").setInputFiles({ name: "x.png", mimeType: "image/png", buffer: await ben.screenshot() })
  await says(ben, ".status", /no mini in this picture/)
  await shot(ben, "10-home-wrong-file")
  // The files from before they were pictures
  await ben.locator("input[type=file]").setInputFiles({ name: "old.gridlings.json", mimeType: "application/json", buffer: Buffer.from(toFile(STARTERS.goblin!)) })
  await ben.waitForURL("**/m/**")
  await ben.goto(site)
  await ben.locator("input[type=file]").setInputFiles(saved)
  await ben.waitForURL("**/m/**")
  assert.notEqual(ben.url(), link)
  await until("the same drawing", async () => (await ben.locator("#title").inputValue()) === "Sir Pixel")
  const bens = ben.url().split("/").at(-1)!
  step("a file opens as a new mini")

  // The last hours, and gone while the page is open
  // The latest of three times counts, so all three have to be long ago.
  await s.end()
  const before = Date.now() - 22.5 * 3_600_000
  sql("UPDATE minis SET changed_at = ? WHERE id = ?", before, bens)
  sql("UPDATE meta SET value = ? WHERE key = 'active_since'", before)
  await utimes(join(s.data, bens + ".json"), new Date(before), new Date(before))
  s = await startServer(env, { data: s.data, port })
  await says(ben, ".life", /removed (today|tomorrow)/)
  await until("urgent", async () => ben.locator(".life.urgent").isVisible())
  await shot(ben, "11-editor-last-hours")
  await ben.goto(site)
  await says(ben, ".past", /removed (today|tomorrow) at/); await says(ben, ".past", /kept/)
  await shot(ben, "12-home-recent", true)
  await ben.goto(link)
  await ben.locator(".board").waitFor()
  await anna.goto(site + "/gallery")
  await anna.getByRole("button", { name: "Delete Sir Pixel" }).click()
  assert.equal(await anna.evaluate(() => document.activeElement!.textContent), "Cancel")
  await readable(anna); await shot(anna, "13-gallery-delete")
  await anna.getByRole("dialog").getByRole("button", { name: "Delete" }).click()
  await ben.getByRole("heading", { name: "This mini is gone" }).waitFor()
  await says(ben, "main", /deleted by its owner/)
  await shot(ben, "14-removed-while-open")
  await Promise.all([ben.waitForEvent("download"), ben.getByRole("button", { name: "Save as file" }).click()])
  await ben.reload()
  await ben.getByRole("heading", { name: "This mini is gone" }).waitFor()
  assert.equal(await ben.getByRole("button", { name: "Save as file" }).count(), 0)
  step("a removed mini says so, in an open page and in a new one")

  // Away while it was removed
  const cleo = await page(await context())
  await cleo.goto(`${site}/m/${old}`)
  await enter(cleo, "Cleo")
  await cleo.context().setOffline(true)
  await says(cleo, ".offline", /Offline\. Keep drawing/)
  const agent = (tool: string, args: object) => cleo.evaluate(async ([n, a]) => {
    const c = (document as any).modelContext, r = await c.executeTool((await c.getTools()).find((x: any) => x.name === n), a)
    return typeof r === "string" ? JSON.parse(r) : r
  }, [tool, args] as const)
  const waiting = agent("wait_for_changes", { since_rev: 1000, seconds: 50 })
  await anna.getByRole("button", { name: "Delete Goblin" }).click()
  await anna.getByRole("dialog").getByRole("button", { name: "Delete" }).click()
  await says(anna, ".status", /Goblin was deleted/)
  await cleo.context().setOffline(false)
  await cleo.getByRole("heading", { name: "This mini is gone" }).waitFor({ timeout: 15_000 })
  assert.match((await waiting).error, /deleted by its owner/); assert.match((await agent("set_mini", { name: "x" })).error, /deleted by its owner/)
  step("a page that was offline finds out too, and so does an agent waiting in it")

  // A keep link from an agent
  const made = await s.tool("create_mini", { name: "Agent's ghost", start_from: "knight" })
  const lost = await (await browser.newContext()).newPage()
  await lost.goto(made.link + "?signin=cancelled"); await lost.getByText("Signing in was cancelled. Nothing has changed.").waitFor(); assert.ok(!lost.url().includes("signin")); await shot(lost, "13-name-cancelled"); await lost.context().close()
  await anna.goto(made.link); await anna.getByRole("heading", { name: "What is your name?" }).waitFor(); assert.equal(await anna.getByRole("link", { name: "Sign in with GitHub" }).isVisible(), false)
  await enter(anna, "Anna"); await says(anna, ".life", /Only the person who started it/)
  await anna.evaluate((to) => { location.href = to }, made.keep_link) // in the same tab
  await anna.getByRole("button", { name: "Keep this mini" }).waitFor()
  assert.ok(!anna.url().includes("#")); await says(anna, ".life", /Nobody keeps this mini yet/)
  await anna.getByRole("button", { name: "Share" }).click()
  assert.ok(!(await anna.locator("#share").inputValue()).includes("keep"))
  await says(anna, "dialog[open]", /both links stop working\. Keep it, and they go on working/); assert.equal(await anna.getByRole("button", { name: /^Replace/ }).count(), 0)
  await shot(anna, "14-share-unowned")
  await anna.keyboard.press("Escape")
  await anna.getByRole("button", { name: "Keep this mini" }).click()
  await says(anna, ".life", /in your gallery/)
  await until("the focus is not lost with the button", () => anna.evaluate(() => document.activeElement?.textContent === "Your gallery"))
  step("a keep link offers to keep, and disappears from the address")

  // The owner replaces the links
  const url1 = anna.url(), dora = await page(await context()), viewer = await page(await context())
  await anna.getByRole("button", { name: "Share" }).click()
  const view1 = await anna.locator("#share-view").inputValue()
  await dora.goto(url1); await enter(dora, "Dora"); await viewer.goto(view1); await enter(viewer, "Vera")
  await anna.keyboard.press("Escape"); await anna.locator(".here").click(); await says(anna, "#people-here", /Dora.*Vera.*Only you see them/); await shot(anna, "14-people-owner"); await anna.keyboard.press("Escape"); await anna.getByRole("button", { name: "Share" }).click()
  const own = await annas.newPage(); await own.goto(view1); await own.locator(".board").waitFor(); await own.close()
  await dora.getByRole("button", { name: "Share" }).click(); assert.equal(await dora.getByRole("button", { name: /^Replace/ }).count(), 0, "only for the owner"); await dora.keyboard.press("Escape")
  await shot(anna, "14-share-owner")
  // One was away, and one is the owner's own second tab
  const away = await page(await context()), tab = await annas.newPage()
  for (const p of [away, tab]) { await p.goto(url1); if (p === away) await enter(p, "Away"); await p.locator(".board").waitFor() }
  await away.context().setOffline(true); await says(away, ".offline", /Offline/); await away.waitForTimeout(3000)
  await anna.getByRole("button", { name: "Replace edit link" }).click()
  await says(anna, "dialog[open]", /stops working at once\. Everybody who is drawing with it/); await readable(anna); await shot(anna, "14-replace-edit")
  await anna.getByRole("dialog", { name: "Replace the edit link?" }).getByRole("button", { name: "Replace edit link" }).click()
  await anna.waitForURL((u) => u.href !== url1); await anna.locator(".board").waitFor(); await says(anna, "body", /The edit link was replaced/)
  const url2 = anna.url(), id2 = made.link.split("/m/")[1]!
  await dora.getByRole("heading", { name: "This link no longer works" }).waitFor(); await says(dora, "main", /The owner replaced this link\./); assert.ok(!(await dora.content()).includes(url2.split("/").at(-1)!))
  await shot(dora, "14-replaced"); let tries = 0; dora.on("websocket", () => tries++); await dora.waitForTimeout(2500); assert.equal(tries, 0, "it does not try for ever")
  assert.ok(await viewer.locator(".board").isVisible())
  await tab.getByRole("link", { name: "your gallery" }).waitFor(); assert.ok(await tab.getByRole("link", { name: "your gallery" }).evaluate((a) => getComputedStyle(a).color === getComputedStyle(a.parentElement!).color), "readable"); await shot(tab, "14-replaced-owner"); await tab.close()
  assert.equal(await dora.getByRole("link", { name: "your gallery" }).count(), 0)
  await away.context().setOffline(false)
  await away.getByRole("heading", { name: "This link no longer works" }).waitFor({ timeout: 5000 }); await says(away, "main", /Maybe the owner replaced it\. Ask the owner/); await shot(away, "14-replaced-away"); await away.close()
  await anna.getByRole("button", { name: "Share" }).click(); assert.equal(await anna.locator("#share-view").inputValue(), view1)
  await anna.getByRole("button", { name: "Replace view-only link" }).click()
  await anna.getByRole("dialog", { name: "Replace the view-only link?" }).getByRole("button", { name: "Replace view-only link" }).click()
  await until("a new view-only link", async () => (await anna.locator("#share-view").inputValue()) !== view1); await says(anna, ".said", /The view-only link was replaced/)
  await viewer.getByRole("heading", { name: "This link no longer works" }).waitFor(); assert.equal(await viewer.getByRole("button", { name: "Save as file" }).count(), 0)
  await anna.keyboard.press("Escape"); await anna.goto(site); assert.equal(await anna.locator(`.past a[href="${new URL(url1).pathname}"]`).count(), 0); await anna.goto(site + "/gallery")
  await until("the gallery has the new link", async () => (await anna.locator(`.kept a[href="${new URL(url2).pathname}"]`).count()) > 0)
  for (const p of [dora, viewer]) { await p.goto(site); await until("the mini is not called removed", async () => /\(link no longer works\)/.test((await p.locator(".past li").first().textContent())!)) }
  // Signed out while the page is open, and then the connection drops: the page asks, and nothing drawn is lost
  const out = await annas.newPage(), cookies = await annas.cookies()
  await out.goto(url2); await out.evaluate(() => localStorage.removeItem("gridlings.name")); await out.reload(); await out.locator(".board").waitFor()
  await annas.clearCookies(); await annas.setOffline(true); await says(out, ".offline", /Offline/); const drawnBefore = (await s.file(id2)).rev
  await out.locator(".board").focus()
  for (let i = 0; i < 12; i++) { await out.keyboard.press("ArrowLeft"); await out.keyboard.press("Space") }
  await annas.setOffline(false)
  const asks = out.getByRole("dialog", { name: "What is your name?" }); await asks.waitFor(); await readable(out); await shot(out, "14-name-while-open")
  await out.keyboard.press("Escape"); await out.keyboard.press("Escape"); await asks.waitFor()
  await asks.locator("#my-name").fill("Anna"); await out.keyboard.press("Enter")
  await until("back, under a name", async () => (await out.locator(".offline").textContent()) === "" && (await out.locator(".my-name strong").textContent()) === "Anna")
  await until("what was drawn meanwhile is there", async () => (await s.file(id2)).rev > drawnBefore)
  await annas.addCookies(cookies); await out.close()
  await dora.close(); await viewer.close()
  step("the owner replaces either link, and whoever had the old one is told")

  // Accounts, privacy, imprint
  await anna.goto(site + "/account")
  await says(anna, "dl", /2 of 20/)
  await shot(anna, "15-account")
  for (const [path, words] of [["privacy", /only the number of your GitHub account/], ["imprint", /Test Operator\s+Test Street 1\s+12345 Test Town/]] as const) {
    await anna.goto(`${site}/${path}`); await says(anna, "main", words); await shot(anna, `16-${path}`, true)
  }
  // Phone width
  const phone = await annas.newPage()
  await phone.setViewportSize({ width: 360, height: 740 })
  for (const path of ["/", "/gallery", "/account", "/privacy", "/imprint", `/m/${locked}`]) {
    await phone.goto(site + path); await phone.waitForTimeout(500); await fits(phone); await shot(phone, `17-phone${path.replaceAll("/", "-").replace(locked, "locked")}`)
  }
  const guest = await page(await context(360, 740))
  await guest.goto(`${site}/m/${bens}`); await fits(guest); await enter(guest, "Gustav")
  await says(guest, ".life", /Only the person/); await fits(guest)
  const friend = await page(await context(360, 740))
  await friend.goto(`${site}/m/${bens}`); await enter(friend, "Frida")
  await until("two people", async () => (await guest.locator(".people > span").count()) === 2)
  assert.ok(await guest.evaluate(() => { const box = document.querySelector(".people")!.getBoundingClientRect(); return [...document.querySelectorAll(".people > span")].every((e) => e.getBoundingClientRect().right <= box.right + 1) }), "nobody in the drawing is cut off")
  await friend.close()
  await shot(guest, "17-phone-editor-guest")
  await guest.goto(site + "/gallery"); await says(guest, "main", /Sign in to see/); await shot(guest, "18-gallery-signed-out")
  step("every page fits on a phone")

  // High contrast takes away colours and shadows: buttons and dialogs still need an edge.
  await anna.emulateMedia({ forcedColors: "active" })
  await anna.goto(site + "/gallery")
  await anna.getByRole("button", { name: /^Delete/ }).first().click()
  assert.deepEqual(await anna.evaluate(() => [...document.querySelectorAll("dialog[open], dialog[open] button, .kept a.secondary")].filter((e) => !parseFloat(getComputedStyle(e).borderTopWidth)).map((e) => e.textContent)), [])
  await anna.keyboard.press("Escape")
  await anna.emulateMedia({ forcedColors: null })
  step("high contrast shows where the buttons are")

  await anna.goto(site + "/account")
  const went = (await (await anna.request.get(site + "/api/gallery")).json() as { minis: { id: string }[] }).minis.map((m) => m.id)
  for (const id of went) { await anna.goto(`${site}/m/${id}`); await anna.locator(".board").waitFor(); assert.ok(await anna.evaluate((id) => !!localStorage.getItem("gridlings.copy." + id), id)) }
  await anna.goto(site + "/account")
  await anna.getByRole("button", { name: "Delete my account" }).click()
  await says(anna, "dialog", /your account and the 2 minis/)
  await readable(anna); await shot(anna, "19-account-delete")
  await Promise.all([anna.waitForEvent("download"), anna.getByRole("button", { name: "Save all as ZIP first" }).click()])
  await anna.getByRole("dialog").getByRole("button", { name: "Delete my account and 2 minis" }).click()
  await anna.getByRole("heading", { name: "Your account was deleted" }).waitFor()
  const copied = (id: string) => anna.evaluate((id) => !!localStorage.getItem("gridlings.copy." + id), id)
  for (const id of went) await until("their copies go as well", async () => !(await copied(id)))
  await anna.goto(site + "/gallery"); await says(anna, "main", /Sign in to see/)
  step("deleting the account names what goes with it")

  // The database is broken: drawing goes on
  await anna.goto(site); await anna.getByRole("link", { name: "Sign in with GitHub" }).click(); await anna.getByRole("link", { name: "Continue as user 101" }).click(); await says(anna, ".keeping", /straight into your gallery/)
  await s.end()
  const { writeFile, rm } = await import("node:fs/promises")
  await writeFile(join(s.data, "gridlings.db"), "nonsense".repeat(1000))
  for (const x of ["-wal", "-shm"]) await rm(join(s.data, "gridlings.db" + x), { force: true })
  s = await startServer(env, { data: s.data, port })
  await anna.goto(site + "/gallery"); await says(anna, "main", /temporarily unavailable/); await shot(anna, "20-accounts-down")
  await anna.goto(site); await anna.getByRole("button", { name: /Knight/ }).click()
  await says(anna, ".life", /not in your gallery, because accounts are temporarily unavailable/); await shot(anna, "20-started-while-down")
  await ben.goto(`${site}/m/${bens}`); await ben.locator(".board").waitFor(); await says(ben, ".life", /temporarily unavailable.*no mini is removed/); await shot(ben, "20-editor-while-down")
  await s.end()
  for (const f of ["gridlings.db", "gridlings.db.expected"]) await rm(join(s.data, f))
  s = await startServer({}, { data: s.data, port })
  await ben.goto(site); await ben.waitForTimeout(500)
  // Only the questions mention accounts, and say that there are none.
  assert.equal(await ben.locator("header, .film, .past, .end").getByText(/Sign in|account|removed/i).count(), 0); await says(ben, ".faq", /has no accounts/); await shot(ben, "21-home-not-set-up")
  await ben.goto(`${site}/m/${bens}`); await ben.locator(".board").waitFor(); assert.equal(await ben.locator(".life").isVisible(), false)
  step("without a database, or without the settings, everything else works")
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await s.stop()
  await (await import("node:fs/promises")).rm(s.data, { recursive: true, force: true })
  await github.close()
}
process.exit(0)
