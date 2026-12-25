// The server knows every language: for the pages it writes itself, and to tell what a line of the history means.
import type { IncomingMessage } from "node:http"
import { BadEdit, shorten } from "../shared/doc.ts"
import { de } from "../shared/lang/de/app.ts"
import { en } from "../shared/lang/en/app.ts"
import { es } from "../shared/lang/es/app.ts"
import { fr } from "../shared/lang/fr/app.ts"
import { SHOP } from "../shared/lang/shop.ts"
import { placeOf } from "../shared/places.ts"
import type { Entry, Told } from "../shared/protocol.ts"
import { english, heard, isLang, LANGUAGE_COOKIE, learn, type Key, type Lang, type Reason, type Said, type Value } from "../shared/say.ts"

for (const [lang, texts] of Object.entries({ en, de, fr, es })) learn(lang as Lang, texts)
for (const [lang, texts] of Object.entries(SHOP)) learn(lang as Lang, texts)

/** What somebody chose, else the language of the public page they came from, else what their browser prefers of what there is.
 * `here`: the language of the address, for a page that is not there. */
export function langOf(req: IncomingMessage, here?: unknown): Lang {
  const chosen = new RegExp(`(?:^|;)\\s*${LANGUAGE_COOKIE}=(\\w\\w)(?:;|$)`).exec(req.headers.cookie ?? "")?.[1]
  if (isLang(chosen)) return chosen
  if (isLang(here)) return here
  const from = URL.parse(req.headers.referer ?? ""), page = from && from.host === (req.headers["x-forwarded-host"] ?? req.headers.host) ? placeOf(from.pathname) : null
  if (page) return page.lang
  const wanted = (req.headers["accept-language"] ?? "").slice(0, 500).split(",").map((part) => {
    const [tag = "", q] = part.trim().split(/\s*;\s*q=/i)
    return { lang: tag.slice(0, 2).toLowerCase(), q: q === undefined ? 1 : Number(q) || 0 }
  })
  return (wanted.filter((w) => w.q > 0).sort((a, b) => b.q - a.q).find((w) => isLang(w.lang))?.lang as Lang) ?? "en"
}

/** A reason on its way to a page */
export const told = (why: Reason): Told => ({ reason: english(why), ...(typeof why !== "string" && { say: why }) })
/** The same as the body of an answer */
export const refusal = (e: BadEdit) => { const { reason, say } = told(e.why); return { error: reason, ...(say && { say }) } }

// ---- lines of the history ----

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
/** Every label the program makes, those with a name in them last and longer texts first, so that neither "Drew a line" nor
 * "Drew 8 × 8 pixels" is taken for a drawing with such a name. */
const LABELS = Object.entries(en).filter(([key]) => key.startsWith("did.") && key !== "did.restored").map(([key, text]) => {
  const parts = (text as string).split(/\{(\w+)\}/), names = parts.filter((_, i) => i % 2)
  return { key: key as Key, names, free: names.filter((n) => !/^[nwh]$/.test(n)).length, fixed: parts.filter((_, i) => i % 2 === 0).join("").length, like: new RegExp(`^${parts.map((p, i) => (i % 2 ? (/^[nwh]$/.test(p) ? "(\\d+)" : "(.+)") : escaped(p))).join("")}$`, "s") }
}).sort((a, b) => a.free - b.free || b.fixed - a.fixed)
/** The code for an English label, from before there were codes, from an agent or from a page that was opened before an update. */
export function recognise(label: string): Said | undefined {
  for (const { key, names, like } of LABELS) {
    const m = like.exec(label)
    if (m) return (names.length ? [key, Object.fromEntries(names.map((n, i) => [n, /^[nwh]$/.test(n) ? Number(m[i + 1]) : m[i + 1]!]))] : [key]) as unknown as Said
  }
}
const cleanLabel = (v: unknown) => (typeof v === "string" ? v.slice(0, 1000).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 80) : "")
/** How a change is kept: only codes for the history, and nothing in them but short names and numbers. */
export function labelled(what: unknown): Pick<Entry, "label" | "say"> {
  const say = heard(what), known = LABELS.find((l) => l.key === say?.[0])
  if (!say || !known) {
    const text = cleanLabel(what) || "Edited", meant = recognise(text)
    return { label: text, ...(meant && { say: meant }) }
  }
  const vars = (say[1] ?? {}) as Record<string, Value>, kept: Record<string, Value> = {}
  for (const n of known.names) kept[n] = typeof vars[n] === "number" ? vars[n] : shorten(typeof vars[n] === "string" ? vars[n] : "", 60)
  const said = (known.names.length ? [known.key, kept] : [known.key]) as unknown as Said
  return { label: cleanLabel(english(said)), say: said }
}
