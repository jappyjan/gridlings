// Every text exists in every language, says the same things, and everybody reads their own.
import assert from "node:assert/strict"
import type { IncomingMessage } from "node:http"
import { readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { date, time } from "../server/letters.ts"
import { labelled, langOf, recognise } from "../server/words.ts"
import { TEXTS } from "../server/pages.ts"
import { LEGAL } from "./texts.ts"
import { de } from "../shared/lang/de/app.ts"
import { en } from "../shared/lang/en/app.ts"
import { es } from "../shared/lang/es/app.ts"
import { fr } from "../shared/lang/fr/app.ts"
import { GIVEN } from "../shared/names.ts"
import { english, format, heard, LANGS, sayIn, type Key, type Lang, type Plural, type Said } from "../shared/say.ts"
import { LETTERS, SHOP, TERMS_TEXTS } from "../shared/lang/shop.ts"
import { euro } from "../shared/plans.ts"
import { asText, terms } from "../shared/terms.ts"
import { report } from "../shared/solid.ts"
import { starterIn, STARTERS } from "../shared/starters.ts"
import { runTool, TOOLS, type Workspace } from "../shared/tools.ts"
import { sharedServer, startServer, tempDir, until, visitor } from "./harness.ts"

const APP: Record<Lang, Record<string, string | Plural>> = { en, de, fr, es }, OTHERS = LANGS.filter((l) => l !== "en")
/** What must be the same in all languages: placeholders, names of texts that are put in, code and where links lead */
const marks = (s: string) => [...s.matchAll(/\{[^}]+\}|\]\([\w-]+\)|`[^`]+`|\[/g)].map((m) => m[0]).sort().join(" ")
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
      if (lang === "de") assert.doesNotMatch(text, /\b(nach|seit|vor|von|den ersten|der ersten|innerhalb|mit) \{(days|free|locked)\}/i, `${what} de ${k}: a number of days is put in as "14 Tage", not "14 Tagen"`)
      if (lang === "fr") assert.doesNotMatch(text, / [?!;:»]|« |(\d|\{\w+\}) (minutes?|heures?|jours?|pouces?|pixels?|mm|g)\b|\d €/, `${what} fr ${k}: signs and units keep to their word or number`)
    }
    assert.deepEqual(left, [], `${what}: nothing is still English in ${lang}`)
  }
}

test("the texts of the app, the public pages and the legal pages are complete in every language", () => {
  compare("app", APP, /^(did\.none)$/)
  compare("public", TEXTS, /code$/)
  compare("legal", LEGAL, /^$/)
  compare("paid plans", SHOP, /^$/)
  compare("terms", TERMS_TEXTS, /^$/)
  compare("mails", LETTERS, /^$/)
})

test("the guides call every button by a name that it has", () => {
  const used = LANGS.flatMap((lang) => flat(TEXTS[lang]).flatMap(([at, text]) => [...text.matchAll(/\{=([^}]*)\}/g)].map((m) => [`${lang} ${at}`, m[1]!] as const)))
  assert.ok(used.length > 20)
  assert.deepEqual(used.filter(([, key]) => !(key in en)), [])
})

test("plurals have both forms, and numbers are written as in the language", () => {
  for (const lang of LANGS) for (const [k, v] of Object.entries(APP[lang])) assert.equal(typeof v, typeof (en as Record<string, unknown>)[k], `${lang} ${k}`)
  assert.equal(sayIn("de", ["mm", { n: 0.4 }]), "0,4\u00a0mm")
  assert.equal(sayIn("en", ["mm", { n: 0.4 }]), "0.4 mm")
})

test("the terms name every button as it is called, and are whole in every language", () => {
  for (const lang of LANGS) {
    const all = asText(terms({ operator: { name: "Anna Example", address: "Street 1, Town", contact: "anna@example.org" }, terms: { minis: 20, freeDays: 90, lockedDays: 30 } }, TERMS_TEXTS[lang], lang), lang)
    for (const name of [SHOP[lang]["order.button"], APP[lang]["link.cancel"], APP[lang]["link.withdraw"]]) assert.ok(all.toLowerCase().includes((name as string).toLowerCase()), `${lang}: ${name}`)
    assert.doesNotMatch(all, /\{\w+\}|undefined/, lang)
    for (const fact of ["Anna Example", "Street 1, Town", "anna@example.org"]) assert.ok(all.includes(fact), `${lang}: ${fact}`)
  }
})

test("prices are written as in the language", () => {
  assert.deepEqual(LANGS.map((l) => [euro(1000, l), euro(150, l)]).flat().map((p) => p.replace(/\s/g, "_")), ["€10", "€1.50", "10_€", "1,50_€", "10_€", "1,50_€", "10_€", "1,50_€"])
})

test("the first of a month has its ordinal in French, and only there", () => {
  const first = Date.UTC(2027, 0, 1, 12), eleventh = Date.UTC(2027, 0, 11, 12)
  assert.deepEqual([format("fr", "date", first), date(first, "fr"), format("fr", "date", eleventh), date(eleventh, "fr"), date(first, "de"), date(first, "es")], ["1er janvier 2027", "1er janvier 2027", "11 janvier 2027", "11 janvier 2027", "1. Januar 2027", "1 de enero de 2027"])
  assert.match(time(first, "fr"), /^1er janvier 2027/)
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
test("what the tools of agents write into the history is recognised too", async () => {
  const labels: string[] = [], doc = { now: starterIn("en", "knight") }
  const w = { doc: () => doc.now, rev: () => 1, people: () => [], entries: () => [], links: () => ({ edit: "" }), fileLink: () => "", report: async () => report(doc.now), warning: () => undefined,
    async edit(_: unknown, label: string) { labels.push(label) }, async undo() { return null }, async waitForOthers() { return false } } as unknown as Workspace
  const use = (name: string, args: object) => runTool(TOOLS.find((t) => t.name === name)!, w, args)
  await use("draw_rows", { rows: ["kk"] }); await use("draw_rows", { rows: ["kk"], clear_first: true, name: "Owl" })
  const at = { x: 1, y: 1, x2: 3, y2: 3, key: "k" }
  for (const shape of ["pixel", "line", "rect", "ellipse", "fill"]) await use("draw_shapes", { shapes: [{ shape, ...at }] })
  await use("draw_shapes", { shapes: [{ shape: "pixel", ...at }, { shape: "line", ...at }] })
  await use("set_colors", { colors: [{ key: "k", hex: "#123456" }] }); await use("set_mini", { name: "Owl" })
  assert.deepEqual(labels.map((l) => [l, recognise(l)?.[0]]).filter(([, key]) => !key), []); assert.equal(labels.length, 10)
})
test("a text from outside may be nested, but not for ever", () => {
  let said: unknown = ["did.pencil"]
  for (let i = 0; i < 9000; i++) said = ["own.free", { date: 1, days: { say: said } }]
  assert.equal(labelled(said).label, "Edited")
  assert.deepEqual(heard(["account.terms", { free: { say: ["days", { n: 3 }] }, locked: "x" }])?.[0], "account.terms")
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
  const path = join(data, id + ".json"), old = JSON.parse(await readFile(path, "utf8"))
  // As the version before wrote it: only the English label
  assert.ok(JSON.stringify(old).includes('"say"'), "it is stored with a code now")
  await writeFile(path, JSON.stringify(old, (k, v) => (k === "say" ? undefined : v)))
  const s = await startServer({}, { data })
  try {
    const again = await s.join(id), [entry] = again.of("welcome")[0]!.entries
    assert.equal(sayIn("es", entry!.say!), es["did.pencil"])
    again.send({ t: "undo", entry: entry!.id, undone: true, mid: "u" })
    await until("it is undone", () => again.of("edit").some((m) => m.entry.undone))
  } finally { await s.stop(); await rm(data, { recursive: true, force: true }) }
})
