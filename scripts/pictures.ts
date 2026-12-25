// Makes all pictures of the public pages and the icons of the app, with the real app in a real browser. Run it after
// changing a starter or the look of the drawing page, and commit what it makes: `pnpm pictures`
// The build itself only copies them, because it has no browser.
import { spawn } from "node:child_process"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { chromium, type Page } from "playwright"
import { build } from "vite"
import type { Doc } from "../shared/doc.ts"
import { LANGS } from "../shared/say.ts"
import { STARTERS } from "../shared/starters.ts"
import { hashOf, looksLike, menuSays, PICTURES, type Stamp } from "./stamp.ts"

const ROOT = join(import.meta.dirname, ".."), PORT = 4797, SITE = `http://localhost:${PORT}`
const stamp: Stamp = { pictures: {}, drawings: Object.fromEntries(Object.entries(STARTERS).filter(([k]) => k !== "empty").map(([k, d]) => [k, looksLike(d)])), menus: Object.fromEntries(LANGS.map((l) => [l, menuSays(l)])) }
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] })
const data = await mkdtemp(join(tmpdir(), "gridlings-pictures-"))

async function save(name: string, bytes: Buffer, w: number, h: number) {
  await mkdir(dirname(PICTURES + name), { recursive: true })
  await writeFile(PICTURES + name, bytes)
  stamp.pictures[name] = { w, h, hash: hashOf(bytes) }
  console.log(name, `${Math.round(bytes.length / 1024)} KB`)
}
const bytesOf = (url: string) => Buffer.from(url.slice(url.indexOf(",") + 1), "base64")
const lab = await browser.newPage()
/** Only a browser can write WebP here. */
async function webp(name: string, png: string, w: number, h: number, quality = 0.86) {
  await save(name, bytesOf(await lab.evaluate(async ([src, w, h, q]) => {
    const img = new Image(), c = document.createElement("canvas")
    img.src = src
    await img.decode()
    c.width = w; c.height = h
    c.getContext("2d")!.drawImage(img, 0, 0, w, h)
    return c.toDataURL("image/webp", q)
  }, [png, w, h, quality] as const)), w, h)
}
const font = async (path: string) => `url(data:font/woff2;base64,${(await readFile(join(ROOT, path))).toString("base64")})`

try {
  // ---- the figures, made by the 3D code of the app ----
  const [made] = [await build({ configFile: false, root: ROOT, logLevel: "error", build: { write: false, minify: false, lib: { entry: "web/preview.ts", formats: ["es"], fileName: "preview" } } })].flat()
  const code = (made as { output: { code: string }[] }).output[0]!.code
  await lab.setContent("<!doctype html>")
  await lab.addScriptTag({ type: "module", content: `${code}\nwindow.portraits = portraits` })
  await lab.waitForFunction(() => "portraits" in window)
  const shoot = (docs: Doc[], w: number, h: number, how?: string) => lab.evaluate(([d, w, h, how]) => (window as any).portraits(d, w, h, how) as string[], [docs, w, h, how] as const)
  const keys = Object.keys(stamp.drawings), figures = await shoot(keys.map((k) => STARTERS[k]!), 880, 880), of = (k: string) => figures[keys.indexOf(k)]!
  for (const [i, k] of keys.entries()) await webp(`starters/${k}.webp`, figures[i]!, 440, 440)
  const [apart] = await shoot([STARTERS.knight!], 1600, 1000, "apart"), [plate] = await shoot([STARTERS.knight!], 1500, 1000, "plate")
  await webp("guides/parts.webp", apart!, 1200, 750)

  // ---- previews for other sites, with no words in them that would need a translation ----
  const flat = (d: Doc, cell: number, share = 1) => `<svg width="${d.w * cell}" height="${d.h * cell}" shape-rendering="crispEdges">${[...d.cells].map((c, i) => {
    const s = d.palette.find((p) => p.key === c), x = i % d.w, y = Math.floor(i / d.w)
    return s && y < d.h * share ? `<rect x="${x * cell}" y="${y * cell}" width="${cell}" height="${cell}" fill="${s.hex}"/>` : ""
  }).join("")}</svg>`
  const hand = (x: number, y: number, name: string, colour: string, r: number) => `<div style="position:absolute;left:${x}px;top:${y}px"><svg width="44" height="56" style="display:block"><path d="M2 2l11 38 9-15 17-5z" fill="${colour}" stroke="#fff" stroke-width="4"/></svg><b style="position:absolute;left:28px;top:36px;padding:5px 18px;background:${colour};color:#fff;font:650 28px Archivo;border-radius:${r}px">${name}</b></div>`
  const css = `@font-face{font-family:Pixelify;src:${await font("node_modules/@fontsource/pixelify-sans/files/pixelify-sans-latin-600-normal.woff2")}}@font-face{font-family:Archivo;font-weight:100 900;src:${await font("node_modules/@fontsource-variable/archivo/files/archivo-latin-wght-normal.woff2")}}
    body{margin:0;width:1200px;height:630px;overflow:hidden;position:relative;background:#f7b718;color:#17130a}h1{position:absolute;margin:0;left:56px;top:36px;font:600 84px/1 Pixelify}h1.small{font-size:52px}img,svg{display:block}.grid{background:linear-gradient(rgb(22 32 28/.12) 2px,transparent 2px) 0 0/22px 22px,linear-gradient(90deg,rgb(22 32 28/.12) 2px,transparent 2px) 0 0/22px 22px,#f8f9f4}`
  const card = async (name: string, body: string) => {
    const p = await browser.newPage({ viewport: { width: 1200, height: 630 } })
    await p.setContent(`<style>${css}</style>${body}`)
    await p.evaluate(() => document.fonts.ready)
    await save(`og/${name}.jpg`, await p.screenshot({ type: "jpeg", quality: 86 }), 1200, 630)
    await p.close()
  }
  const axolotl = STARTERS.axolotl!, goblin = STARTERS.goblin!, arrow = `<svg width="110" height="66" shape-rendering="crispEdges" style="flex:none"><path d="M0 22h66V0h11v11h11v11h11v22H88v11H77v11H66V44H0z" fill="#17130a"/></svg>`
  await card("start", `<h1>Gridlings</h1>${["knight", "axolotl", "goblin", "mushroom"].map((k, i) => `<img src="${of(k)}" style="position:absolute;width:430px;top:180px;left:${-55 + i * 292}px">`).join("")}`)
  await card("pixel-art-to-3d-print", `<h1 class="small">Gridlings</h1><div style="position:absolute;inset:80px 40px 0 90px;display:flex;align-items:center;justify-content:space-between"><div class="grid" style="padding:22px">${flat(axolotl, 17)}</div>${arrow}<img src="${of("axolotl")}" style="width:540px"></div>`)
  await card("multicolour-3mf-bambu-studio-orcaslicer", `<h1 class="small">Gridlings</h1><img src="${plate}" style="position:absolute;width:1900px;left:-350px;top:-320px">`)
  await card("draw-with-ai-agents", `<h1 class="small">Gridlings</h1><div class="grid" style="position:absolute;left:330px;top:44px;width:550px;height:550px;display:grid;place-items:center">${flat(goblin, 22, 0.8)}</div>${hand(610, 420, "Claude", "#16201c", 6)}${hand(470, 210, "Mia", "#b3327f", 24)}`)

  // ---- the app itself, once per language ----
  const server = spawn(process.execPath, ["server/main.ts"], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", DATA_DIR: data, PUBLIC_URL: "" }, stdio: ["ignore", "pipe", "inherit"] })
  try {
    await new Promise((ok) => server.stdout.once("data", ok))
    for (const lang of LANGS) await tour(lang)
  } finally { server.kill() }

  // ---- icons: the motif of icon.svg, in the middle of the background for the round ones that phones cut out ----
  const icon = await readFile(join(ROOT, "web/public/icon.svg"), "utf8"), p = await browser.newPage()
  const draw = async (name: string, size: number, inner = 1, background = "") => {
    await p.setViewportSize({ width: size, height: size })
    await p.setContent(`<style>body{margin:0;height:100vh;display:grid;place-items:center;background:${background || "transparent"}}svg{width:${inner * 100}%;height:auto;display:block}</style>${icon}`)
    await writeFile(join(ROOT, "web/public", name), await p.screenshot({ omitBackground: !background }))
  }
  await draw("icon-192.png", 192)
  await draw("icon-512.png", 512)
  await draw("icon-maskable-512.png", 512, 0.75, "#184a3e")
  await draw("apple-touch-icon.png", 180, 160 / 180, "#184a3e")
  await writeFile(PICTURES + "pictures.json", JSON.stringify(stamp, null, 1) + "\n")
} finally {
  await browser.close()
  await rm(data, { recursive: true, force: true })
}

async function tour(lang: string) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: lang, serviceWorkers: "block" })
  await context.addInitScript((l) => { localStorage.setItem("gridlings.lang", JSON.stringify(l)); localStorage.setItem("gridlings.name", '"Mia"') }, lang)
  const p = await context.newPage(), png = async (page: Page, clip?: { x: number; y: number; width: number; height: number }) => `data:image/png;base64,${(await page.screenshot({ ...(clip && { clip }) })).toString("base64")}`
  const start = async (key: string) => {
    const { id } = await (await fetch(`${SITE}/api/minis`, { method: "POST", body: JSON.stringify({ start: key, lang }) })).json() as { id: string }
    await p.goto(`${SITE}/m/${id}`)
    await p.locator(".view canvas").waitFor()
    await p.waitForTimeout(700)
    return `${SITE}/m/${id}`
  }
  await start("knight")
  await webp(`guides/editor-${lang}.webp`, await png(p), 1280, 800)
  await p.locator("#download").click()
  await p.locator("#more-files").waitFor()
  await p.waitForTimeout(200)
  await webp(`guides/download-${lang}.webp`, await png(p, { x: 640, y: 0, width: 640, height: 400 }), 640, 400)
  await p.keyboard.press("Escape")

  // A person draws, an agent joins in.
  const mini = await start("goblin"), mcp = new Client({ name: "pictures", version: "1" })
  await mcp.connect(new StreamableHTTPClientTransport(new URL(SITE + "/mcp")))
  const call = async (name: string, args: object) => { const r = await mcp.callTool({ name, arguments: { mini, agent_name: "Claude", ...args } }); if (r.isError) throw new Error(JSON.stringify(r.content)) }
  const box = (await p.locator(".board").boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2
  await p.mouse.move(x - 40, y + 60); await p.mouse.down(); await p.mouse.move(x + 40, y + 60, { steps: 6 }); await p.mouse.up()
  await call("draw_shapes", { shapes: [{ shape: "line", key: "s", x: 8, y: 15, x2: 9, y2: 15 }] })
  await call("set_colors", { colors: [{ key: "y", height: 1.6 }] })
  await p.locator(".log").click()
  await p.waitForTimeout(600)
  await webp(`guides/agent-${lang}.webp`, await png(p), 1280, 800)
  await mcp.close()
  await context.close()
}
