// Which language this page is in, and how somebody changes it. A page loads the texts of its own language only.
import { placeOf } from "../shared/places.ts"
import { isLang, knows, LANGS, LANGUAGES, learn, speak, spoken, t, type Lang, type Texts } from "../shared/say.ts"
import { el, read, write } from "./dom.ts"

const TEXTS: Record<Lang, () => Promise<Texts>> = {
  en: () => import("../shared/lang/en/app.ts").then((m) => m.en),
  de: () => import("../shared/lang/de/app.ts").then((m) => m.de),
  fr: () => import("../shared/lang/fr/app.ts").then((m) => m.fr),
  es: () => import("../shared/lang/es/app.ts").then((m) => m.es),
}
/** English is also what agents get, whatever language the page is in. */
export async function fetchTexts(lang: Lang) { if (!knows(lang)) learn(lang, await TEXTS[lang]()) }

const KEY = "gridlings.lang", FROM = "gridlings.from"
const chosen = (): Lang | null => { const v = read<unknown>(KEY, null); return isLang(v) ? v : null }
const cameFrom = (): Lang | null => { try { const v = sessionStorage.getItem(FROM); return isLang(v) ? v : null } catch { return null } }
const browsers = (): Lang | undefined => navigator.languages.map((l) => l.slice(0, 2).toLowerCase()).find(isLang)
/** What somebody chose, else the language of the public page they came from, else what their browser prefers of what there is. */
export const preferred = (): Lang => chosen() ?? cameFrom() ?? browsers() ?? "en"
/** The browser keeps it for the pages, the cookie tells the server for the few pages it writes in the language of a person. */
export function choose(lang: Lang) {
  write(KEY, lang)
  document.cookie = `gridlings-lang=${lang}; path=/; max-age=31536000; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`
}

/** Before anything is shown. A public page is in the language of its address, a page that the server wrote in that of the server. */
export async function settle() {
  const place = placeOf(location.pathname), written = document.getElementById("app")?.dataset.written
  if (place) try { sessionStorage.setItem(FROM, place.lang) } catch { /* private mode */ }
  const lang = place?.lang ?? (isLang(written) ? written : preferred())
  document.documentElement.lang = lang
  speak(lang)
  // Without a connection only the languages used before are there.
  await fetchTexts(lang).catch(async (e) => {
    for (const other of LANGS) if (await fetchTexts(other).then(() => true, () => false)) { document.documentElement.lang = other; return speak(other) }
    throw e
  })
}

/** A drawing sets `ready`: the page may go away only once everything is sent. */
export const leaving: { ready: () => boolean; waits: (go: () => void) => void } = { ready: () => true, waits: (go) => go() }

/** On every page that is not a public one: the address stays, and the page opens again in the other language. */
export function languageChoice() {
  const said = el("span", { role: "status", className: "language-said" })
  const select = el("select", { "aria-label": t("language"), onchange: async () => {
    const lang = select.value as Lang
    said.textContent = ""
    if (!(await fetchTexts(lang).then(() => true, () => false))) { select.value = spoken(); said.textContent = t("language.offline"); return }
    choose(lang)
    if (leaving.ready()) return location.reload()
    said.textContent = t("language.waits")
    leaving.waits(() => location.reload())
  } }, ...LANGS.map((l) => el("option", { value: l, lang: l }, LANGUAGES[l])))
  select.value = spoken()
  return el("span", { className: "language" }, select, said)
}
