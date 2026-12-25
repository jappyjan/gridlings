// Opening a mini in a slicer: the addresses, and the temporary links the slicers fetch the file from.
import assert from "node:assert/strict"
import { test } from "node:test"
import { unzipSync } from "fflate"
import { LIMITS, Refusal } from "../server/limits.ts"
import { PrintLinks } from "../server/print-links.ts"
import "../server/words.ts" // the texts of all languages
import { LANGS, sayIn } from "../shared/say.ts"
import { SLICERS, slicerLink, systemOf } from "../web/slicers.ts"
import { startServer, until, visitor } from "./harness.ts"
import { Browser, withServer } from "./visit.ts"

const DAY = 86_400_000
const unpack = async (file: string) => unzipSync(new Uint8Array(await (await fetch(file)).arrayBuffer()))
/** The printer OrcaSlicer is told, if any */
const printerIn = (files: Record<string, Uint8Array>) => { const f = files["Metadata/project_settings.config"]; return f && JSON.parse(new TextDecoder().decode(f)).printer_settings_id as string }

test("every slicer gets the address it understands", () => {
  const file = "https://example.org/print/ab12/sir-pixel.3mf", U = "https%3A%2F%2Fexample.org%2Fprint%2Fab12%2Fsir-pixel.3mf"
  const all = (system: "mac" | "other") => SLICERS.map((s) => [s.name, slicerLink(s, file, system)])
  assert.deepEqual(all("other"), [
    ["Bambu Studio", `bambustudio://open?file=${U}`], ["OrcaSlicer", `orcaslicer://open?file=${U}`], ["Creality Print", `crealityprintlink://open?file=${U}`],
    ["ElegooSlicer", `elegooslicer://open?file=${U}`], ["Snapmaker Orca", `snapmaker-orca://open?file=${U}`], ["QIDI Studio", `qidistudio://open?file=${U}`], ["Cura", `cura://open?file=${U}`],
  ])
  assert.deepEqual(all("mac"), all("other").map(([name, link]) => [name, name === "Bambu Studio" ? `bambustudioopen://${U}` : name === "QIDI Studio" ? `qidistudioopen://${U}` : link]))
})

test("phones and tablets are told apart from computers", () => {
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", linux = "Mozilla/5.0 (X11; Linux x86_64)"
  for (const [userAgent, maxTouchPoints, mouse, system] of [
    [mac, 0, true, "mac"], [mac, 5, false, "mobile"], [mac, 5, true, "mobile"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)", 5, false, "mobile"], ["Mozilla/5.0 (Linux; Android 16; K)", 5, false, "mobile"],
    [linux, 0, true, "other"], [linux, 10, true, "other"], [linux, 5, false, "mobile"], ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 10, true, "other"],
  ] as const) assert.equal(systemOf({ userAgent, maxTouchPoints }, mouse), system, `${userAgent} ${maxTouchPoints} ${mouse}`)
})

test("links are limited per visitor and in total, and make room once their time is over", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 })
  const links = new PrintLinks(), refused = (status: number) => (e: unknown) => e instanceof Refusal && e.status === status
  const first = links.add("a", "mini", "h2s")
  for (let i = 1; i < LIMITS.visitorPrintLinks; i++) links.add("a", "mini")
  // It only helps to wait until the links end
  assert.throws(() => links.add("a", "mini"), (e) => refused(429)(e) && (e as Refusal).retryAfter * 1000 === LIMITS.printLinkMs)
  for (let i = LIMITS.visitorPrintLinks; i < LIMITS.printLinks; i++) links.add(`v${i}`, "mini")
  assert.throws(() => links.add("b", "mini"), refused(503))
  t.mock.timers.tick(LIMITS.printLinkMs - 1)
  assert.equal(links.find(first)?.orca, "h2s")
  t.mock.timers.tick(1)
  assert.equal(links.find(first), null)
  assert.ok(links.find(links.add("a", "mini")))
})

test("a print link gives out one file for ten minutes, and nothing else", async () => {
  const s = await startServer({ TRUST_PROXY: "1" }, { clock: true })
  try {
    const mini = await s.create("knight"), me = visitor()
    const ask = (body: unknown, headers: Record<string, string> = me, id = mini) => fetch(`${s.url}/api/minis/${id}/print-link`, { method: "POST", body: JSON.stringify(body), headers })
    const link = async (body: unknown = {}) => { const r = await ask(body); assert.equal(r.status, 201); return ((await r.json()) as { file: string }).file }
    const inside = async (file: string) => Object.keys(await unpack(file))
    const settings = (names: string[]) => names.filter((n) => /^Metadata\/.*\.config$/.test(n)).length

    const file = await link(), name = file.split("/").at(-1)!
    assert.match(file, /^http:\/\/127\.0\.0\.1:\d+\/print\/[0-9a-f]{32}\/[\w-]+\.3mf$/); assert.ok(!file.includes(mini))
    assert.notEqual(await link(), file)
    for (let i = 0; i < 3; i++) {
      const r = await fetch(file)
      assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "model/3mf"); assert.equal(r.headers.get("cache-control"), "no-store")
      assert.equal(r.headers.get("content-disposition"), `attachment; filename="${name}"`)
      await r.arrayBuffer()
    }
    assert.equal(settings(await inside(file)), 0)
    assert.match(printerIn(await unpack(await link({ orca: "h2s" })))!, /H2S/); assert.match(printerIn(await unpack(await link({ orca: "a1mini" })))!, /A1 mini/)
    // Behind a proxy it is the address people see
    const seen = await ask({}, { ...me, "x-forwarded-proto": "https", "x-forwarded-host": "pixels.example" })
    assert.match(((await seen.json()) as { file: string }).file, /^https:\/\/pixels\.example\/print\//)
    for (const orca of ["nope", "__proto__", "toString", 1, null, ["h2s"], { toString: 1 }]) assert.equal(settings(await inside(await link({ orca }))), 0)
    assert.equal(settings(await inside(await link(null))), 0)

    assert.equal((await ask({}, { ...me, origin: "https://example.org" })).status, 403)
    assert.equal((await ask({}, me, "brave-owl-zzzzzz")).status, 404)
    // What the slicer gets is the drawing as it is by then
    await s.tool("set_mini", { mini, name: "New name" })
    assert.equal((await fetch(file)).headers.get("content-disposition"), 'attachment; filename="new-name.3mf"')

    const invented = file.replace(/[0-9a-f]{32}/, "0".repeat(32)), gone = async (url: string) => {
      const r = await fetch(url), text = await r.text()
      assert.equal(r.status, 404); assert.match(r.headers.get("content-type")!, /text\/plain/); assert.match(text, /does not work any more/); assert.ok(!text.includes(mini))
    }
    await gone(invented)
    await s.advance(9 * 60_000)
    assert.equal((await fetch(file)).status, 200)
    await s.advance(61_000)
    await gone(file)
    // Guessing is limited, but a slicer that keeps trying an old link does not lock anyone out of their minis
    const eager = visitor(), many = (n: number, url: string, headers: Record<string, string>) => Promise.all(Array.from({ length: n }, () => fetch(url, { headers }).then((r) => r.text())))
    assert.ok((await many(40, invented, eager)).some((t) => /Too many wrong links/.test(t)))
    for (const path of ["", "/mini.3mf"]) assert.equal((await fetch(`${s.url}/api/minis/${mini}${path}`, { headers: eager })).status, 200)
    // Making files is limited too
    assert.ok((await many(40, await link(), visitor())).some((t) => /Too many requests/.test(t)))
    // So many links for one visitor. Others can still have one of the same mini.
    const busy = visitor(), answers = await Promise.all(Array.from({ length: LIMITS.visitorPrintLinks + 1 }, () => ask({}, busy)))
    assert.deepEqual(answers.map((r) => r.status).filter((c) => c !== 201), [429]); assert.match(await answers.find((r) => r.status === 429)!.text(), /Too many print links/)
    assert.equal((await ask({}, visitor())).status, 201)
  } finally { await s.stop() }
})

test("whoever opens an old print link reads why in their language, and refusals reach the page as a code", () => withServer(async (s) => {
  const ended = `${s.url}/print/${"0".repeat(32)}/knight.3mf`
  for (const lang of LANGS) {
    const r = await fetch(ended, { headers: { accept: "text/html,*/*", "accept-language": lang } }), page = await r.text()
    assert.equal(r.status, 404); assert.match(page, new RegExp(`<html[^>]* lang="${lang}"`)); assert.ok(page.includes(sayIn(lang, ["no.printLink"])), lang)
    assert.match(r.headers.get("x-robots-tag")!, /noindex/)
  }
  const { id } = await new Browser(s).create("empty"), ask = async (id: string) => (await fetch(`${s.url}/api/minis/${id}/print-link`, { method: "POST", body: "{}" }))
  const none = await ask("brave-owl-zzzzzz"); assert.equal(none.status, 404); assert.deepEqual(((await none.json()) as any).say, ["no.miniThere"])
  // An empty mini has a link, because something may be drawn by the time it is used.
  const made = (await (await ask(id)).json()) as { file: string }, r = await fetch(made.file); assert.equal(r.status, 404); assert.equal(await r.text(), sayIn("en", ["no.drawing"]))
  const links = new PrintLinks(), why = (who: string) => { try { links.add(who, "mini") } catch (e) { return (e as Refusal).why } }
  for (let i = 0; i < LIMITS.visitorPrintLinks; i++) links.add("a", "mini")
  assert.deepEqual(why("a"), ["no.printLinks", { who: "a", minutes: 10 }])
  for (let i = LIMITS.visitorPrintLinks; i < LIMITS.printLinks; i++) links.add(`v${i}`, "mini")
  assert.deepEqual(why("b"), ["no.busyDownload"])
}))

test("whoever may only look can open the mini in a slicer, and a replaced link takes its print links with it", () => withServer(async (s) => {
  const anna = await new Browser(s).signIn(101), eve = new Browser(s), { id } = await anna.create("knight"), c = await s.join(id)
  await until("the view-only link", () => c.of("welcome")[0]?.view)
  const view = c.of("welcome")[0]!.view!
  const link = async (who: Browser, mini: string) => { const r = await who.go("POST", `/api/minis/${mini}/print-link`, {}); assert.equal(r.status, 201); return r.body.file as string }
  const drawn = await link(anna, id), seen = await link(eve, view)
  for (const file of [drawn, seen]) { assert.equal((await fetch(file)).status, 200); assert.ok(!file.includes(id) && !file.includes(view)) }
  assert.equal((await anna.go("POST", `/api/minis/${id}/links`, { replace: "view" })).status, 200)
  const r = await fetch(seen), text = await r.text()
  assert.equal(r.status, 404); assert.match(text, /does not work any more/); assert.ok(!text.includes(id))
  assert.equal((await fetch(drawn)).status, 200)
  assert.equal((await eve.go("POST", `/api/minis/${view}/print-link`, {})).status, 404)
}))

test("a read-only mini can be opened in a slicer, a removed one cannot", () => withServer(async (s) => {
  const anna = await new Browser(s).signIn(101), { id } = await anna.create("knight"), ask = () => anna.go("POST", `/api/minis/${id}/print-link`, {})
  await s.advance(91 * DAY)
  await anna.signIn(101)
  assert.equal((await anna.life(id)).life.state, "locked")
  const made = await ask()
  assert.equal(made.status, 201); assert.equal((await fetch(made.body.file)).status, 200)
  assert.equal((await anna.go("DELETE", `/api/gallery/${id}`)).status, 200)
  const r = await fetch(made.body.file), text = await r.text()
  assert.equal(r.status, 410); assert.match(r.headers.get("content-type")!, /text\/plain/); assert.match(text, /deleted by its owner/); assert.ok(!text.includes(id))
  assert.equal((await ask()).status, 410)
}))
