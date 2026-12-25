// The pages as the server writes them: the public ones in full, so that search engines and people without JavaScript can
// read them, the others as an empty frame that says nothing about a mini. The frame itself comes from the build.
import { createHash } from "node:crypto"
import { readFile, stat } from "node:fs/promises"
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http"
import { join } from "node:path"
import { promisify } from "node:util"
import { brotliCompress, constants, gzip } from "node:zlib"
import { de } from "../shared/lang/de/public.ts"
import { en } from "../shared/lang/en/public.ts"
import { es } from "../shared/lang/es/public.ts"
import { fr } from "../shared/lang/fr/public.ts"
import type { Block, Picture, PublicTexts } from "../shared/lang/public.ts"
import { addressOf, GUIDES, type Guide, type Place } from "../shared/places.ts"
import { LANGS, LANGUAGES, sayIn, type Key, type Lang, type Plural, type Said } from "../shared/say.ts"
import { euro, PLANS, type Plan, type Prices } from "../shared/plans.ts"
import type { Site } from "../shared/protocol.ts"
import { report } from "../shared/solid.ts"
import { starterIn, STARTERS } from "../shared/starters.ts"
import { COMMON, DIST, readable, unchanged } from "./files.ts"
import "./words.ts" // the texts of the app in all languages

export const TEXTS: Record<Lang, PublicTexts> = { en, de, fr, es }
const LOCALES: Record<Lang, string> = { en: "en_GB", de: "de_DE", fr: "fr_FR", es: "es_ES" }
export const PLACES: Place[] = [...LANGS.map((lang) => ({ lang })), ...GUIDES.flatMap((guide) => LANGS.map((lang) => ({ lang, guide })))]

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** Inside a script, "<" could end it. */
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c")

type Pictures = Record<string, { w: number; h: number; hash: string }>
type Build = { html: string; pictures: Pictures; preload(...chunks: string[]): string; fonts(wide: boolean): string }
/** A page, and the same compressed as soon as somebody wants it so */
type Sheet = { body: Buffer; etag: string; small: Partial<Record<"br" | "gzip", Promise<Buffer>>> }
/** What a page depends on besides its address */
export type About = { origin: string; accounts: Site["accounts"]; terms: Site["terms"]; shop?: Selling }
/** Something is or was sold here. `sells`: it can still be bought, for `prices`. */
export type Selling = { sells: boolean; prices: Prices }

const pack = {
  br: (b: Buffer) => promisify(brotliCompress)(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }),
  gzip: (b: Buffer) => promisify(gzip)(b),
}

export class Pages {
  #build?: { of: number; it: Build }
  #sheets = new Map<string, Sheet>()

  /** Read again whenever there is a new one: while developing, the build goes on beside the server. */
  async #built(): Promise<Build | null> {
    const file = join(DIST, "index.html"), of = (await stat(file).catch(() => null))?.mtimeMs
    if (!of) return null
    if (this.#build?.of !== of) {
      const [html, manifest, pictures] = await Promise.all([readFile(file, "utf8"),
        ...[".vite/manifest.json", "pictures/pictures.json"].map((f) => readFile(join(DIST, f), "utf8").then(JSON.parse, () => ({})))]) as [string, Record<string, { file: string; imports?: string[] }>, { pictures?: Pictures }]
      // With them the browser fetches everything at once, instead of finding out step by step what it needs.
      const files = (chunk: string, seen = new Set<string>()): Set<string> => {
        const c = manifest[chunk]
        if (c && !seen.has(c.file)) { seen.add(c.file); for (const i of c.imports ?? []) files(i, seen) }
        return seen
      }
      const entry = files("index.html"), known = Object.values(manifest).map((c) => c.file)
      this.#sheets.clear()
      this.#build = { of, it: {
        html, pictures: pictures.pictures ?? {},
        preload: (...chunks) => [...new Set(chunks.flatMap((c) => [...files(c)]))].filter((f) => !entry.has(f)).map((f) => `<link rel="modulepreload" href="/${f}">`).join(""),
        fonts: (wide) => ["archivo-latin-wght-normal", "pixelify-sans-latin-600-normal", ...(wide ? ["archivo-wide"] : [])].flatMap((f) => known.find((k) => k.includes(`/${f}`) && k.endsWith(".woff2")) ?? [])
          .map((f) => `<link rel="preload" href="/${f}" as="font" type="font/woff2" crossorigin>`).join(""),
      } }
    }
    return this.#build!.it
  }

  async #send(req: IncomingMessage, res: ServerResponse, key: string, write: (b: Build) => string, status = 200, headers: OutgoingHttpHeaders = {}, keep = true): Promise<boolean> {
    const build = await this.#built()
    if (!build) return false
    let sheet = this.#sheets.get(key)
    if (sheet) this.#sheets.delete(key)
    else {
      const body = Buffer.from(write(build))
      sheet = { body, etag: createHash("sha256").update(body).digest("base64url").slice(0, 16), small: {} }
    }
    // The one used longest ago goes first: without PUBLIC_URL anybody can ask for any origin.
    if (keep) this.#sheets.set(key, sheet)
    if (this.#sheets.size > 100) this.#sheets.delete(this.#sheets.keys().next().value!)
    const as = readable(req)[0], etag = `"${sheet.etag}${as ? `-${as}` : ""}"`
    const all: OutgoingHttpHeaders = { ...COMMON, "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", vary: "accept-encoding", etag, ...(as && { "content-encoding": as }), ...headers }
    if (status === 200 && unchanged(req, etag)) { res.writeHead(304, all).end(); return true }
    const data = as ? await (sheet.small[as] ??= pack[as](sheet.body)) : sheet.body
    if (!res.destroyed) res.writeHead(status, { ...all, "content-length": data.length }).end(req.method === "HEAD" ? undefined : data)
    return true
  }

  /** Whether this address of a picture names what is in the picture now, see pictureAt(). Only then may browsers keep it for good. */
  async named(path: string, v: string | null) { return !!v && (await this.#built())?.pictures[path.replace(/^\/pictures\//, "")]?.hash === v }
  /** Something for search engines and browsers, compressed and with a mark like the pages */
  text(req: IncomingMessage, res: ServerResponse, key: string, type: string, write: () => string): Promise<boolean> {
    return this.#send(req, res, key, write, 200, { "content-type": `${type}; charset=utf-8` })
  }
  /** One of the sixteen that everybody can find */
  public(req: IncomingMessage, res: ServerResponse, place: Place, about: About): Promise<boolean> {
    return this.#send(req, res, `${about.origin} ${addressOf(place)} ${about.accounts} ${JSON.stringify(about.shop)}`, (b) => (place.guide ? guidePage(b, place.lang, place.guide, about) : startPage(b, place.lang, about)))
  }
  /** Every page that only shows something once its script runs. It is the same for all of them, whatever the address. */
  frame(req: IncomingMessage, res: ServerResponse, lang: Lang, origin: string, status = 200, headers: OutgoingHttpHeaders = {}): Promise<boolean> {
    return this.#send(req, res, `${origin} frame ${lang}`, (b) => frame(b, lang, generic(b, lang, origin), noScript(lang)), status, { ...PRIVATE, ...headers })
  }
  /** Something went wrong, or there is nothing here: a page that needs no script. */
  async message(req: IncomingMessage, res: ServerResponse, lang: Lang, origin: string, status: number, title: string, why: string, shop?: Selling): Promise<void> {
    const write = (b: Build) => frame(b, lang, generic(b, lang, origin, title), `<header class="page-head">${wordmark(lang)}<h1>${esc(title)}</h1></header><p>${esc(why)}</p>`
      + `<a class="primary" href="${addressOf({ lang })}">${say(lang, "link.start")}</a>${foot(lang, choice(lang), shop)}`, ` class="home page"`, ` data-page="message"`)
    // Not kept: the reason can name the address of whoever asks.
    if (!(await this.#send(req, res, `${origin} ${lang} ${status} ${why}`, write, status, PRIVATE, false))) res.writeHead(status, { ...COMMON, "content-type": "text/plain; charset=utf-8" }).end(why)
  }
}
const PRIVATE = { "x-robots-tag": "noindex", vary: "accept-encoding, cookie, accept-language" }

// ---- parts of a page ----

const say = (lang: Lang, ...said: Said) => esc(sayIn(lang, said))
const picked = (lang: Lang, text: string | Plural, n: number) => (typeof text === "string" ? text : text[new Intl.PluralRules(lang).select(n) === "one" ? "one" : "other"])
/** See shared/lang/public.ts for what can stand in a text. */
function inline(lang: Lang, text: string, origin = ""): string {
  const label = (s: string) => s.replace(/\{=([\w.]+)\}/g, (_, key: Key) => sayIn(lang, [key] as unknown as Said)).replaceAll("{origin}", origin)
  return esc(label(text))
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\(([\w-]+)\)/g, (_, words, to) => `<a href="${addressOf(to === "start" ? { lang } : { lang, guide: to })}">${words}</a>`)
}
const wordmark = (lang: Lang) => `<a class="wordmark" href="${addressOf({ lang })}">Gridlings</a>`
const noScript = (lang: Lang) => `<noscript class="no-script">${say(lang, "noscript")}</noscript>`
/** The address of a picture changes with the picture, so browsers may keep it for good. */
const pictureAt = (b: Build, name: string) => `/pictures/${name}${b.pictures[name] ? `?v=${b.pictures[name].hash}` : ""}`
/** What stands beside a link to the app that is posted somewhere. The one with words in it is in English. */
const preview = (b: Build, lang: Lang) => (lang === "en" ? "/preview.png" : pictureAt(b, "og/start.jpg"))
const image = (b: Build, name: string, alt: string, more = "") => `<img src="${pictureAt(b, name)}" width="${b.pictures[name]?.w ?? 440}" height="${b.pictures[name]?.h ?? 440}" alt="${esc(alt)}" decoding="async"${more}>`
const LAZY = ` loading="lazy"`

const languageLinks = (at: Place) => `<nav class="languages" aria-label="${say(at.lang, "language")}">${LANGS.map((lang) =>
  `<a href="${addressOf({ ...at, lang })}" lang="${lang}" hreflang="${lang}"${lang === at.lang ? ` aria-current="page"` : ""}>${LANGUAGES[lang]}</a>`).join("")}</nav>`
/** On a page with one address for all languages, which opens again in the one that is chosen */
const choice = (at: Lang) => `<span class="language"><select aria-label="${say(at, "language")}">${LANGS.map((lang) => `<option value="${lang}" lang="${lang}"${lang === at ? " selected" : ""}>${LANGUAGES[lang]}</option>`).join("")}</select></span>`
/** Like shopLinks() in web/site.ts: people must be able to cancel from every page. */
const shopLinks = (lang: Lang, shop?: Selling) => !shop ? "" : `${shop.sells ? `<a href="/pricing">${say(lang, "link.pricing")}</a>` : ""}<a href="/terms">${say(lang, "link.terms")}</a><a href="/cancel">${say(lang, "link.cancel")}</a><a href="/withdraw">${say(lang, "link.withdraw")}</a>`
const foot = (lang: Lang, languages: string, shop?: Selling) => `<footer class="links"><a href="/privacy">${say(lang, "link.privacy")}</a><a href="/imprint">${say(lang, "link.imprint")}</a>${shopLinks(lang, shop)}${languages}</footer>`
/** Hidden until the browser says that it prefers that language */
const offers = (at: Place) => LANGS.filter((lang) => lang !== at.lang).map((lang) => `<a class="offer" hidden href="${addressOf({ ...at, lang })}" lang="${lang}" hreflang="${lang}">${esc(TEXTS[lang].offer)}</a>`).join("")

function frame(b: Build, lang: Lang, head: string, main = "", body = "", attributes = ""): string {
  // As functions: "$" in a text would mean something otherwise.
  return b.html.replace(/<html[^>]*>/, () => `<html lang="${lang}">`).replace(/<!--head-->[^]*<!--\/head-->/, () => head)
    .replace(/<body[^>]*>/, () => `<body${body}>`).replace(/<main id="app">/, () => `<main id="app"${attributes}>${main}`)
}
const meta = (name: string, content: string) => `<meta ${name.startsWith("og:") ? "property" : "name"}="${name}" content="${esc(content)}">`
export const manifestAt = (lang: Lang) => `${lang === "en" ? "" : `/${lang}`}/manifest.webmanifest`
const manifest = (lang: Lang) => `<link rel="manifest" href="${manifestAt(lang)}">`
/** The same for every page that is nobody else's business: nothing about the mini, not even its address */
const generic = (b: Build, lang: Lang, origin: string, title = "Gridlings") => `<title>${esc(title === "Gridlings" ? title : `${title} · Gridlings`)}</title>`
  + meta("description", TEXTS[lang].description) + meta("og:title", "Gridlings") + meta("og:site_name", "Gridlings") + meta("og:description", TEXTS[lang].description)
  + meta("og:image", origin + preview(b, lang)) + meta("twitter:card", "summary_large_image") + manifest(lang)

function publicHead(b: Build, at: Place, origin: string, title: string, description: string, picture: string, pictureSays: string, chunks: string[], data: (url: string, image: string) => object) {
  const url = origin + addressOf(at), image = origin + picture
  return `<title>${esc(title)}</title>` + meta("description", description) + `<link rel="canonical" href="${esc(url)}">`
    + LANGS.map((lang) => `<link rel="alternate" hreflang="${lang}" href="${esc(origin + addressOf({ ...at, lang }))}">`).join("") + `<link rel="alternate" hreflang="x-default" href="${esc(origin + addressOf({ ...at, lang: "en" }))}">`
    + meta("og:type", at.guide ? "article" : "website") + meta("og:site_name", "Gridlings") + meta("og:title", title) + meta("og:description", description) + meta("og:url", url)
    + meta("og:locale", LOCALES[at.lang]) + LANGS.filter((l) => l !== at.lang).map((l) => meta("og:locale:alternate", LOCALES[l])).join("")
    + meta("og:image", image) + meta("og:image:width", "1200") + meta("og:image:height", "630") + meta("og:image:alt", pictureSays)
    + meta("twitter:card", "summary_large_image") + meta("twitter:title", title) + meta("twitter:description", description) + meta("twitter:image", image) + meta("twitter:image:alt", pictureSays)
    + manifest(at.lang) + b.fonts(!at.guide) + b.preload(...chunks) + `<script type="application/ld+json">${json({ "@context": "https://schema.org", ...data(url, image) })}</script>`
}
const TYPE_AND_NAME = { "@type": "WebApplication", name: "Gridlings" }

// ---- the pages ----

const facts = (() => {
  const d = STARTERS.axolotl!, r = report(d)
  return { d, layers: r.layers, filaments: r.filaments.length, grams: Math.round(r.grams), changes: r.filament_changes, height: Math.round(r.size_mm[1]) }
})()

function startPage(b: Build, lang: Lang, { origin, accounts, terms, shop }: About): string {
  const x = TEXTS[lang], on = accounts !== "off", starting = (key: string, className: string, inside: string) => `<button type="button" class="${className}" data-start="${key}">${inside}</button>`
  const head = publicHead(b, { lang }, origin, x.title, x.description, preview(b, lang), x.pictureSays, ["home.ts", `../shared/lang/${lang}/app.ts`], (url, image) =>
    ({ ...TYPE_AND_NAME, url, description: x.description, inLanguage: lang, applicationCategory: "DesignApplication", operatingSystem: "Any", browserRequirements: "Requires JavaScript", image }))
  const both = `<div class="tools-row">${starting("empty", "primary", esc(x.startDrawing))}${starting("axolotl", "secondary", esc(x.change))}</div>`
  const step = (title: string, says: string, more = "", long = "") => `<div class="step${long}"><div class="words"><h2>${esc(title)}</h2><p>${esc(says)}</p>${more}</div></div>`
  const number = (what: string, n: string | number) => `<div><dt>${esc(what)}</dt><dd>${n}</dd></div>`
  const answer = (q: PublicTexts["faq"][number]) => inline(lang, (on ? picked(lang, q.answer, terms.anonymousHours) : q.without ?? picked(lang, q.answer, terms.anonymousHours))
    .replace(/\{(n|free|locked)\}/g, (_, k) => (k === "n" ? String(terms.anonymousHours) : sayIn(lang, ["days", { n: k === "free" ? terms.freeDays : terms.lockedDays }]))))
    // How long a mini stays is the question that a plan answers differently.
    + (shop?.sells && typeof q.answer !== "string" ? ` ${say(lang, "plans.noLimit")} <a href="/pricing">${say(lang, "plans.see")}</a>` : "")
  // For whoever is not signed in. The script of the page changes it for the others.
  const keeping = accounts === "on" ? say(lang, "home.noAccount", { n: terms.anonymousHours }) : accounts === "down" ? say(lang, "home.down") : ""
  // What it costs. Only what is on sale here is named, the cheapest one for storage.
  const { commercial } = shop?.prices ?? {}, [plan, ...others] = PLANS.filter((p) => p !== "commercial" && shop?.prices[p]), f = x.free
  const costs = (p: Plan) => `${euro(shop!.prices[p]!, lang)} ${sayIn(lang, [`per.${p}`])}`, put = (text: string, values: Record<string, string>) => esc(text.replace(/\{(\w+)\}/g, (_, k) => values[k]!))
  const storage = !shop?.sells ? "" : `<p class="storage">${[...(plan ? [esc(commercial ? f.storagePrivate : f.storage), put(f.gallery, { minis: String(terms.minis), free: sayIn(lang, ["days", { n: terms.freeDays }]), price: others.length ? f.from.replace("{price}", costs(plan)) : costs(plan) })] : []),
    ...(commercial ? [put(f.sell, { price: costs("commercial") })] : []), esc(f.eu)].join(" ")} <a href="/pricing">${esc(f.prices)}</a></p>`
  const free = `<section class="for-free" aria-labelledby="for-free-title"><h2 id="for-free-title">${esc(f.title)}</h2><p>${esc(f.says)}</p><p class="keeping">${keeping}</p>${storage}</section>`
  const main = `<header class="top"><p class="wordmark">Gridlings</p><div class="ways-in"><button type="button" class="link install" hidden>${esc(x.install)}</button><button type="button" class="link" id="open-file">${esc(x.file)}</button><nav class="account" aria-label="${say(lang, "home.accountNav")}">`
    + (accounts === "on" ? `<a href="/auth/github?back=${encodeURIComponent(addressOf({ lang }))}">${say(lang, "sign.in")}</a>` : "") + `</nav></div>${offers({ lang })}${noScript(lang)}</header>`
    + `<section class="film"><div class="scene3d" role="img" aria-label="${esc(x.film)}"><canvas></canvas><canvas class="solid"></canvas><noscript>${image(b, "starters/axolotl.webp", "")}</noscript></div><div class="steps-text">`
    + `<div class="step"><div class="words"><h1>${esc(x.heading[0])}<br> ${esc(x.heading[1])}</h1><p>${esc(x.lead)}</p>${both}</div></div>`
    + step(x.heights.title, x.heights.says, `<ul class="heights">${starterIn(lang, "axolotl").palette.map((s) => `<li style="--c:${s.hex};--h:${s.height}"><span>${esc(s.name)}</span><i></i><b>${say(lang, "mm", { n: s.height })}</b></li>`).join("")}</ul><p class="aside">${esc(x.heights.note)}</p>`)
    + step(x.lying.title, x.lying.says, `<dl class="numbers">${number(x.lying.layers, facts.layers)}${number(x.lying.filaments, facts.filaments)}${number(x.lying.weight, say(lang, "facts.weightValue", { n: facts.grams }))}${number(x.lying.changes, facts.changes)}</dl>`)
    + step(x.snap.title, x.snap.says, "", " long") + step(x.done.title.replace("{n}", String(facts.height)), x.done.says, both) + `</div></section>`
    + `<section class="with"><div><h2>${esc(x.company.title)}</h2><p>${esc(x.company.says)}</p><p>${esc(x.company.agents)}</p><code tabindex="0">claude mcp add --transport http gridlings ${esc(origin)}/mcp</code></div>`
    + `<div class="together"><canvas role="img" aria-label="${esc(x.company.picture)}"></canvas><button type="button" class="pause" hidden></button></div></section>`
    + `<section class="shelf" aria-labelledby="shelf-title"><h2 id="shelf-title">${esc(x.shelf)}</h2><div class="starters">`
    + Object.keys(STARTERS).filter((key) => key !== "empty").map((key) => starting(key, "starter", image(b, `starters/${key}.webp`, "", LAZY) + say(lang, `starter.${key}` as "starter.knight"))).join("")
    + starting("empty", "starter blank", `<span class="sheet"></span>${esc(x.empty)}`) + `</div></section><section class="past" id="past" aria-labelledby="past-title" hidden></section>`
    + `<section class="faq" aria-labelledby="faq-title"><h2 id="faq-title">${esc(x.questions)}</h2><div>${x.faq.map((q) => `<section><h3>${esc(q.ask)}</h3><p>${answer(q)}</p></section>`).join("")}</div></section>`
    + free + guideCards(lang, x.guides, GUIDES) + `<div class="end">${foot(lang, languageLinks({ lang }), shop)}</div>`
    + `<div class="notice"><p role="status" class="status"></p><button type="button" class="link">${say(lang, "close")}</button></div>`
  return frame(b, lang, head, main, ` class="start${lang === "en" ? " undecided" : ""}"`, ` data-page="start"`)
}
const guideCards = (lang: Lang, title: string, guides: readonly Guide[]) => `<section class="guides" aria-labelledby="guides-title"><h2 id="guides-title">${esc(title)}</h2><ul>${guides.map((g) =>
  `<li><a href="${addressOf({ lang, guide: g })}">${esc(TEXTS[lang].guide[g].heading)}</a><p>${esc(TEXTS[lang].guide[g].about)}</p></li>`).join("")}</ul></section>`

/** The file of a picture in a guide. Where the app can be seen in it, there is one per language. */
export const guidePicture = (lang: Lang, picture: Picture) => `guides/${picture === "parts" ? picture : `${picture}-${lang}`}.webp`

function guidePage(b: Build, lang: Lang, guide: Guide, { origin, shop }: About): string {
  const x = TEXTS[lang], g = x.guide[guide]
  // The first picture is often the largest thing on the first screen, so that one does not wait until somebody scrolls.
  const first = g.blocks.find((k) => "picture" in k)
  const block = (k: Block): string =>
    "h" in k ? `<h2>${inline(lang, k.h)}</h2>` : "p" in k ? `<p>${inline(lang, k.p, origin)}</p>` : "code" in k ? `<pre><code>${esc(k.code.replaceAll("{origin}", origin))}</code></pre>`
    : "list" in k ? `<ul class="points">${k.list.map((i) => `<li>${inline(lang, i)}</li>`).join("")}</ul>` : "steps" in k ? `<ol class="points">${k.steps.map((i) => `<li>${inline(lang, i)}</li>`).join("")}</ol>`
    : `<figure>${image(b, guidePicture(lang, k.picture), k.alt, k === first ? ` fetchpriority="high"` : LAZY)}<figcaption>${esc(k.says)}</figcaption></figure>`
  const head = publicHead(b, { lang, guide }, origin, g.title, g.description, pictureAt(b, `og/${guide}.jpg`), g.pictureSays, [], (url, image) =>
    ({ "@type": "TechArticle", headline: g.heading, description: g.description, inLanguage: lang, url, mainEntityOfPage: url, image, isPartOf: { ...TYPE_AND_NAME, url: origin + addressOf({ lang }) }, publisher: { "@type": "Organization", name: "Gridlings", url: origin + "/" } }))
  const start = `<p><a class="primary" href="${addressOf({ lang })}">${esc(x.startDrawing)}</a></p>`
  const main = offers({ lang, guide }) + `<header class="page-head">${wordmark(lang)}<h1>${esc(g.heading)}</h1></header>`
    + `<article class="text"><p class="lead">${inline(lang, g.lead)}</p>${start}${g.blocks.map(block).join("")}${start}</article>`
    + guideCards(lang, x.otherGuides, GUIDES.filter((o) => o !== guide))
    + foot(lang, `<a href="${addressOf({ lang })}">${say(lang, "link.start")}</a>${languageLinks({ lang, guide })}`, shop)
  return frame(b, lang, head, main, ` class="home page guide"`, ` data-page="guide"`)
}

// ---- for search engines and browsers ----

export const robots = (origin: string) => `User-agent: *\nDisallow: /api/\nDisallow: /auth/\nDisallow: /mcp\n\nSitemap: ${origin}/sitemap.xml\n`
export const sitemap = (origin: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${PLACES.map((at) =>
  `<url><loc>${esc(origin + addressOf(at))}</loc>${[...LANGS, "x-default" as const].map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${esc(origin + addressOf({ ...at, lang: l === "x-default" ? "en" : l }))}"/>`).join("")}</url>`).join("\n")}\n</urlset>\n`
/** One per language, so that the description is readable. They are all the same app. */
export const appManifest = (lang: Lang) => JSON.stringify({
  id: "/", start_url: "/", scope: "/", name: "Gridlings", short_name: "Gridlings", description: TEXTS[lang].description, lang, dir: "ltr", display: "standalone",
  theme_color: "#184a3e", background_color: "#1f5c4d", categories: ["graphics", "design"],
  icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" }, { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
})
