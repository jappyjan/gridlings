// End to end: two people, an agent inside the page (WebMCP) and an agent over HTTP (MCP)
// in one drawing. Run `pnpm build` first. SHOTS=<folder> also saves screenshots.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { unzipSync } from "fflate"
import { chromium, type Page } from "playwright"
import { WebSocket } from "ws"

const PORT = 4799, URL_ = `http://localhost:${PORT}`, data = await mkdtemp(join(tmpdir(), "gridlings-"))
const serve = async (env: Record<string, string> = {}) => {
  const p = spawn(process.execPath, ["server/main.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: data, ...env }, stdio: ["ignore", "pipe", "inherit"] })
  await new Promise((ok) => p.stdout.once("data", ok))
  return p
}
let server = await serve()
const browser = await chromium.launch({ args: ["--enable-features=WebMCP,WebMCPTesting", "--enable-experimental-web-platform-features", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] })
const step = (s: string) => console.log("✔", s)
const shot = async (p: Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, name + ".png") }) }
try {
  const errors: string[] = []
  /** `name`: chosen on an earlier visit. "" for somebody who has to enter one. */
  const open = async (size = { width: 1440, height: 900 }, name = "Someone") => {
    const p = await (await browser.newContext({ viewport: size, acceptDownloads: true })).newPage()
    if (name) await p.addInitScript((n) => { if (!localStorage.getItem("gridlings.name")) localStorage.setItem("gridlings.name", JSON.stringify(n)) }, name)
    p.on("pageerror", (e) => errors.push(e.message))
    p.on("console", (m) => { if (m.type() === "error" && !/WebSocket|ERR_CONNECTION|Failed to load resource|error occurred when fetching the script/.test(m.text())) errors.push(m.text()) })
    return p
  }
  /** The page that asks for a name, before there is anything of the mini */
  const enter = async (p: Page, name: string, shots = "") => {
    await p.getByRole("heading", { name: "What is your name?" }).waitFor(); assert.equal(await p.locator(".board").count(), 0)
    await p.waitForTimeout(200); if (shots) await shot(p, shots)
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scrolling")
    for (const wrong of ["", "   ", "Author"]) { await p.locator("#my-name").fill(wrong); await p.keyboard.press("Enter"); await p.locator(".wrong:not(:empty)").waitFor() }
    if (shots) await shot(p, shots + "-wrong")
    await p.locator("#my-name").fill(name); await p.locator(".naming-form .primary").click(); await p.locator(".board").waitFor()
  }
  const anna = await open(undefined, ""), ben = await open(undefined, "")
  // What Anna's page sends, and what Ben's hears. The number from before there were secrets was shown to everyone.
  const sent: string[] = [], shown: string[] = [], got: string[] = []
  await anna.addInitScript(() => localStorage.setItem("gridlings.id", '"0123456789abcdef"'))
  anna.on("websocket", (ws) => { ws.on("framesent", (f) => sent.push(String(f.payload))); ws.on("framereceived", (f) => shown.push(String(f.payload))) }); ben.on("websocket", (ws) => ws.on("framereceived", (f) => got.push(String(f.payload))))
  await anna.goto(URL_)
  await anna.getByRole("button", { name: "Start with an empty canvas" }).click()
  await anna.waitForURL("**/m/**")
  const link = anna.url(), mini = link.split("/").at(-1)!
  await anna.locator(".board").waitFor(); assert.equal(await anna.getByRole("heading", { name: "What is your name?" }).count(), 0, "its author is not asked")
  await ben.goto(link)
  await enter(ben, "Ben", "name-edit")
  await ben.reload(); await ben.locator(".board").waitFor(); assert.equal(await ben.locator(".my-name strong").textContent(), "Ben", "asked once")

  const mcp = new Client({ name: "test", version: "1" })
  await mcp.connect(new StreamableHTTPClientTransport(new URL(URL_ + "/mcp")))
  const call = async (name: string, args: object = {}) => {
    const r: any = await mcp.callTool({ name, arguments: { mini: link, agent_name: "Claude", ...args } })
    if (r.isError) throw new Error(r.content[0].text)
    return r.content[0].type === "text" ? JSON.parse(r.content[0].text) : r.content[0]
  }
  /** Calls a WebMCP tool the way a browser agent does. */
  const webmcp = (p: Page, name: string, args: object = {}) => p.evaluate(async ([n, a]) => {
    const c = (document as any).modelContext, t = (await c.getTools()).find((x: any) => x.name === n)
    const r = await c.executeTool(t, a)
    return typeof r === "string" ? JSON.parse(r) : r
  }, [name, args] as const)
  const board = async (p: Page) => (await p.locator(".board").boundingBox())!
  const row = async (y: number) => (await call("get_mini")).rows[y]
  const until = async (what: string, f: () => Promise<boolean>) => { for (let i = 0; i < 240; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 50)) } assert.fail(what) }

  // A person draws with the mouse
  const b = await board(anna), mid = { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  const waiting = call("wait_for_changes", { since_rev: (await call("get_mini")).rev, seconds: 10 })
  await anna.mouse.move(mid.x - 60, mid.y)
  await anna.mouse.down()
  await anna.mouse.move(mid.x + 60, mid.y, { steps: 4 })
  await anna.mouse.up()
  let heard = await waiting
  assert.equal(heard.changed, true)
  // On a slow machine the stroke may pause long enough to be reported in two parts.
  if (!heard.rows.some((r: string) => /kkk/.test(r))) heard = await call("wait_for_changes", { since_rev: heard.rev, seconds: 5 })
  assert.ok(heard.rows.some((r: string) => /kkk/.test(r)))
  step("a stroke by a person reaches an agent that is waiting")

  // The HTTP agent draws, both people see it
  const drawn = await call("draw_rows", {
    clear_first: true, mirror: true, name: "Ghost",
    colors: [{ key: "g", name: "Ghost white", hex: "#dfe7ea", height_mm: 0.8 }, { key: "e", name: "Eye", hex: "#1d1f24", height_mm: 1.2 }],
    rows: ["....kkkk", "..kkgggg", ".kgggggg", ".kgggggg", "kggeeggg", "kggeeggg", "kggggggg", "kggggggk", "kgggggkk", "kggggggk", "kggggggg", "kggggggg", "kgkgggkg", "kk.kkk.k"],
  })
  assert.deepEqual(drawn.check.problems, [])
  for (const p of [anna, ben]) await until("the title follows", async () => (await p.locator("#title").inputValue()) === "Ghost")
  await until("the agent is listed", async () => (await ben.locator(".people .agent").textContent())!.startsWith("Claude"))
  await shot(ben, "agent-draws")
  step("an MCP agent draws a figure and everyone sees it")

  await anna.getByRole("button", { name: "Rename the mini" }).click()
  assert.equal(await anna.locator("#title").evaluate((t: HTMLInputElement) => document.activeElement === t && t.value.slice(t.selectionStart!, t.selectionEnd!)), "Ghost")
  await anna.keyboard.press("Enter")
  step("the pencil next to the name starts renaming")

  // The agent in the page
  const tools = await anna.evaluate(async () => (await (document as any).modelContext.getTools()).map((t: any) => t.name))
  assert.equal(tools.length, 8, String(tools))
  const web = await webmcp(anna, "set_colors", { colors: [{ key: "r", hex: "#e0457b" }] })
  assert.equal(web.colors.find((c: any) => c.key === "r").hex, "#e0457b")
  await webmcp(anna, "draw_shapes", { mirror: true, shapes: [{ shape: "rect", key: "r", x: 2, y: 7, x2: 3, y2: 7 }] })
  await until("ben's palette", async () => (await ben.locator("#x-r").inputValue()) === "#e0457b")
  assert.match(await row(7), /^kgrrgggkkgggrrgk$/)
  const wrong = await webmcp(anna, "draw_shapes", { shapes: [{ shape: "pixel", key: "Z", x: 1, y: 1 }] })
  assert.match(wrong.error, /no colour "Z"/)
  step("an agent in the browser draws through WebMCP")

  // Undo belongs to each person and leaves the others' work
  await ben.keyboard.press("5")
  const before = await row(0)
  await ben.locator(".board").focus()
  await ben.keyboard.press("ArrowUp")
  for (let i = 0; i < 30; i++) await ben.keyboard.press("ArrowUp")
  await ben.keyboard.press("Space")
  await until("ben's pixel", async () => (await row(0)) !== before)
  await webmcp(anna, "undo")
  assert.match(await row(7), /^kggggg/)
  assert.notEqual(await row(0), before)
  await ben.keyboard.press("Control+z")
  await until("ben's undo", async () => (await row(0)) === before)
  await ben.keyboard.press("Control+Shift+z")
  await until("ben's redo", async () => (await row(0)) !== before)
  await ben.keyboard.press("ArrowLeft")
  await ben.keyboard.press("Space")
  await ben.keyboard.press("Control+z") // twice at once, without waiting for the server
  await ben.keyboard.press("Control+z")
  await until("ben's double undo", async () => (await row(0)) === before)
  step("keyboard drawing works, and undo only takes back your own change")

  // Heights
  const slider = anna.locator("#h-e")
  await slider.fill("2")
  await until("height", async () => (await call("get_mini")).colors.find((c: any) => c.key === "e").height_mm === 2)
  step("a height slider changes the model")

  // Best look, or fewer filament changes
  const plate = async () => (await call("get_mini")).print.plate_color, changes = async (id: string) => Number((await anna.locator(`.way:has(#${id}) .cost`).textContent())!.match(/\d+/)?.[0])
  assert.ok(await anna.getByRole("radio", { name: "Best look" }).isChecked())
  // The ghost's outline is all black, so the inside is too, and the best look costs nothing extra
  const edge = (key: string) => call("draw_shapes", { shapes: [{ shape: "pixel", key, x: 7, y: 0 }] })
  await until("equal costs", async () => (await changes("best-look")) === (await changes("save-filament")))
  assert.match((await anna.locator("#why").textContent())!, /outline is all/)
  await edge("g")
  await until("both costs", async () => (await changes("best-look")) > (await changes("save-filament")))
  await anna.getByRole("radio", { name: "Save filament" }).check()
  await until("a plate", async () => (await plate()) !== "auto")
  await until("Ben sees it too", () => ben.getByRole("radio", { name: "Save filament" }).isChecked())
  await anna.getByRole("radio", { name: "Best look" }).check()
  await until("no plate", async () => (await plate()) === "auto")
  await edge("k")
  await until("equal costs again", async () => (await changes("best-look")) === (await changes("save-filament")))
  step("the switch between best look and saving filament works for everyone")

  // The colours to draw with are beside the tools, and taking one up ends erasing
  const known0 = await call("get_mini"), pressed = () => anna.locator(".tools [aria-pressed=true]").first().getAttribute("aria-label")
  const second = known0.colors[1].name
  await anna.getByRole("radio", { name: second, exact: true }).click()
  await anna.getByRole("button", { name: "Eraser" }).click()
  await anna.getByRole("radio", { name: second, exact: true }).click()
  assert.equal(await pressed(), "Pencil")
  assert.ok(await anna.getByRole("radio", { name: second, exact: true }).isChecked())
  await anna.getByRole("textbox", { name: "Colour name" }).nth(1).focus()
  assert.ok(await anna.evaluate(() => { const side = document.querySelector(".side")!, list = document.querySelector(".colours")!; return side.scrollTop === 0 && list.getBoundingClientRect().bottom <= innerHeight }), "all colours can be changed without scrolling")
  step("a colour is taken up beside the tools")

  // The 3D preview, enlarged
  const scene = anna.locator(".scene canvas"), place = (await scene.boundingBox())!
  await anna.getByRole("button", { name: "Enlarge the 3D preview" }).click()
  const big = (await scene.boundingBox())!
  assert.ok(big.width > 1300 && big.height > 800, `${big.width} x ${big.height}`)
  await until("the picture is as sharp as it is large", () => scene.evaluate((c: HTMLCanvasElement) => c.width === c.clientWidth && c.height === c.clientHeight))
  await anna.getByRole("dialog").getByRole("button", { name: "Taken apart" }).click()
  await anna.keyboard.press("e") // no tool keys while the drawing is covered
  assert.equal(await anna.locator(".board").getAttribute("data-tool"), "pencil")
  await shot(anna, "preview-enlarged")
  await anna.getByRole("dialog").getByRole("button", { name: "Close" }).click()
  await until("the preview is back in its place", async () => JSON.stringify(await scene.boundingBox()) === JSON.stringify(place))
  assert.equal(await anna.evaluate(() => document.activeElement?.ariaLabel), "Enlarge the 3D preview")
  assert.equal(await anna.locator(".view").getByRole("button", { name: "Taken apart" }).getAttribute("aria-pressed"), "true")
  await anna.getByRole("button", { name: "Enlarge the 3D preview" }).click()
  await anna.keyboard.press("Escape")
  await until("Escape closes it too", async () => (await anna.locator(".view .scene").count()) === 1)
  step("the 3D preview can be enlarged and put back")

  // Connection loss: nothing drawn meanwhile is lost
  const known = await call("get_mini"), size = [known.width, known.height], third = known.colors[2].key
  server.kill("SIGTERM")
  await new Promise((r) => server.once("exit", r))
  await anna.locator(".offline:not(:empty)").waitFor()
  await anna.getByRole("button", { name: "Add a colour" }).click()
  // More edits than the server reads in a second: every pixel, twice
  await anna.evaluate(([w, h]) => {
    const board = document.querySelector<HTMLElement>(".board")!, press = (key: string) => board.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }))
    for (const colour of ["2", "3"]) {
      press(colour)
      for (let i = 0; i < 65; i++) { press("ArrowLeft"); press("ArrowUp") }
      for (let y = 0; y < h!; y++, press("ArrowDown")) for (let x = 0; x < w!; x++) { press(" "); if (x < w! - 1) press(y % 2 ? "ArrowLeft" : "ArrowRight") }
    }
  }, size)
  server = await serve()
  await until("offline change arrives", async () => { try { return (await call("get_mini")).colors.length === 7 } catch { return false } })
  await until("all offline pixels arrive", async () => (await call("get_mini")).rows.every((r: string) => r === third.repeat(size[0]!)))
  assert.equal((await call("get_mini")).name, "Ghost")
  step("a server restart keeps the drawing, and offline edits arrive afterwards")

  // File
  await anna.getByRole("button", { name: "Download 3MF" }).click()
  const [file] = await Promise.all([anna.waitForEvent("download"), anna.getByRole("button", { name: /^Bambu Studio and others/ }).click()])
  assert.equal(file.suggestedFilename(), "ghost.3mf")
  assert.ok(unzipSync(await readFile(await file.path()))["3D/3dmodel.model"])
  const made = await call("export_3mf")
  assert.equal((await fetch(made.file)).headers.get("content-type"), "model/3mf")
  assert.equal((await call("see_picture")).mimeType, "image/png")
  step("the 3MF downloads for people and agents")

  await anna.route("**/mini.3mf*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: '{"error":"The server is very busy. Try again in a minute."}' }))
  await anna.getByRole("button", { name: "Download 3MF" }).click()
  await anna.getByRole("button", { name: /^Bambu Studio and others/ }).click()
  await until("the page says why there is no file", async () => /very busy/.test((await anna.locator("[role=status]").allTextContents()).join(" ")))
  await anna.unroute("**/mini.3mf*")
  step("a refused download is not called downloaded")

  // Opening in a slicer. The browser is asked to go to its address, which leads nowhere here.
  const names = ["Bambu Studio", "OrcaSlicer", "Creality Print", "ElegooSlicer", "Snapmaker Orca", "QIDI Studio", "Cura"]
  const computer = async (userAgent: string, address = link) => {
    const p = await (await browser.newContext({ viewport: { width: 1280, height: 600 }, userAgent })).newPage(), asked: string[] = []
    p.on("pageerror", (e) => errors.push(e.message))
    await p.addInitScript(() => localStorage.setItem("gridlings.name", '"Someone"'))
    const cdp = await p.context().newCDPSession(p)
    await cdp.send("Page.enable")
    cdp.on("Page.frameRequestedNavigation", (e) => { if (!/^(https?|blob):/.test(e.url)) asked.push(e.url) })
    let sockets = 0
    p.on("websocket", () => sockets++)
    await p.goto(address)
    await p.locator(".board").waitFor()
    return { p, asked, sockets: () => sockets }
  }
  const says = (p: Page, text: RegExp) => until(`the page says ${text}`, async () => text.test((await p.locator(".toast").textContent())!))
  const mac = await computer("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"), windows = await computer("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
  const TRUST = (name: string) => ` If ${name} asks whether you trust this site, choose Yes to continue.`
  const hints: Record<string, string> = { "Bambu Studio": TRUST("Bambu Studio") + " Then click Next, Complete All, Confirm to match the filaments.", "QIDI Studio": TRUST("QIDI Studio") }
  const unpacked = async (asked: string) => unzipSync(new Uint8Array(await (await fetch(decodeURIComponent(asked.split(/:\/\/(?:open\?file=)?/)[1]!))).arrayBuffer()))
  const openMenu = (p: Page) => p.getByRole("button", { name: "Download 3MF" }).click()
  await openMenu(mac.p)
  const group = mac.p.getByRole("group", { name: "Open in", exact: true })
  assert.deepEqual(await group.getByRole("button").allTextContents(), names.map((n) => `Open in ${n}`))
  assert.ok(await mac.p.locator(".menu").evaluate((m) => { const b = m.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight && m.scrollHeight > m.clientHeight }), "the menu fits a small window and scrolls")
  await shot(mac.p, "open-in-small-window")
  await mac.p.locator("#orca-printer").selectOption("h2s")
  await mac.p.keyboard.press("Escape")
  const live = await mac.p.evaluate(() => performance.timeOrigin), connections = mac.sockets()
  for (const [i, name] of names.entries()) {
    await openMenu(mac.p)
    await group.getByRole("button", { name: `Open in ${name}`, exact: true }).focus()
    await mac.p.keyboard.press("Enter")
    const message = `Asked your browser to open ${name}.${hints[name] ?? ""} If nothing happens, install ${name} or use the normal download.`
    await until(`the page says "${message}"`, async () => (await mac.p.locator(".toast").textContent()) === message)
    await until(`${name} is asked for`, async () => mac.asked.length === i + 1)
    const [, scheme, address] = /^([\w-]+):\/\/(?:open\?file=)?(.+)$/.exec(mac.asked[i]!)!, file = decodeURIComponent(address!)
    assert.equal(scheme, ["bambustudioopen", "orcaslicer", "crealityprintlink", "elegooslicer", "snapmaker-orca", "qidistudioopen", "cura"][i])
    assert.match(file, /^http:\/\/localhost:\d+\/print\/\w+\/ghost\.3mf$/); assert.ok(!file.includes(mini))
    const settings = (await unpacked(mac.asked[i]!))["Metadata/project_settings.config"]
    if (name === "OrcaSlicer") assert.match(JSON.parse(new TextDecoder().decode(settings)).printer_settings_id, /H2S/, "the printer chosen in the menu")
    else assert.equal(settings, undefined)
  }
  await openMenu(windows.p)
  await windows.p.getByRole("button", { name: "Open in Bambu Studio" }).click()
  await until("Bambu Studio is asked for", async () => windows.asked.length === 1)
  assert.match(windows.asked[0]!, /^bambustudio:\/\/open\?file=http%3A%2F%2F/)
  await shot(windows.p, "open-in-asked")
  await windows.p.context().close()
  assert.equal(await mac.p.evaluate(() => performance.timeOrigin), live, "the page stays"); assert.equal(mac.p.url(), link)
  await call("set_mini", { name: "Spook" })
  await until("the page is still connected", async () => (await mac.p.locator("#title").inputValue()) === "Spook")
  assert.equal(mac.sockets(), connections, "and was all the time")
  await call("set_mini", { name: "Ghost" })
  await until("the old name is back", async () => (await mac.p.locator("#title").inputValue()) === "Ghost")

  // The second click of a double click lands on the board
  await mac.p.setViewportSize({ width: 760, height: 860 })
  await openMenu(mac.p)
  const cura = (await group.getByRole("button", { name: "Open in Cura" }).boundingBox())!, spot = [cura.x + 20, cura.y + cura.height / 2] as const
  const rows = async () => (await call("get_mini")).rows.join(), untouchedRows = await rows()
  await mac.p.mouse.dblclick(...spot)
  await until("Cura is asked for once more", async () => mac.asked.length === names.length + 1)
  assert.ok(await mac.p.evaluate(([x, y]) => document.elementFromPoint(x, y)!.matches(".board"), spot), "the board is below the menu")
  await mac.p.waitForTimeout(600)
  assert.equal(await rows(), untouchedRows, "a double click draws nothing")
  await openMenu(mac.p)
  await group.getByRole("button", { name: "Open in Cura" }).click()
  await mac.p.locator("#download").click({ timeout: 2000 })
  assert.ok(await mac.p.locator(".menu").isVisible(), "a click elsewhere right after it counts")
  await mac.p.keyboard.press("Escape")
  await until("Cura is asked for again", async () => mac.asked.length === names.length + 2)
  await mac.p.setViewportSize({ width: 1280, height: 600 })

  const so = mac.asked.length, press = async () => { await openMenu(mac.p); await group.getByRole("button", { name: "Open in Cura" }).click() }
  await mac.p.route("**/print-link", (r) => r.fulfill({ status: 503, contentType: "application/json", body: '{"error":"The server is very busy. Try again in a minute."}' }))
  await press(); await says(mac.p, /very busy/)
  await mac.p.unroute("**/print-link")
  await mac.p.route("**/print-link", (r) => r.abort())
  await press(); await says(mac.p, /link could not be made/)
  await mac.p.unroute("**/print-link")
  const bare = await call("create_mini", { mini: undefined }), other = await computer("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36")
  await other.p.goto(bare.link)
  await openMenu(other.p)
  await other.p.getByRole("button", { name: "Open in Cura" }).click()
  await says(other.p, /Nothing is drawn yet/)
  assert.ok(await other.p.locator(".menu").isHidden(), "the menu does not cover the message")
  assert.deepEqual(other.asked, [])
  await other.p.context().close()
  // In one go, so the server cannot have answered yet
  await mac.p.evaluate(() => {
    for (const key of ["ArrowRight", " "]) document.querySelector(".board")!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }))
    ;[...document.querySelectorAll<HTMLElement>(".open-in button")].at(-1)!.click()
  })
  await says(mac.p, /still being saved/)
  // The drawing goes back to what the next steps expect
  await mac.p.getByRole("button", { name: "Undo my last change" }).click()
  await until("the pixel is gone", async () => (await call("get_mini")).rows.every((r: string) => r === third.repeat(size[0]!)))
  server.kill("SIGTERM")
  await new Promise((ok) => server.once("exit", ok))
  await until("the page is offline", async () => /Offline/.test((await mac.p.locator(".offline").textContent())!))
  await press(); await says(mac.p, /You are offline/)
  server = await serve()
  for (const p of [mac.p, anna]) await until("the page is back", async () => (await p.locator(".offline").textContent()) === "")
  assert.equal(mac.asked.length, so, "nothing is opened without a file")
  await mac.p.context().close()
  step("a mini opens in seven slicers, and the page stays")

  // What people are told when something is in the way
  const told = (p: Page, text: RegExp) => until(`the page says ${text}`, async () => text.test((await p.locator("[role=status]").allTextContents()).join(" ")))
  const block = join(data, mini + ".json.tmp")
  await mkdir(block)
  await anna.getByRole("button", { name: "Undo my last change" }).click()
  await told(anna, /Not saved/)
  await shot(anna, "not-saved")
  await rm(block, { recursive: true })
  await until("the message goes away", async () => (await anna.locator(".offline").textContent()) === "")
  const guests: WebSocket[] = []
  for (let i = 0; i < 48; i++) guests.push(new WebSocket(`ws://localhost:${PORT}/live/${mini}`))
  await until("the mini is full", async () => guests.every((g) => g.readyState === g.OPEN))
  const late = await open()
  await late.goto(link)
  await told(late, /This mini is full/)
  await shot(late, "full-room")
  guests[0]!.close()
  await late.locator(".board").waitFor({ timeout: 15_000 })
  for (const width of [1440, 900, 390, 320]) {
    await late.setViewportSize({ width, height: 800 })
    assert.ok(await late.evaluate(() => {
      const row = [...document.querySelector(".bar")!.children].map((e) => e.getBoundingClientRect()).filter((b) => b.width), people = document.querySelector(".people")!.getBoundingClientRect(), here = document.querySelector(".here")!.getBoundingClientRect()
      return row.every((b, i) => !i || b.left >= row[i - 1]!.right) && people.right <= here.right && document.querySelector<HTMLElement>(".bar")!.offsetHeight < 60 && document.documentElement.scrollWidth <= innerWidth
    }), `many people fit into the header at ${width}`)
  }
  for (const g of guests) g.close()
  step("the drawing page says when a mini is full or not saved, and goes on by itself")

  // The start page tells everything without 3D, and only gets it once somebody scrolls
  const visitor = await open(), loaded: string[] = []
  visitor.on("request", (r) => loaded.push(new URL(r.url()).pathname))
  await visitor.goto(URL_)
  await visitor.getByRole("heading", { name: "Draw it in pixels" }).waitFor()
  await visitor.waitForLoadState("networkidle")
  await shot(visitor, "start")
  assert.deepEqual(loaded.filter((f) => /film|preview|three/.test(f)), [], "no 3D before scrolling")
  for (const [i, name] of ["heights", "bed", "apart", "finished"].entries()) {
    await visitor.evaluate((n) => { const b = document.querySelectorAll(".step")[n]!.getBoundingClientRect(); scrollBy(0, b.top + b.height / 2 - innerHeight / 2) }, i + 1)
    if (!i) { await visitor.locator(".scene3d.on").waitFor(); assert.ok(loaded.some((f) => /film/.test(f))) }
    if (process.env.SHOTS) { await visitor.waitForTimeout(1500); await shot(visitor, `start-${name}`) }
  }
  await visitor.getByRole("button", { name: "Pause" }).click()
  const replay = () => visitor.evaluate(() => (document.querySelector(".together canvas") as HTMLCanvasElement).toDataURL())
  await visitor.waitForTimeout(100)
  const paused = await replay()
  await visitor.waitForTimeout(400)
  assert.equal(await replay(), paused, "a paused replay rests")
  await visitor.getByRole("button", { name: "Play" }).click()
  await until("the replay goes on", async () => (await replay()) !== paused)
  await visitor.setViewportSize({ width: 360, height: 740 })
  assert.ok(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the start page does not scroll sideways on a phone")
  // On a phone each text stops below the figure, whole and with nothing in front of it
  for (const n of [0, 1, 2, 3, 4]) {
    await visitor.evaluate((n) => { const s = document.querySelectorAll<HTMLElement>(".step")[n]!; scrollBy({ top: s.getBoundingClientRect().top, behavior: "instant" }) }, n)
    await until(`text ${n + 1} is there to read`, () => visitor.evaluate((n) => {
      const w = document.querySelectorAll<HTMLElement>(".words")[n]!, b = w.getBoundingClientRect()
      return w.style.transform === "" && w.style.opacity === "1" && b.top > innerHeight * 0.2 && b.bottom <= innerHeight && [b.top + 8, b.bottom - 8].every((y) => w.contains(document.elementFromPoint(b.left + 8, y)))
    }, n))
    if (process.env.SHOTS) { await visitor.waitForTimeout(1200); await shot(visitor, `start-phone-${n + 1}`) }
  }
  await visitor.evaluate(() => scrollTo({ top: 0, behavior: "instant" }))
  await visitor.getByRole("button", { name: "Change this axolotl" }).first().click()
  await visitor.waitForURL("**/m/**")
  await until("the axolotl opens", async () => (await visitor.locator("#title").inputValue()) === "Axolotl")
  await visitor.close()
  step("the start page shows how a mini is made, and starts one")

  const home = await open(), start = async () => { await home.goto(URL_); await home.getByRole("button", { name: "Start with an empty canvas" }).click() }
  for (let i = 0; i < 30; i++) await fetch(URL_ + "/api/minis", { method: "POST" })
  await start()
  await told(home, /Too many new minis from your address/)
  await shot(home, "home-rate-limit")
  await home.route("**/api/minis", (r) => r.fulfill({ status: 502, contentType: "text/html", body: "<h1>Bad gateway</h1>" }))
  await start()
  await told(home, /The server has a problem/)
  await shot(home, "home-server-problem")
  await home.unroute("**/api/minis")
  await home.route("**/api/minis", (r) => r.abort())
  await start()
  await told(home, /Check your connection/)
  await shot(home, "home-no-connection")
  await home.unroute("**/api/minis")
  server.kill("SIGTERM")
  await new Promise((r) => server.once("exit", r))
  // Drawn while offline, and then there is no place on the server
  await anna.locator(".board").press(" ")
  server = await serve({ MAX_CONNECTIONS: "1" })
  const only = new WebSocket(`ws://localhost:${PORT}/live/${mini}`)
  await told(anna, /The server is full.*Your latest changes are only in this page/)
  await anna.setViewportSize({ width: 320, height: 640 })
  const fits = () => anna.evaluate(() => { const f = document.querySelector(".foot")!.getBoundingClientRect(), t = document.querySelector(".offline")!.getBoundingClientRect(); return t.top >= f.top && t.bottom <= f.bottom })
  assert.ok(await fits(), "the message is not cut off")
  await shot(anna, "full-with-unsent-changes")
  await anna.setViewportSize({ width: 1440, height: 900 })
  only.close()
  server.kill("SIGTERM")
  await new Promise((r) => server.once("exit", r))
  server = await serve({ MAX_STORAGE_MB: "0.001" })
  await start()
  await told(home, /no space for new minis/)
  await shot(home, "home-storage-full")
  await until("everyone is back", async () => (await anna.locator(".offline").textContent()) === "")
  assert.equal((await call("get_mini")).name, "Ghost")
  step("the start page gives the real reason when a mini cannot be created")

  await assert.rejects(call("get_mini", { mini: "nope" }), /No mini found/)
  await assert.rejects(call("draw_rows", { rows: ["x".repeat(65)] }), /at most 64/)
  const phone = await open({ width: 390, height: 844 })
  await phone.goto(link)
  await phone.locator(".board").waitFor()
  await phone.waitForTimeout(500)
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scrolling")
  assert.ok(await phone.evaluate(() => [...document.querySelectorAll(".pot")].slice(0, 6).every((e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight })), "the colours are beside the drawing")
  await shot(phone, "phone")
  // One view at a time, each filling the screen
  const visible = () => phone.evaluate(() => [".mat", ".view", ".colours", ".ways", ".settings"].filter((s) => (document.querySelector(s) as HTMLElement).checkVisibility()))
  const tab = (name: string) => phone.getByRole("group", { name: "View", exact: true }).getByRole("button", { name })
  assert.deepEqual(await visible(), [".mat"])
  await tab("Colours").click()
  assert.deepEqual(await visible(), [".view", ".colours"])
  await tab("Print").click()
  assert.deepEqual(await visible(), [".view", ".ways"])
  assert.ok(await phone.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth), "the page itself never scrolls")
  await tab("Draw").click()
  await phone.getByRole("radio", { name: "Yellow", exact: true }).click()
  const paper = (await phone.locator(".board").boundingBox())!
  const back = phone.getByRole("button", { name: "Undo my last change" }), usable = async (what: typeof back) => (await what.getAttribute("aria-disabled")) !== "true"
  await phone.mouse.click(paper.x + paper.width / 2, paper.y + paper.height / 2)
  await until("a pixel from the phone", () => usable(back))
  await back.click()
  await until("undone on the phone", () => usable(phone.getByRole("button", { name: "Redo", exact: true })))
  // Turned to a wide screen, undo is back beside the tools
  await phone.setViewportSize({ width: 1200, height: 800 })
  await phone.locator(".tools .steps").waitFor({ state: "attached" })
  assert.deepEqual(await visible(), [".mat", ".view", ".colours", ".ways"])
  await phone.setViewportSize({ width: 390, height: 844 })
  step("a phone shows one view at a time, with undo below the drawing")

  // Two links, and what each is for
  const share = anna.getByRole("dialog", { name: "Share this mini" })
  await anna.getByRole("button", { name: "Share" }).click()
  assert.deepEqual(await share.locator("h3").allTextContents(), ["Can only look", "Can draw", "Bring an agent"])
  await share.getByText("For public posts. After entering a name, people see the drawing live and can download the file, but cannot change it.").waitFor()
  await share.getByText("Only for people you trust. Anyone with this link can change everything.").waitFor()
  assert.equal(await share.locator("#share").inputValue(), link)
  assert.equal(await share.getByText(/your name/i).count(), 0, "the author is not asked for a name")
  const view = await share.locator("#share-view").inputValue()
  assert.match(view, /\/v\/view-[a-z]+-[a-z2-9]{16}$/)
  assert.equal(await share.getByRole("button", { name: /^Replace/ }).count(), 0, "nobody owns this one")
  await anna.context().grantPermissions(["clipboard-read", "clipboard-write"])
  for (const [button, words, text] of [["Copy the view-only link", "Copied the view-only link.", view], ["Copy the edit link", "Copied the edit link.", link]] as const) {
    await share.getByRole("button", { name: button, exact: true }).click()
    await until(words, async () => (await share.locator(".said").textContent()) === words)
    assert.equal(await anna.evaluate(() => navigator.clipboard.readText()), text)
  }
  await shot(anna, "share")
  await anna.keyboard.press("Escape")
  await phone.getByRole("button", { name: "Share" }).click(); await phone.waitForTimeout(300)
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open], dialog[open] *")].every((e) => e.getBoundingClientRect().right <= innerWidth)), "the dialog fits")
  await shot(phone, "share-phone"); await phone.keyboard.press("Escape")
  step("sharing tells the two links apart, and each button copies its own")

  // The page behind the view-only link
  const cleo = await open(undefined, ""), small = await open({ width: 390, height: 844 }, "")
  for (const [p, name] of [[cleo, "Cleo"], [small, "Sam"]] as const) { await p.goto(view); await enter(p, name, p === small ? "name-view-phone" : "name-view"); await p.waitForTimeout(500) }
  assert.equal(await cleo.locator("h1").textContent(), "Ghost"); await cleo.getByText("View only", { exact: true }).waitFor()
  assert.equal(await cleo.locator(".tools, .history, .log, .people, #my-name, .title:is(input), input[type=range], input[type=color], input[type=radio], :disabled, [aria-disabled=true], [inert]").count(), 0)
  assert.ok(await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scrolling")
  assert.deepEqual((await cleo.evaluate(async () => (await (document as any).modelContext.getTools()).map((t: any) => t.name))).sort(), ["export_3mf", "get_mini", "wait_for_changes"])
  const looked = await webmcp(cleo, "get_mini")
  assert.equal(looked.view_link, view); assert.ok(!JSON.stringify(looked).includes(mini)); assert.ok(!(await cleo.content()).includes(mini))
  const steady = (await call("get_mini")).rev, bc = await board(cleo)
  await cleo.mouse.move(bc.x + bc.width / 2, bc.y + bc.height / 2); await cleo.mouse.down(); await cleo.mouse.move(bc.x + bc.width / 2 + 60, bc.y + bc.height / 2, { steps: 4 }); await cleo.mouse.up()
  await cleo.locator(".board").focus()
  for (const key of ["ArrowUp", "Space", "Enter", "g", "Space", "Delete", "Control+z", "Control+Shift+z"]) await cleo.keyboard.press(key)
  await until("the arrow keys read the drawing", async () => /^Column \d+, row \d+: /.test((await cleo.locator("#where").textContent())!))
  await cleo.waitForTimeout(300)
  assert.equal((await call("get_mini")).rev, steady, "nothing was drawn")
  await until("the numbers", async () => /\d drawing, 2 looking/.test((await cleo.locator(".counts").textContent())!))
  await until("those who draw see how many look", async () => (await anna.locator(".watching").textContent())!.startsWith("2"))
  // Only the author sees who they are
  await anna.locator(".here").click(); const list = anna.locator("#people-here")
  await until("the names", async () => /Cleo.*Sam/.test((await list.textContent())!)); assert.match((await list.textContent())!, /You are here as Author/)
  await anna.waitForTimeout(200); await shot(anna, "people-author"); await anna.keyboard.press("Escape")
  for (const [p, name] of [[ben, "people-editor"], [phone, "people-editor-phone"]] as const) {
    await p.locator(".here").click(); await p.locator("#people-here").getByText(/^2 people\. Only the author of this mini sees their names\.$/).waitFor()
    assert.doesNotMatch(await p.content(), /Cleo|\bSam\b/); await p.waitForTimeout(200); await shot(p, name); await p.keyboard.press("Escape")
  }
  await anna.setViewportSize({ width: 390, height: 844 }); await anna.locator(".here").click(); await anna.waitForTimeout(300); await shot(anna, "people-author-phone")
  assert.ok(await anna.evaluate(() => { const b = document.querySelector("#people-here")!.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth }), "the list fits")
  await anna.keyboard.press("Escape"); await anna.setViewportSize({ width: 1440, height: 900 })
  // A name can be changed on both pages
  await cleo.getByRole("button", { name: "Change name" }).click(); await cleo.waitForTimeout(200); await shot(cleo, "name-change"); await cleo.locator("#my-name").fill("Cleopatra"); await cleo.keyboard.press("Enter")
  await until("the new name", async () => /Cleopatra/.test((await list.textContent())!)); assert.equal(await cleo.locator(".my-name strong").textContent(), "Cleopatra")
  await ben.locator(".here").click(); await ben.getByRole("button", { name: "Change name" }).click(); await ben.locator("#my-name").fill("Benno"); await ben.keyboard.press("Enter")
  await until("everybody sees it", async () => /Benno/.test((await list.textContent())!)); await until("also Ben", async () => (await ben.locator(".my-name strong").textContent()) === "Benno")
  assert.equal(await ben.evaluate(() => document.activeElement?.className), "here", "the keyboard goes on where it was")
  await call("set_mini", { name: "Ghost again" })
  await until("live", async () => (await cleo.locator("h1").textContent()) === "Ghost again")
  await call("set_mini", { name: "Ghost" })
  await cleo.getByRole("button", { name: "Download 3MF" }).click()
  const [same] = await Promise.all([cleo.waitForEvent("download"), cleo.getByRole("button", { name: /^Bambu Studio and others/ }).click()])
  assert.ok(unzipSync(await readFile(await same.path()))["3D/3dmodel.model"])
  const visiting = await computer("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", cleo.url())
  await openMenu(visiting.p)
  assert.deepEqual(await visiting.p.getByRole("group", { name: "Open in", exact: true }).getByRole("button").allTextContents(), names.map((n) => `Open in ${n}`))
  await visiting.p.getByRole("button", { name: "Open in Cura" }).click()
  await until("a slicer opens it too", async () => visiting.asked.length === 1)
  assert.ok(!visiting.asked[0]!.includes(mini) && !visiting.asked[0]!.includes(cleo.url().split("/").at(-1)!), "without a link of the mini")
  assert.ok((await unpacked(visiting.asked[0]!))["3D/3dmodel.model"])
  await visiting.p.context().close()
  await cleo.waitForTimeout(5000); await shot(cleo, "view"); await shot(small, "view-phone")
  await small.evaluate(() => scrollTo(0, 700)); await small.waitForTimeout(200); await shot(small, "view-phone-below")
  await cleo.getByRole("button", { name: "Enlarge the 3D preview" }).click(); await cleo.waitForTimeout(300); await shot(cleo, "view-enlarged")
  assert.ok((await cleo.locator(".scene canvas").boundingBox())!.width > 1300); await cleo.keyboard.press("Escape")
  await until("the preview is back", async () => (await cleo.locator(".view .scene").count()) === 1)
  await cleo.getByRole("button", { name: "Share" }).click()
  assert.equal(await cleo.locator("dialog[open] input").count(), 1); assert.equal(await cleo.locator("dialog[open] input").inputValue(), view)
  await shot(cleo, "view-share"); await cleo.keyboard.press("Escape")
  await cleo.goto(URL_); await cleo.locator(".past .badge").waitFor(); assert.match((await cleo.locator(".past").textContent())!, /Ghost.*View only/)
  await shot(cleo, "view-recent"); await cleo.locator(".past a").first().click(); await cleo.waitForURL(view)
  step("the view-only page shows everything live and lets nobody draw")

  // Earlier versions
  await call("draw_rows", { clear_first: true, rows: ["k"] })
  await until("wiped", async () => (await call("get_mini")).rows.join("").replace(/\./g, "") === "k")
  for (const p of [anna, phone]) {
    await p.locator(".log").click(); await p.getByRole("button", { name: "Earlier versions" }).click()
    await p.locator(".shots .small:not(:empty)").first().waitFor()
  }
  const rev = (await call("get_mini")).rev, count = await anna.locator(".shots button").count()
  await anna.locator(".shots button").first().click(); await anna.locator(".chosen .frame:not(:empty)").waitFor(); await phone.locator(".shots button").first().click(); await phone.locator(".chosen .frame:not(:empty)").waitFor()
  await shot(anna, "versions"); await shot(phone, "versions-phone")
  assert.ok(await phone.evaluate(() => [...document.querySelectorAll("dialog[open], dialog[open] *")].every((e) => e.getBoundingClientRect().right <= innerWidth)), "the versions fit")
  await phone.keyboard.press("Escape")
  assert.equal((await call("get_mini")).rev, rev, "looking changes nothing")
  // The connection drops before the pictures are there: they come once it is back.
  const cut = await open()
  let lost = true
  await cut.routeWebSocket(/\/live\//, (ws) => { const server = ws.connectToServer(); ws.onMessage((m) => { if (!lost || !String(m).includes('"t":"version"')) server.send(m) }) })
  await cut.goto(link); await cut.locator(".log").click(); await cut.getByRole("button", { name: "Earlier versions" }).click()
  await cut.locator(".shots button").first().click(); await cut.waitForTimeout(300)
  await cut.context().setOffline(true); await cut.getByText(/You are offline\. Missing pictures appear/).waitFor()
  assert.equal(await cut.locator(".shots .small:not(:empty)").count(), 0)
  lost = false; await cut.context().setOffline(false)
  await cut.locator(".shots .small:not(:empty)").first().waitFor(); await cut.locator(".chosen .frame:not(:empty)").waitFor(); assert.ok(await cut.getByRole("button", { name: "Restore this version" }).isEnabled())
  await cut.context().close()
  const chosen = await anna.locator('.shots [aria-pressed="true"]').getAttribute("data-id"), { doc } = shown.map((f) => JSON.parse(f)).find((m) => m.t === "version" && String(m.id) === chosen)
  const picked = Array.from({ length: doc.h }, (_, y) => doc.cells.slice(y * doc.w, (y + 1) * doc.w)); assert.notDeepEqual(picked, (await call("get_mini")).rows)
  await anna.getByRole("button", { name: "Restore this version" }).click()
  await anna.getByRole("dialog", { name: "Restore this version?" }).getByRole("button", { name: "Restore this version" }).click()
  await until("a new line in the history", async () => /restored the version from today at/.test((await ben.locator(".log").textContent())!))
  assert.deepEqual((await call("get_mini")).rows, picked, "exactly the version that was chosen")
  await anna.getByText("Restored. You can undo it under “Changes”.").waitFor()
  // Ben takes it back, and everyone sees that it was Ben
  await ben.locator(".log").click(); await ben.locator(".history li").first().getByRole("button", { name: "Undo" }).click()
  await until("undone", async () => (await call("get_mini")).rows.join("").replace(/\./g, "") === "k")
  await anna.locator(".log").click(); await until("who undid it", async () => /Undone by Benno/.test((await anna.locator(".history li").first().textContent())!))
  await shot(anna, "history-undone"); await anna.keyboard.press("Escape")
  assert.ok(count >= 1)
  step("an earlier version can be looked at, restored and taken back")
  const secret: string = JSON.parse((await anna.evaluate(() => localStorage.getItem("gridlings.secret")))!), hellos = sent.filter((f) => f.includes('"t":"hello"'))
  assert.ok(secret.length >= 22 && !secret.includes("0123456789abcdef")); assert.ok(hellos.length && hellos.every((f) => f.includes(secret)))
  assert.ok(sent.some((f) => f.includes('"stroke"')) && got.some((f) => f.includes('"stroke"')))
  for (const f of [...sent.filter((f) => !hellos.includes(f)), ...got]) assert.ok(!f.includes(secret) && !f.includes("0123456789abcdef"))
  step("the page tells its secret to the server only, and only when it says hello")

  // Fingers draw and press, they do not zoom or select
  const finger = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: "Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 Mobile" })).newPage()
  finger.on("pageerror", (e) => errors.push(e.message))
  await finger.addInitScript(() => localStorage.setItem("gridlings.name", '"Finn"'))
  await finger.goto(link)
  await finger.locator(".board").waitFor()
  const touch = await finger.evaluate(() => {
    const style = (q: string) => getComputedStyle(document.querySelector(q)!), facts = document.querySelector(".stats")!
    const taken = (e: Event) => { facts.dispatchEvent(e); return e.defaultPrevented }, how = { bubbles: true, cancelable: true }
    return {
      selectable: [".board", ".tools", ".tools button", ".view canvas", ".foot", ".colours", ".height input"].filter((q) => style(q).userSelect !== "none"),
      typing: ["#title", ".name"].map((q) => style(q).userSelect),
      small: [...document.querySelectorAll("input, select")].filter((i) => parseFloat(getComputedStyle(i).fontSize) < 16).map((i) => i.id),
      touchAction: style("html").touchAction,
      zoom: [new MouseEvent("dblclick", how), new Event("gesturestart", how), new WheelEvent("wheel", { ...how, ctrlKey: true })].map(taken),
      scroll: taken(new WheelEvent("wheel", how)),
    }
  })
  assert.deepEqual(touch, { selectable: [], typing: ["text", "text"], small: [], touchAction: "pan-x pan-y", zoom: [true, true, true], scroll: false })
  const drawing = async () => (await call("get_mini")).rows.join("\n"), untouched = await drawing()
  await finger.locator("#title").tap()
  await finger.locator(".board").tap()
  await until("a tap draws", async () => (await drawing()) !== untouched)
  assert.ok(await finger.evaluate(() => !document.activeElement!.matches("#title")), "a tap on the board leaves the text field")
  await finger.locator("#download").tap()
  assert.ok(await finger.getByRole("button", { name: "Save as file" }).isVisible())
  assert.equal(await finger.getByRole("button", { name: /^Open in/ }).count(), 0, "slicers are programs for computers")
  await finger.keyboard.press("Escape")
  step("touch draws without zooming in or selecting anything")

  // Two fingers zoom and move the drawing, and never draw
  const cdp = await finger.context().newCDPSession(finger), fb = await board(finger), cx = fb.x + fb.width / 2, cy = fb.y + fb.height / 2
  const touches = (type: "touchStart" | "touchMove" | "touchEnd", ...at: [number, number][]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) })
  const pinch = async (from: number, to: number, dx = 0) => {
    await touches("touchStart", [cx - from, cy]) // fingers never land at the same moment
    await touches("touchStart", [cx - from, cy], [cx + from, cy])
    for (let i = 1; i <= 8; i++) { const r = from + ((to - from) * i) / 8, x = cx + (dx * i) / 8; await touches("touchMove", [x - r, cy], [x + r, cy]) }
    await touches("touchEnd", [cx + dx - to, cy]) // one stays a moment longer, and slides
    await touches("touchMove", [cx + dx - to + 30, cy + 30])
    await touches("touchEnd")
  }
  const stroke = async (length: number, pause = 0) => {
    await touches("touchStart", [cx, cy])
    if (pause) await finger.waitForTimeout(pause)
    for (let i = 1; i <= 8; i++) await touches("touchMove", [cx + (length * i) / 8, cy])
    await touches("touchEnd")
  }
  const settled = async () => { await finger.waitForTimeout(400); return drawing() }
  const changed = (a: string, b: string) => [...a].filter((c, i) => c !== b[i]).length
  const showAll = finger.getByRole("button", { name: "Show all" })
  const wipe = async () => { await call("draw_rows", { clear_first: true, rows: Array(32).fill(".".repeat(32)) }); return settled() }
  const blank = await wipe()
  assert.ok(await showAll.isHidden())
  await pinch(30, 120)
  assert.equal(await settled(), blank, "a pinch leaves no mark")
  assert.ok(await showAll.isVisible())
  await shot(finger, "zoomed")
  await stroke(100, 200)
  const near = changed(blank, await settled())
  await showAll.tap()
  assert.ok(await showAll.isHidden())
  const empty = await wipe()
  await stroke(100)
  const far = changed(empty, await settled())
  assert.ok(near > 1 && far > near * 2, `the same stroke covers fewer pixels when zoomed in: ${near} and ${far}`)
  // The point between the fingers stays there: a tap hits the same pixel before and after
  await wipe()
  await finger.touchscreen.tap(cx, cy)
  const dot = await settled()
  await pinch(30, 90)
  await finger.touchscreen.tap(cx, cy)
  assert.equal(await settled(), dot, "zooming is around the fingers")
  await pinch(60, 60, 70)
  assert.equal(await settled(), dot, "moving leaves no mark")
  await finger.touchscreen.tap(cx, cy)
  assert.equal(changed(dot, await settled()), 1, "two fingers move the drawing")
  await pinch(120, 20)
  assert.ok(await showAll.isHidden(), "pinching together shows everything again")
  // A second finger during a stroke does not break it off, and filling waits for the finger to lift
  const plain = await wipe()
  await touches("touchStart", [cx - 40, cy])
  await finger.waitForTimeout(200)
  await touches("touchMove", [cx, cy])
  await touches("touchStart", [cx, cy], [cx + 60, cy + 80])
  await touches("touchMove", [cx + 40, cy], [cx + 90, cy + 120])
  await touches("touchEnd")
  assert.ok(changed(plain, await settled()) > 5, "the stroke goes on")
  assert.ok(await showAll.isHidden())
  await finger.getByRole("button", { name: "Fill", exact: true }).tap()
  const lined = await drawing()
  await pinch(30, 120)
  assert.equal(await settled(), lined, "a pinch does not fill")
  await finger.touchscreen.tap(cx, cy + 40)
  assert.ok(changed(lined, await settled()) > 50, "a tap fills")
  // Trackpad on a computer
  const still = await drawing(), ab = await board(anna)
  await anna.mouse.move(ab.x + ab.width / 2, ab.y + ab.height / 2)
  await anna.keyboard.down("Control")
  for (let i = 0; i < 6; i++) await anna.mouse.wheel(0, -20)
  await anna.keyboard.up("Control")
  const all = anna.getByRole("button", { name: "Show all" })
  await all.waitFor()
  await anna.mouse.wheel(40, 40)
  await shot(anna, "zoomed-desktop")
  assert.equal(await drawing(), still)
  await all.click()
  await all.waitFor({ state: "hidden" })
  step("two fingers zoom and move the drawing, on glass and on a trackpad")
  // Behind the view-only link the same gestures work, one finger scrolls the page, and nothing is drawn
  const calm = await settled(), looks = finger.locator(".board")
  await finger.goto(view); await looks.waitFor(); await finger.waitForTimeout(500)
  const vb = (await looks.boundingBox())!, vx = vb.x + vb.width / 2, vy = vb.y + vb.height / 2
  await touches("touchStart", [vx - 30, vy]); await touches("touchStart", [vx - 30, vy], [vx + 30, vy])
  for (let i = 1; i <= 8; i++) await touches("touchMove", [vx - 30 - i * 10, vy], [vx + 30 + i * 10, vy])
  await touches("touchEnd")
  await showAll.waitFor(); await shot(finger, "view-zoomed")
  assert.equal(await finger.evaluate(() => visualViewport!.scale), 1, "the page itself does not zoom")
  await showAll.tap(); await showAll.waitFor({ state: "hidden" })
  assert.equal(await finger.evaluate(() => scrollY), 0)
  await touches("touchStart", [vx, vy])
  for (let i = 1; i <= 10; i++) { await touches("touchMove", [vx, vy - i * 15]); await finger.waitForTimeout(16) }
  await touches("touchEnd")
  await until("one finger scrolls the page", async () => (await finger.evaluate(() => scrollY)) > 50)
  await cleo.locator(".board").waitFor()
  // Two tabs that both ask: one answer is enough. Taken away in another tab, a name stays where it is needed.
  const one = await open(undefined, ""), two = await one.context().newPage()
  for (const p of [one, two]) { await p.goto(view); await p.getByRole("heading", { name: "What is your name?" }).waitFor() }
  await one.locator("#my-name").fill("Dora"); await one.keyboard.press("Enter")
  for (const p of [one, two]) await until("Dora is in", async () => (await p.locator(".my-name strong").count()) === 1 && (await p.locator(".my-name strong").textContent()) === "Dora")
  await one.evaluate(() => localStorage.setItem("gridlings.name", '""')); await two.waitForTimeout(300)
  assert.equal(await two.locator(".my-name strong").textContent(), "Dora"); await two.getByRole("button", { name: "Change name" }).click()
  await two.getByText("The person who made this mini can see who is looking at it.").waitFor(); await one.context().close()
  const own = await anna.context().newPage(); await own.goto(view); await own.locator(".board").waitFor(); await own.getByText("You are here as Author").waitFor()
  await own.getByRole("button", { name: "Change name" }).click(); await own.getByText("Only you see who is looking at your mini. Without a name you are shown as “Author”.").waitFor(); await own.close()
  step("a name given in one tab counts in all of them")
  const cb = await board(cleo)
  await cleo.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2); await cleo.keyboard.down("Control")
  for (let i = 0; i < 6; i++) await cleo.mouse.wheel(0, -20)
  await cleo.keyboard.up("Control")
  const whole = cleo.getByRole("button", { name: "Show all" })
  await whole.waitFor(); await shot(cleo, "view-zoomed-desktop"); await whole.click(); await whole.waitFor({ state: "hidden" })
  assert.equal(await settled(), calm, "looking closer draws nothing")
  step("the view-only page zooms the same way, scrolls with one finger, and draws nothing")

  await anna.getByText("Size and print settings").click()
  await anna.getByRole("button", { name: "Print bed" }).click()
  await anna.locator(".log").click()
  await anna.waitForTimeout(400)
  await shot(anna, "history")
  assert.deepEqual(errors, [])
  step("no errors in any browser")
} finally {
  await browser.close()
  server.kill()
  await new Promise((r) => (server.exitCode ?? server.signalCode) === null ? server.once("exit", r) : r(0))
  await rm(data, { recursive: true, force: true })
}
process.exit(0)
