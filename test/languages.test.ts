// Every text exists in every language, says the same things, and everybody reads their own.
import assert from "node:assert/strict"
import type { IncomingMessage } from "node:http"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { langOf, recognise } from "../server/words.ts"
import { TEXTS } from "../server/pages.ts"
import { LEGAL } from "./texts.ts"
import { de } from "../shared/lang/de/app.ts"
import { en } from "../shared/lang/en/app.ts"
import { es } from "../shared/lang/es/app.ts"
import { fr } from "../shared/lang/fr/app.ts"
import { GIVEN } from "../shared/names.ts"
import { english, LANGS, sayIn, type Key, type Lang, type Plural, type Said } from "../shared/say.ts"
import { starterIn, STARTERS } from "../shared/starters.ts"
import { sharedServer, startServer, tempDir, until, visitor } from "./harness.ts"

const APP: Record<Lang, Record<string, string | Plural>> = { en, de, fr, es }, OTHERS = LANGS.filter((l) => l !== "en")
/** What must be the same in all languages: placeholders, names of texts that are put in, code and where links lead */
const marks = (s: string) => [...s.matchAll(/\{[^}]+\}|\]\([\w-]+\)|`[^`]+`/g)].map((m) => m[0]).sort().join(" ")
/** All texts of a tree, by where they stand. Of a pair for one and several, both must fit. */
function flat(v: unknown, at = ""): [string, string][] {
  if (typeof v === "string") return [[at, v]]
  return Object.entries(v as object).flatMap(([k, w]) => flat(w, at ? `${at}.${k}` : k))
}
/** The same shape and marks everywhere, nothing empty, and nothing left in English. */
function compare(what: string, all: Record<Lang, unknown>, same: RegExp) {
  const base = new Map(flat(all.en))
  for (const lang of OTHERS) {
    const mine = new Map(flat(all[lang])), left: string[] = []
    assert.deepEqual([...mine.keys()].sort(), [...base.keys()].sort(), `${what}: the same entries in ${lang}`)
    for (const [k, text] of mine) {
      const e = base.get(k)!
      assert.ok(text.trim(), `${what} ${lang} ${k} is not empty`)
      assert.equal(marks(text), marks(e), `${what} ${lang} ${k} has the same placeholders`)
      if (text === e && /[a-z]{3}.* .*[a-z]{3}/.test(text.replace(/\{\w+\}|Bambu Studio|OrcaSlicer/g, "")) && !same.test(k)) left.push(k)
      if (lang === "fr") assert.doesNotMatch(text, / [?!;:»]|« /, `${what} fr ${k}: signs keep to their word`)
    }
    assert.deepEqual(left, [], `${what}: nothing is still English in ${lang}`)
  }
}

test("the texts of the app, the public pages and the legal pages are complete in every language", () => {
  compare("app", APP, /^(did\.none)$/)
  compare("public", TEXTS, /code$/)
  compare("legal", LEGAL, /^$/)
})

test("plurals have both forms, and numbers are written as in the language", () => {
  for (const lang of LANGS) for (const [k, v] of Object.entries(APP[lang])) assert.equal(typeof v, typeof (en as Record<string, unknown>)[k], `${lang} ${k}`)
  assert.equal(sayIn("de", ["mm", { n: 0.4 }]), "0,4\u00a0mm")
  assert.equal(sayIn("en", ["mm", { n: 0.4 }]), "0.4 mm")
})

test("a starter has its names in every language, and is the same drawing", () => {
  for (const key of Object.keys(STARTERS)) for (const lang of LANGS) {
    const d = starterIn(lang, key), own = STARTERS[key]!
    assert.ok(![d.name, ...d.palette.map((s) => s.name)].some((n) => !n || /^(starter|dye)\./.test(n)), `${lang} ${key}`)
    assert.deepEqual({ ...d, name: "", palette: d.palette.map((s) => ({ ...s, name: "" })) }, { ...own, name: "", palette: own.palette.map((s) => ({ ...s, name: "" })) })
  }
  assert.deepEqual(starterIn("en", "axolotl"), STARTERS.axolotl)
})

test("nobody can choose a name that the program gives, in any language", () => {
  for (const lang of LANGS) for (const k of ["name.author", "name.guest"] as const) assert.ok(GIVEN.includes((APP[lang][k] as string).toLowerCase()), `${lang} ${k}`)
})

test("the server takes the language from the choice, then the public page, then the browser", () => {
  const ask = (headers: Record<string, string>) => langOf({ headers: { host: "x.test", ...headers } } as unknown as IncomingMessage)
  const all = { cookie: "a=b; gridlings-lang=es", referer: "https://x.test/fr/guides/draw-with-ai-agents", "accept-language": "de-DE,de;q=0.9" }
  assert.equal(ask(all), "es")
  assert.equal(ask({ ...all, cookie: "gridlings-lang=xx" }), "fr")
  assert.equal(ask({ ...all, cookie: "", referer: "https://other.test/fr" }), "de")
  assert.equal(ask({ ...all, cookie: "", referer: "https://x.test/m/abc" }), "de")
  assert.equal(ask({ "accept-language": "it,pt;q=0.9,fr;q=0.5,es;q=0.8" }), "es")
  assert.equal(ask({ "accept-language": "it" }), "en")
  assert.equal(ask({}), "en")
})

test("every line the program writes into the history is recognised again", () => {
  for (const [key, text] of Object.entries(en).filter(([k]) => k.startsWith("did.") && k !== "did.restored") as [Key, string][]) {
    const vars = Object.fromEntries([...text.matchAll(/\{(\w+)\}/g)].map((m) => [m[1], /^[nwh]$/.test(m[1]!) ? 12 : "Old Gold"])), said = [key, ...(Object.keys(vars).length ? [vars] : [])] as unknown as Said
    assert.equal(recognise(english(said))?.[0], key)
    assert.equal(english(recognise(english(said)) ?? ""), english(said), key)
  }
  assert.equal(recognise("Gave the dragon a hat"), undefined)
})

const s = sharedServer()
test("two people read the same history and refusals in their own language, and agents get English", async () => {
  const id = await s.create("knight", visitor()), anna = await s.join(id, "Anna", visitor()), ben = await s.join(id, "Ben", visitor())
  anna.send({ t: "edit", mid: "a", ops: [{ t: "px", cells: [[0, 0, "k"]] }], say: ["did.pencil"] })
  await until("the line", () => ben.of("edit").length)
  const { entry } = ben.of("edit")[0]!
  assert.equal(sayIn("de", entry.say!), de["did.pencil"])
  assert.equal(sayIn("fr", entry.say!), fr["did.pencil"])
  ben.send({ t: "undo", entry: 999, undone: true, mid: "b" })
  await until("the refusal", () => ben.of("refused").length)
  const no = ben.of("refused")[0]! as { reason: string; say?: Said }
  assert.ok(no.say && sayIn("es", no.say) !== no.reason && english(no.say) === no.reason)
  // Whatever the people use, agents read English.
  const mini = await s.tool("get_mini", { mini: `${s.url}/m/${id}` }, { ...visitor(), "accept-language": "de", cookie: "gridlings-lang=de" })
  assert.equal(mini.name, "Knight")
  assert.match(JSON.stringify(mini), /Black/)
  const wrong = await s.tool("draw_rows", { mini: id, rows: ["zz"] }, { ...visitor(), "accept-language": "de" })
  assert.match(wrong.error, /[a-z]+ .*(colour|key)/i)
})

test("a drawing from before there were codes opens, is read in every language, and can be undone", async () => {
  const data = await tempDir(), first = await startServer({}, { data })
  const id = await first.create("knight"), anna = await first.join(id)
  anna.send({ t: "edit", mid: "a", ops: [{ t: "px", cells: [[0, 0, "k"]] }], say: ["did.pencil"] })
  await until("the line", () => anna.of("edit").length)
  await first.stop()
  const path = join(data, id + ".json"), old = JSON.parse(await readFile(path, "utf8")), lines: any[] = Object.values(old).flat().filter((e: any) => e?.say || e?.entry?.say)
  // As the version before wrote it: only the English label
  assert.ok(JSON.stringify(old).includes('"say"') && lines, "it is stored with a code now")
  await writeFile(path, JSON.stringify(old, (k, v) => (k === "say" ? undefined : v)))
  const s = await startServer({}, { data })
  try {
    const again = await s.join(id), [entry] = again.of("welcome")[0]!.entries
    assert.equal(sayIn("es", entry!.say!), es["did.pencil"])
    again.send({ t: "undo", entry: entry!.id, undone: true, mid: "u" })
    await until("it is undone", () => again.of("edit").some((m) => m.entry.undone))
  } finally { await s.stop() }
})
