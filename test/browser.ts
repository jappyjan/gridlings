// End to end: two people, an agent inside the page (WebMCP) and an agent over HTTP (MCP)
// in one drawing. Run `pnpm build` first. SHOTS=<folder> also saves screenshots.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtemp, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { unzipSync } from "fflate"
import { chromium, type Page } from "playwright"

const PORT = 4799, URL_ = `http://localhost:${PORT}`, data = await mkdtemp(join(tmpdir(), "gridlings-"))
const serve = async () => {
  const p = spawn(process.execPath, ["server/main.ts"], { env: { ...process.env, PORT: String(PORT), DATA_DIR: data }, stdio: ["ignore", "pipe", "inherit"] })
  await new Promise((ok) => p.stdout.once("data", ok))
  return p
}
let server = await serve()
const browser = await chromium.launch({ args: ["--enable-features=WebMCP,WebMCPTesting", "--enable-experimental-web-platform-features", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] })
const step = (s: string) => console.log("✔", s)
const shot = async (p: Page, name: string) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, name + ".png") }) }
try {
  const errors: string[] = []
  const open = async (size = { width: 1440, height: 900 }) => {
    const p = await (await browser.newContext({ viewport: size, acceptDownloads: true })).newPage()
    p.on("pageerror", (e) => errors.push(e.message))
    p.on("console", (m) => { if (m.type() === "error" && !/WebSocket|ERR_CONNECTION/.test(m.text())) errors.push(m.text()) })
    return p
  }
  const anna = await open(), ben = await open()
  await anna.goto(URL_)
  await anna.getByRole("button", { name: "Start with an empty canvas" }).click()
  await anna.waitForURL("**/m/**")
  const link = anna.url(), mini = link.split("/").at(-1)!
  await ben.goto(link)
  await ben.locator(".board").waitFor()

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

  // Connection loss: nothing drawn meanwhile is lost
  server.kill("SIGTERM")
  await new Promise((r) => server.once("exit", r))
  await anna.locator(".offline:not(:empty)").waitFor()
  await anna.getByRole("button", { name: "Add a colour" }).click()
  server = await serve()
  await until("offline change arrives", async () => { try { return (await call("get_mini")).colors.length === 7 } catch { return false } })
  assert.equal((await call("get_mini")).name, "Ghost")
  step("a server restart keeps the drawing, and offline edits arrive afterwards")

  // File
  await anna.getByRole("button", { name: "Download 3MF" }).click()
  const [file] = await Promise.all([anna.waitForEvent("download"), anna.getByRole("button", { name: /Bambu Studio/ }).click()])
  assert.equal(file.suggestedFilename(), "ghost.3mf")
  assert.ok(unzipSync(await readFile(await file.path()))["3D/3dmodel.model"])
  const made = await call("export_3mf")
  assert.equal((await fetch(made.file)).headers.get("content-type"), "model/3mf")
  assert.equal((await call("see_picture")).mimeType, "image/png")
  step("the 3MF downloads for people and agents")

  await assert.rejects(call("get_mini", { mini: "nope" }), /No mini found/)
  await assert.rejects(call("draw_rows", { rows: ["x".repeat(65)] }), /at most 64/)
  const phone = await open({ width: 390, height: 844 })
  await phone.goto(link)
  await phone.locator(".board").waitFor()
  await phone.waitForTimeout(500)
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scrolling")
  await shot(phone, "phone")
  await anna.getByRole("button", { name: "Invite" }).click()
  await shot(anna, "invite")
  await anna.keyboard.press("Escape")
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
}
process.exit(0)
