// What search engines, link previews and browsers get from the server. Run `pnpm build` first.
import assert from "node:assert/strict"
import { request } from "node:http"
import { readdir, stat } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { brotliDecompressSync, gunzipSync } from "node:zlib"
import { DIST } from "../server/files.ts"
import { esc, guidePicture, PLACES, TEXTS } from "../server/pages.ts"
import { addressOf, GUIDES, placeOf } from "../shared/places.ts"
import { LANGS, sayIn, type Lang } from "../shared/say.ts"
import { STARTERS } from "../shared/starters.ts"
import { de } from "../shared/lang/de/app.ts"
import { en } from "../shared/lang/en/app.ts"
import { es } from "../shared/lang/es/app.ts"
import { fr } from "../shared/lang/fr/app.ts"
import { sharedServer, startServer, visitor } from "./harness.ts"
import { learn } from "../shared/say.ts"

for (const [lang, texts] of Object.entries({ en, de, fr, es })) learn(lang as Lang, texts)
await stat(join(DIST, "index.html")).catch(() => { throw new Error("There is no dist folder. Run `pnpm build` first.") })

const s = sharedServer()
/** As it goes over the wire: fetch() would undo the compression. */
const raw = (path: string, headers: Record<string, string> = {}, base = s.url) => new Promise<{ status: number; headers: Record<string, string>; body: Buffer; text: string }>((ok, no) => {
  const r = request(base + path, { headers: { ...visitor(), ...headers } }, (res) => {
    const parts: Buffer[] = []
    res.on("data", (c) => parts.push(c)).on("end", () => { const body = Buffer.concat(parts); ok({ status: res.statusCode!, headers: res.headers as Record<string, string>, body, text: body.toString() }) }).on("error", no)
  })
  r.on("error", no).end()
})
const plain = (html: string) => html.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n))
const attribute = (tag: string, name: string) => { const m = new RegExp(` ${name}="([^"]*)"`).exec(tag); return m && plain(m[1]!) }
const tags = (html: string, name: string) => html.match(new RegExp(`<${name}\\b[^>]*>`, "g")) ?? []
const metas = (html: string) => new Map(tags(html, "meta").map((m) => [attribute(m, "name") ?? attribute(m, "property"), attribute(m, "content")]))
const alternates = (html: string) => Object.fromEntries(tags(html, "link").filter((l) => attribute(l, "rel") === "alternate").map((l) => [attribute(l, "hreflang"), attribute(l, "href")]))
const canonical = (html: string) => tags(html, "link").filter((l) => attribute(l, "rel") === "canonical").map((l) => attribute(l, "href"))
const AS = { accept: "text/html" }

test("there are sixteen public pages, each complete without a script and in its own language", async () => {
  assert.equal(PLACES.length, 16)
  const titles = new Set<string>(), descriptions = new Set<string>(), alt = new Map<string, Record<string, string>>()
  for (const at of PLACES) {
    const path = addressOf(at), url = s.url + path, r = await raw(path, { ...AS, "accept-language": "it" }), html = r.text, x = TEXTS[at.lang]
    assert.equal(r.status, 200, path)
    assert.equal(r.headers["x-robots-tag"], undefined, path)
    assert.match(html, new RegExp(`^<!doctype html>\\s*<html lang="${at.lang}">`, "i"))
    assert.equal(tags(html, "h1").length, 1, path)
    if (!at.guide) {
      const early = tags(html, "link").flatMap((l) => (/preload/.test(attribute(l, "rel") ?? "") ? [attribute(l, "href")!] : []))
      for (const what of [/\/home-.*js$/, /\/app-.*js$/, /archivo-latin.*woff2$/, /archivo-wide.*woff2$/, /pixelify.*woff2$/]) assert.equal(early.filter((f) => what.test(f)).length, 1, `${path} asks early for ${what}`)
    }
    const said = plain(html.replace(/<script[^]*?<\/script>|<[^>]+>/g, " ")), words = at.guide ? [x.guide[at.guide].heading, ...x.guide[at.guide].blocks.flatMap((b) => ("h" in b ? [b.h] : []))]
      : [x.lead, x.shelf, x.questions, x.free.title, x.free.says, x.lying.says, ...x.faq.map((q) => q.ask)]
    for (const w of words.filter((w) => !/[{*`[]/.test(w))) assert.ok(said.includes(w), `${path} says "${w}"`)
    // Nothing that should have been filled in, and no picture that is not there
    assert.doesNotMatch(said, /\{[=\w.]+\}|undefined|NaN|\]\(/, path)
    for (const img of tags(html, "img")) {
      assert.ok(attribute(img, "alt") !== null && attribute(img, "width") && attribute(img, "height"), `${path} ${img}`)
      const p = await raw(attribute(img, "src")!)
      assert.equal(p.status, 200, img)
      assert.match(p.headers["cache-control"]!, /immutable/)
      assert.equal((await raw(attribute(img, "src")!.replace(/v=.*/, "v=older"))).headers["cache-control"], "no-cache", "only the picture that is meant")
    }
    if (at.guide) {
      assert.ok(html.includes(`/pictures/${guidePicture(at.lang, "editor")}`) || /\/pictures\/guides\//.test(html), `${path} has a picture`)
      assert.ok(html.includes(`<meta property="og:image:alt" content="${esc(TEXTS[at.lang].guide[at.guide].pictureSays)}"`), `${path} says what its own picture shows`)
      const count = said.split(/\s+/).length
      assert.ok(count > 400 && count < 1300, `${path} has ${count} words`)
      for (const other of GUIDES.filter((g) => g !== at.guide)) assert.ok(html.includes(`href="${addressOf({ lang: at.lang, guide: other })}"`), `${path} leads to ${other}`)
      assert.ok(html.includes(`href="${addressOf({ lang: at.lang })}"`), `${path} leads to the start page`)
    } else for (const key of Object.keys(STARTERS)) assert.ok(html.includes(`data-start="${key}"`), `${path} offers ${key}`)
    for (const to of ["/privacy", "/imprint"]) assert.ok(html.includes(`href="${to}"`), `${path} leads to ${to}`)
    // Links within the public pages lead to public pages in the same language, except the choice of another one.
    for (const a of tags(html, "a").filter((a) => !attribute(a, "hreflang"))) {
      const to = attribute(a, "href")!.split(/[?#]/)[0]!
      if (!/^\/(privacy|imprint|auth\/github)$/.test(to) && to) assert.equal(placeOf(to)?.lang, at.lang, `${path}: ${a}`)
    }
    // Search engines and link previews
    const title = plain(/<title>(.*?)<\/title>/.exec(html)![1]!), m = metas(html), description = m.get("description")!
    assert.ok(title.length >= 20 && title.length <= 70, `${path}: "${title}" has ${title.length} letters`)
    assert.ok(description.length >= 70 && description.length <= 170, `${path}: the description has ${description.length} letters`)
    titles.add(title); descriptions.add(description)
    assert.deepEqual(canonical(html), [url])
    assert.deepEqual([m.get("og:title"), m.get("og:description"), m.get("og:url"), m.get("twitter:card"), m.get("twitter:title")], [title, description, url, "summary_large_image", title])
    assert.equal(m.get("og:locale")!.slice(0, 2), at.lang)
    const image = await raw(m.get("og:image")!.slice(s.url.length))
    // The English start page has a picture with words in it.
    const drawn = at.lang === "en" && !at.guide
    assert.equal(image.headers["content-type"], drawn ? "image/png" : "image/jpeg")
    assert.deepEqual(drawn ? [image.body.readUInt32BE(16), image.body.readUInt32BE(20)] : jpegSize(image.body), [1200, 630])
    const data = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)![1]!)
    assert.equal(data["@type"], at.guide ? "TechArticle" : "WebApplication")
    assert.equal(data.inLanguage, at.lang)
    assert.equal(data.url, url)
    assert.ok(!("aggregateRating" in data) && !("offers" in data))
    alt.set(url, alternates(html) as Record<string, string>)
  }
  assert.equal(titles.size, 16)
  assert.equal(descriptions.size, 16)
  // Every page names all four and the one for everybody else, and those name it back.
  for (const [url, all] of alt) {
    assert.deepEqual(Object.keys(all).sort(), ["de", "en", "es", "fr", "x-default"])
    assert.equal(all["x-default"], all.en)
    for (const other of Object.values(all)) assert.deepEqual(alt.get(other), all, `${url} and ${other}`)
  }
})
function jpegSize(b: Buffer) {
  for (let i = 2; i < b.length; i += 2 + b.readUInt16BE(i + 2)) if (b[i + 1]! >= 0xc0 && b[i + 1]! <= 0xc2) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]
}

test("any other combination of language and guide is not there, and says so in a language that fits", async () => {
  for (const path of ["/en", "/en/guides/draw-with-ai-agents", "/it", "/de/", "/guides", "/guides/", "/fr/guides", "/guides/other", "/de/guides/other", "/es/gallery", "/DE", "/nothing"]) {
    const r = await raw(path, AS)
    assert.equal(r.status, 404, path)
    assert.match(r.headers["x-robots-tag"]!, /noindex/)
  }
  for (const [path, lang] of [["/de/guides/other", "de"], ["/es/gallery", "es"], ["/nothing", "fr"]] as const) {
    const { text } = await raw(path, { ...AS, "accept-language": "fr" })
    assert.match(text, new RegExp(`<html lang="${lang}">`))
    assert.ok(plain(text).includes(sayIn(lang, ["no.pageTitle"])) && plain(text).includes(sayIn(lang, ["no.pageWhy"])), path)
  }
  assert.match((await raw("/de/nothing", { ...AS, cookie: "gridlings-lang=fr" })).text, /<html lang="fr">/, "the choice on that page works")
  // Programs get a sentence.
  const { headers } = await raw("/nothing")
  assert.match(headers["content-type"]!, /text\/plain/)
  assert.equal(headers["x-content-type-options"], "nosniff"); assert.equal(headers["referrer-policy"], "same-origin")
})

test("the sitemap has exactly the public pages, and the robots file hides no mini", async () => {
  const map = await raw("/sitemap.xml"), robots = await raw("/robots.txt")
  assert.match(map.headers["content-type"]!, /xml/)
  assert.deepEqual([...map.text.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]).sort(), PLACES.map((at) => s.url + addressOf(at)).sort())
  assert.equal(map.text.match(/<xhtml:link /g)!.length, 16 * 5)
  assert.ok(robots.text.includes(`Sitemap: ${s.url}/sitemap.xml`))
  // A page that may not be read cannot say that it must not be found.
  assert.doesNotMatch(robots.text, /Disallow: \/((m|v|gallery|account|privacy|imprint)\b.*)?\n/)
})

test("all addresses come from PUBLIC_URL", async () => {
  const own = await startServer({ TRUST_PROXY: "1", PUBLIC_URL: "https://minis.example" })
  try {
    for (const path of ["/", "/fr/guides/pixel-art-to-3d-print", "/sitemap.xml", "/robots.txt"]) {
      const { text, status } = await raw(path, { host: "minis.example" }, own.url)
      assert.equal(status, 200)
      assert.ok(text.includes("https://minis.example/"), path)
      assert.doesNotMatch(text, /localhost|127\.0\.0\.1|janjaap/, path)
    }
  } finally { await own.stop() }
})

test("the page of a mini tells nobody anything about it, and private pages are not to be found", async () => {
  const id = await s.create("knight", visitor()), c = await s.join(id, "Anna", visitor())
  c.send({ t: "edit", mid: "a", ops: [{ t: "name", name: "Secret Surprise" }], say: ["did.name", { name: "Secret Surprise" }] })
  const view = ((await (await fetch(`${s.url}/api/minis/${id}`, { headers: visitor() })).json()) as { view?: string }).view
  for (const path of [`/m/${id}`, ...(view ? [`/v/${view}`] : []), "/gallery", "/account", "/privacy", "/imprint"]) {
    const { status, headers, text } = await raw(path, { ...AS, "accept-language": "de" }), m = metas(text)
    assert.equal(status, 200, path)
    assert.match(headers["x-robots-tag"]!, /noindex/, path)
    assert.match(text, /<html lang="de">/)
    assert.doesNotMatch(text, /Secret|Knight|Ritter/, path)
    assert.ok(!text.includes(id) && !(view && text.includes(view)), `${path} does not name the link`)
    assert.deepEqual(canonical(text), [])
    assert.deepEqual(alternates(text), {})
    assert.equal(m.get("og:title"), "Gridlings")
    assert.equal(m.get("og:url"), undefined)
    assert.ok(!text.includes(esc(TEXTS.de.lead)) && !text.includes(esc(TEXTS.en.lead)) && !/<h1/.test(text), `${path} shows nothing of the start page`)
  }
})

test("whoever opens a dead link or is refused reads why in their language", async () => {
  const gone = await raw("/m/" + "x".repeat(22), { ...AS, "accept-language": "fr" })
  assert.equal(gone.status, 302)
  assert.equal(gone.headers.location, "/fr?missing")
  const wrong = await raw("/%E0%A4%A", { ...AS, "accept-language": "es" })
  assert.equal(wrong.status, 400)
  assert.ok(plain(wrong.text).includes(sayIn("es", ["bad.address"])))
  // Too many wrong links
  const me = visitor(), wrongLink = (i: number) => raw(`/m/wrong-link-${"x".repeat(14)}${10 + i}`, { ...me, ...AS, "accept-language": "de" })
  for (let i = 0; i < 40; i++) await wrongLink(i)
  const refused = await wrongLink(99)
  assert.equal(refused.status, 429)
  assert.match(refused.text, /<html lang="de">/)
  assert.ok(plain(refused.text).includes(sayIn("de", ["no.wrongLinks", { who: me["x-forwarded-for"] }])))
})

test("texts are compressed as the visitor can read them, and not sent again", async () => {
  const { text: html } = await raw("/"), script = /<script type="module"[^>]* src="([^"]+)"/.exec(html)![1]!, css = /<link rel="stylesheet"[^>]* href="([^"]+)"/.exec(html)![1]!
  for (const path of ["/", "/de/guides/draw-with-ai-agents", "/privacy", script, css, "/icon.svg", "/sw.js", "/pictures/pictures.json", "/manifest.webmanifest", "/de/manifest.webmanifest", "/robots.txt", "/sitemap.xml"]) {
    const whole = await raw(path), br = await raw(path, { "accept-encoding": "gzip, deflate, br" }), gz = await raw(path, { "accept-encoding": "gzip" }), no = await raw(path, { "accept-encoding": "br;q=0, identity" })
    assert.deepEqual([whole, br, gz, no].map((r) => r.headers["content-encoding"]), [undefined, "br", "gzip", undefined], path)
    for (const r of [whole, br, gz]) { assert.match(r.headers.vary!, /accept-encoding/i, path); assert.equal(Number(r.headers["content-length"]), r.body.length) }
    assert.ok(brotliDecompressSync(br.body).equals(whole.body) && gunzipSync(gz.body).equals(whole.body) && no.body.equals(whole.body), path)
    assert.ok(br.body.length < whole.body.length)
    assert.equal(new Set([whole, br, gz].map((r) => r.headers.etag)).size, 3, "every form has its own mark")
    const again = await raw(path, { "accept-encoding": "br", "if-none-match": br.headers.etag! })
    assert.equal(again.status, 304, path)
    assert.equal(again.body.length, 0)
    assert.equal((await raw(path, { "if-none-match": `"other"` })).status, 200)
  }
  const assets = await readdir(join(DIST, "assets")), font = assets.find((f) => f.endsWith(".woff2"))!
  for (const path of [`/assets/${font}`, "/icon-192.png"]) assert.equal((await raw(path, { "accept-encoding": "br, gzip" })).headers["content-encoding"], undefined, path)
  assert.match((await raw(script)).headers["cache-control"]!, /immutable/)
  assert.equal((await raw("/icon.svg")).headers["cache-control"], "no-cache")
  // The compressed files themselves and what the build notes for the server are nobody's business.
  for (const path of [`${script}.br`, "/.vite/manifest.json"]) assert.equal((await raw(path)).status, 404, path)
})

test("the app can be installed in every language", async () => {
  for (const lang of LANGS) {
    const page = await raw(addressOf({ lang })), link = tags(page.text, "link").find((l) => attribute(l, "rel") === "manifest")!, r = await raw(attribute(link, "href")!), m = JSON.parse(r.text)
    assert.match(r.headers["content-type"]!, /manifest\+json/)
    assert.deepEqual([m.id, m.start_url, m.scope, m.display, m.name, m.short_name, m.theme_color, m.lang, m.description], ["/", "/", "/", "standalone", "Gridlings", "Gridlings", "#184a3e", lang, TEXTS[lang].description])
    for (const i of m.icons) {
      const png = await raw(i.src), side = Number(i.sizes.split("x")[0])
      assert.deepEqual([png.headers["content-type"], png.body.readUInt32BE(16), png.body.readUInt32BE(20)], ["image/png", side, side], i.src)
    }
    assert.ok(m.icons.some((i: { purpose?: string }) => i.purpose === "maskable"))
  }
  assert.equal((await raw("/apple-touch-icon.png")).body.readUInt32BE(16), 180)
  for (const path of ["/", "/gallery", "/de/guides/draw-with-ai-agents"]) assert.match((await raw(path)).text, /rel="manifest"[^]*rel="apple-touch-icon"|rel="apple-touch-icon"[^]*rel="manifest"/)
})

test("the service worker is always looked for again, knows no mini, and can be switched off", async () => {
  const w = await raw("/sw.js")
  assert.equal(w.headers["cache-control"], "no-cache")
  assert.doesNotMatch(w.text, /__FILES__/)
  const files = JSON.parse(/\{"version":.*?"guides":\[.*?\]\}/s.exec(w.text)![0]) as { all: string[]; words: Record<string, string[]> }
  assert.deepEqual(Object.keys(files.words).sort(), [...LANGS].sort())
  for (const path of [...files.all, ...Object.values(files.words).flat()]) assert.equal((await raw(path)).status, 200, path)
  const off = await startServer({ SERVICE_WORKER: "off" })
  try {
    const { text, headers } = await raw("/sw.js", {}, off.url)
    assert.equal(headers["cache-control"], "no-cache")
    assert.match(text, /unregister/)
    assert.doesNotMatch(text, /addEventListener\("fetch"/)
  } finally { await off.stop() }
})
