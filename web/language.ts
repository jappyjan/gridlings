// Which language this page is in, and how somebody changes it. A page loads the texts of its own language only.
import { placeOf } from "../shared/places.ts"
import { isLang, knows, LANGS, LANGUAGE_COOKIE, LANGUAGES, learn, speak, spoken, t, type Lang, type ShopTexts, type Texts } from "../shared/say.ts"
import { el, read, write } from "./dom.ts"
import { reachable } from "./reach.ts"

const TEXTS: Record<Lang, () => Promise<Texts>> = {
  en: () => import("../shared/lang/en/app.ts").then((m) => m.en),
  de: () => import("../shared/lang/de/app.ts").then((m) => m.de),
  fr: () => import("../shared/lang/fr/app.ts").then((m) => m.fr),
  es: () => import("../shared/lang/es/app.ts").then((m) => m.es),
}
/** English is also what agents get, whatever language the page is in. */
export async function fetchTexts(lang: Lang) { if (!knows(lang)) learn(lang, await TEXTS[lang]()) }
const SHOP: Record<Lang, () => Promise<ShopTexts>> = {
  en: () => import("../shared/lang/en/shop.ts").then((m) => m.en),
  de: () => import("../shared/lang/de/shop.ts").then((m) => m.de),
  fr: () => import("../shared/lang/fr/shop.ts").then((m) => m.fr),
  es: () => import("../shared/lang/es/shop.ts").then((m) => m.es),
}
/** Only pages about paid plans need these, and only they load them. */
export async function fetchShopTexts() { const lang = spoken(); learn(lang, await SHOP[lang]()) }

const KEY = "gridlings.lang", FROM = "gridlings.from", BACK = "gridlings.choice"
const chosen = (): Lang | null => { const v = read<unknown>(KEY, null); return isLang(v) ? v : null }
export const hasChosen = () => !!chosen()
const cameFrom = (): Lang | null => { try { const v = sessionStorage.getItem(FROM); return isLang(v) ? v : null } catch { return null } }
const browsers = (): Lang | undefined => navigator.languages.map((l) => l.slice(0, 2).toLowerCase()).find(isLang)
/** What somebody chose, else the language of the public page they came from, else what their browser prefers of what there is. */
export const preferred = (): Lang => chosen() ?? cameFrom() ?? browsers() ?? "en"
/** The browser keeps it for the pages, the cookie tells the server for the few pages it writes in the language of a person. */
export function choose(lang: Lang) {
  write(KEY, lang)
  document.cookie = `${LANGUAGE_COOKIE}=${lang}; path=/; max-age=31536000; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`
}

/** Before anything is shown. A public page is in the language of its address, any other that the server wrote in that of the server.
 * A guide is only read, so it does without the texts of the app. */
export async function settle() {
  const place = placeOf(location.pathname), written = document.getElementById("app")?.dataset.page
  if (place) try { sessionStorage.setItem(FROM, place.lang) } catch { /* private mode */ }
  const lang = place?.lang ?? (written ? (document.documentElement.lang as Lang) : preferred())
  document.documentElement.lang = lang
  speak(lang)
  if (written === "guide") return
  // Without a connection only the languages used before are there.
  await fetchTexts(lang).catch(async (e) => {
    for (const other of [browsers() ?? "en", ...LANGS]) if (await fetchTexts(other).then(() => true, () => false)) { document.documentElement.lang = other; return speak(other) }
    throw e
  })
}

/** A drawing sets `ready`: the page may go away only once everything is sent. */
export const leaving: { ready: () => boolean; waits: (go: () => void) => void; /** A form: what was typed is put aside for the page that opens next. */ keeps?: () => void } = { ready: () => true, waits: (go) => go() }

// Read once, when the page opens: a page that is about to open again must not use up what it has just left for the next one.
let back = false
try { back = !!sessionStorage.getItem(BACK); sessionStorage.removeItem(BACK) } catch { /* private mode */ }

/** Opens this page again. Whoever has just used the choice is back at it then, and can go on with the keyboard. */
function again() {
  leaving.keeps?.()
  try { sessionStorage.setItem(BACK, "1") } catch { /* private mode */ }
  location.reload()
}

/** On every page that is not a public one: the address stays, and the page opens again in the other language. */
export function languageChoice() {
  const said = el("span", { role: "status", className: "language-said" })
  const select = el("select", { "aria-label": t("language"), onchange: async () => {
    const lang = select.value as Lang
    said.textContent = ""
    // After an update the server has these texts under another name, which the page finds when it opens again.
    if (!(await fetchTexts(lang).then(() => true, () => false)) && !(await reachable())) { select.value = spoken(); said.textContent = t("language.offline"); return }
    choose(lang)
    if (leaving.ready()) return again()
    said.textContent = t("language.waits")
    leaving.waits(again)
  } }, ...LANGS.map((l) => el("option", { value: l, lang: l }, LANGUAGES[l])))
  select.value = spoken()
  requestAnimationFrame(() => {
    if (!select.isConnected) return
    if (back) { back = false; select.focus() }
  })
  return el("span", { className: "language" }, select, said)
}

/** On pages that the server wrote: a link to another language is a choice, and one of them may offer the language that somebody chose before, or that the browser prefers. */
export function greet() {
  const wanted = chosen() ?? browsers(), list = document.querySelector(".languages"), said = el("span", { role: "status", className: "language-said" })
  list?.append(said)
  for (const a of document.querySelectorAll<HTMLAnchorElement>(".languages a, a.offer")) a.addEventListener("click", (e) => {
    const lang = a.hreflang as Lang, bar = document.querySelector(".offline-bar")
    if (!bar?.textContent || e.ctrlKey || e.metaKey || e.shiftKey) return choose(lang)
    // Without a connection only the languages used before are there. Another one would lead to a page without the copies.
    e.preventDefault()
    said.textContent = ""
    void (async () => {
      const here = await caches.match(a.pathname, { ignoreVary: true }).catch(() => undefined)
      // Said where the person is: the bar at the top may be far out of sight from the links at the end of the page.
      if (!here && !(await reachable())) return void ((list?.contains(a) ? said : bar).textContent = t("language.offline"))
      choose(lang)
      location.href = a.href
    })()
  })
  if (wanted) document.querySelector(`a.offer[hreflang="${wanted}"]`)?.removeAttribute("hidden")
}
