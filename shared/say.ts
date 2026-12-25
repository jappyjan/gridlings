// Texts by their code, in the language of whoever reads them. Between server, page and stored history only the code
// travels, so two people in one mini can each read it in their own language. The texts are in shared/lang.
import type { en as app } from "./lang/en/app.ts"
import type { en as shop } from "./lang/en/shop.ts"

export const LANGS = ["en", "de", "fr", "es"] as const
export type Lang = (typeof LANGS)[number]
export const isLang = (v: unknown): v is Lang => LANGS.includes(v as Lang)
/** Every language by its own name */
export const LANGUAGES: Record<Lang, string> = { en: "English", de: "Deutsch", fr: "Français", es: "Español" }

/** The cookie that a page sets when somebody chooses a language. Only a language is ever read from it. */
export const LANGUAGE_COOKIE = "gridlings-lang"

export type Plural = { readonly one: string; readonly other: string }
type English = typeof app & typeof shop
export type Key = keyof English
type Same<E> = { readonly [K in keyof E]: E[K] extends string ? string : Plural }
/** A language has every text, and a number where English has one. */
export type Texts = Same<typeof app>
/** The texts about paid plans are apart: only few pages need them, see fetchShopTexts() in web/language.ts. */
export type ShopTexts = Same<typeof shop>

/** The {placeholders} of a text */
export type Names<S> = S extends `${string}{${infer V}}${infer Rest}` ? V | Names<Rest> : S extends Plural ? Names<S["one"] | S["other"]> : never
/** What can stand in for a {placeholder}: a day is written out in the language, `say` is a text of its own. */
export type Value = string | number | { date: number } | { say: Said }
/** A code, and what goes into its placeholders */
export type Said = { [K in Key]: [Names<English[K]>] extends [never] ? readonly [K] : readonly [K, { readonly [N in Names<English[K]>]: Value }] }[Key]
/** Something to tell a person. A plain string comes from somewhere that knows no code for it, and is shown as it is. */
export type Reason = Said | string

const books: Partial<Record<Lang, Partial<Texts & ShopTexts>>> = {}
let here: Lang = "en"
export const learn = (lang: Lang, texts: Texts | ShopTexts) => { books[lang] = { ...books[lang], ...texts } }
export const knows = (lang: Lang) => !!books[lang]
/** The language of this page. The server has none: what it says without being asked for one is English. */
export const speak = (lang: Lang) => { here = lang }
export const spoken = () => here

const PAGE = "document" in globalThis
const formats = new Map<string, Intl.DateTimeFormat>()
export function format(lang: Lang, kind: "date" | "time" | "short", at: number) {
  const key = lang + kind
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat(lang, {
    ...(kind === "date" ? { day: "numeric", month: "long", year: "numeric" } : kind === "time" ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : { day: "numeric", month: "short" }),
    ...(!PAGE && { timeZone: "UTC" }),
  }))
  return first(lang, formats.get(key)!.format(at))
}
/** French has an ordinal for the first of a month only, and Intl does not know it. */
export const first = (lang: Lang, date: string) => (lang === "fr" ? date.replace(/^1 (?=\p{L})/u, "1er ") : date)
/** As people write it: 0.4 in English, 0,4 in the others. Files always keep the point. */
export const decimal = (n: number | string, lang = here) => (lang === "en" ? String(n) : String(n).replace(".", ","))

const rules: Partial<Record<Lang, Intl.PluralRules>> = {}
/** The text before anything is put in */
export function template(lang: Lang, key: Key, n?: unknown): string {
  const text = books[lang]?.[key]
  if (text === undefined) return key
  return typeof text === "string" ? text : text[(rules[lang] ??= new Intl.PluralRules(lang)).select(Number(n)) === "one" ? "one" : "other"]
}
/** What stands in for a placeholder, as text. A page uses the time of its reader; the server does not know it and says which one it uses. */
export function valueText(v: Value | undefined, lang: Lang): string {
  if (typeof v === "string") return v
  if (typeof v === "number") return decimal(v, lang)
  if (v && "date" in v) return format(lang, "date", v.date) + (PAGE ? "" : " (UTC)")
  return v && "say" in v ? sayIn(lang, v.say) : ""
}
export const fill = (text: string, values: Readonly<Record<string, Value>>, lang: Lang) => text.replace(/\{(\w+)\}/g, (_, name) => valueText(values[name], lang))
export function sayIn(lang: Lang, [key, vars]: Said): string {
  const all = (vars ?? {}) as Record<string, Value>
  return fill(template(lang, key, all.n), all, lang)
}
export const t = (...said: Said) => sayIn(here, said)
export const tell = (why: Reason) => (typeof why === "string" ? why : sayIn(here, why))
/** For agents, whatever language the people around them use. A page has to learn it first. */
export const english = (why: Reason) => (typeof why === "string" ? why : sayIn("en", why))

/** From outside: only what this side has a text for, so that nothing strange is shown. `deep`: our own texts have one in another at most. */
export function heard(v: unknown, deep = 3): Said | undefined {
  if (!deep || !Array.isArray(v) || typeof v[0] !== "string" || !Object.hasOwn(books[here] ?? {}, v[0])) return
  const vars = v[1] === undefined ? {} : v[1]
  if (!vars || typeof vars !== "object") return
  const fine = (x: any): boolean => typeof x === "string" || typeof x === "number" || (!!x && typeof x === "object" && (typeof x.date === "number" ? Number.isFinite(x.date) : !!heard(x.say, deep - 1)))
  return Object.values(vars).every(fine) ? (v as unknown as Said) : undefined
}
