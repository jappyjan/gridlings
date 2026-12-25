// For the browser tests of the languages: opens pages as somebody of that language, and finds what is in English, cut off or on top of each other.
// SHOTS=<folder> also saves screenshots.
import assert from "node:assert/strict"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { chromium, type BrowserContext, type Page } from "playwright"
import { de } from "../shared/lang/de/app.ts"
import { en } from "../shared/lang/en/app.ts"
import { es } from "../shared/lang/es/app.ts"
import { fr } from "../shared/lang/fr/app.ts"
import { SHOP } from "../shared/lang/shop.ts"
import type { Lang, Plural } from "../shared/say.ts"

export type Texts = Record<string, string | Plural>
export const APP: Record<Lang, Texts> = { en, de, fr, es }, ALL: Record<Lang, Texts> = { en: { ...en, ...SHOP.en }, de: { ...de, ...SHOP.de }, fr: { ...fr, ...SHOP.fr }, es: { ...es, ...SHOP.es } }, HTML = { en: "en-GB", de: "de-DE", fr: "fr-FR", es: "es-ES" }
export const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] })
export const step = (t: string) => console.log("✔", t), wrong: string[] = []
export const until = async (what: string, f: () => Promise<unknown>) => { for (let i = 0; i < 800; i++) { if (await f().catch(() => false)) return; await new Promise((r) => setTimeout(r, 50)) } assert.fail(what) }
let visitor = 0
export const context = (lang: Lang, width = 1440, height = 900, more: object = {}) => browser.newContext({ locale: HTML[lang], viewport: { width, height }, extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${++visitor}` }, ...more })
export const page = async (c: BrowserContext, name = "Kim") => {
  const p = await c.newPage()
  p.setDefaultTimeout(180_000) // On busy computers: without a graphics card, the scene of the start page alone can take most of a minute.
  if (name) await p.addInitScript((n) => { if (!localStorage.getItem("gridlings.name")) localStorage.setItem("gridlings.name", JSON.stringify(n)) }, name)
  p.on("pageerror", (e) => wrong.push(e.message))
  return p
}

/** What a page in this language may not show: the English texts that are other ones in this language */
export const left = (lang: Lang) => Object.entries(ALL.en).flatMap(([k, v]) => (typeof v === "string" && !v.includes("{") && !v.includes("[") && v !== ALL[lang][k] && !Object.values(ALL[lang]).includes(v) ? [v] : []))
/** Looks at everything that is there now, also at what only screen readers say. */
export async function look(p: Page, lang: Lang, what: string) {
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
    const parts = [...document.querySelectorAll("button, a, select, label, summary")].filter((e) => shown(e) && !e.closest("[data-stand-in]") && e.getBoundingClientRect().width)
    for (const [i, a] of parts.entries()) for (const b of parts.slice(i + 1)) {
      if (a.parentElement !== b.parentElement || a.contains(b) || b.contains(a)) continue
      // A link may go on in the next line, so each of its lines counts by itself.
      if ([...a.getClientRects()].some((x) => [...b.getClientRects()].some((y) => Math.min(x.right, y.right) - Math.max(x.left, y.left) > 2 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 2))) cut.push(`on each other: ${name(a)} and ${name(b)}`)
    }
    if (document.documentElement.scrollWidth > innerWidth) cut.push(`scrolls sideways: ${document.documentElement.scrollWidth}`)
    return [...left.map((t) => `English: ${t}`), ...cut]
  }, { english: left(lang), lang })
  wrong.push(...found.map((f) => `${what} (${lang}, ${p.viewportSize()!.width}): ${f}`))
  if (process.env.SHOTS) { await mkdir(process.env.SHOTS, { recursive: true }); await p.screenshot({ path: join(process.env.SHOTS, `${what}-${lang}-${p.viewportSize()!.width}.png`), fullPage: /^(shop-[pcw]|checkout|card|account)/.test(what) }) }
}
export const say = (lang: Lang, key: keyof typeof en) => (APP[lang][key] as string)
