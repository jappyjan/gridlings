// Everybody who comes through a link says a name, its author does not have to, and only the author sees who is looking.
import assert from "node:assert/strict"
import { readdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { chosenName, plain } from "../shared/names.ts"
import { CLOSED } from "../shared/protocol.ts"
import { secretOf, sharedServer, sleep, startServer, until, visitor, type Client, type TestServer } from "./harness.ts"
import { Browser, withServer } from "./visit.ts"

const off = sharedServer() // without accounts
const BLANK = [undefined, null, "", "   ", "\t\n", "\u200b", "\u3164\u2800", "(2)", " (7)\u200b", "\u200b".repeat(24) + "Anna", 7, ["Anna"], { a: 1 }, "Guest", " guest ", "\uff27uest (3)", "Author", "AUTHOR (2)", "Au\u200bthor"]
const said = (c: Client, t: string): any[] => c.heard.filter((m) => (m.t as string) === t)
/** Says hello and waits for whatever comes. */
async function hello(s: TestServer, link: string, message: object, headers: Record<string, string> = visitor()) {
  const c = s.open(link, headers)
  await until("the connection opens", () => c.ws.readyState === 1)
  c.send({ t: "hello", ...message })
  await until("an answer", () => c.closed || said(c, "welcome").length || said(c, "show").length)
  return c
}
const start = async (s: TestServer) => (await (await fetch(s.url + "/api/minis", { method: "POST", headers: visitor() })).json()) as { id: string; keep?: string; starter?: string }
const welcome = (c: Client) => c.of("welcome")[0]!
const lookers = (c: Client): string[] => (said(c, "watchers").at(-1)?.names ?? welcome(c).watchers ?? []).toSorted()

test("without a name nobody gets in, through either link", async () => {
  assert.equal(chosenName("  Anna (2) "), "Anna"); assert.equal(chosenName("\ud83e\udd89"), "\ud83e\udd89")
  // Hostile names cost no more than others.
  const slow = "(\u200b\u200b".repeat(7) + "(xX", from = performance.now(); for (let i = 0; i < 500; i++) plain(slow); assert.ok(performance.now() - from < 200)
  const { id } = await start(off), anna = await off.join(id), view = welcome(anna).view!
  for (const link of [id, view]) for (const name of BLANK) {
    const c = off.open(link, visitor())
    await until("the connection opens", () => c.ws.readyState === 1)
    // Neither a second try on the same connection nor anything else helps, and claiming to be the author does not either.
    c.send({ t: "hello", secret: secretOf("Eve"), name, started: ["x".repeat(43), secretOf("Anna"), null, id], author: true }, { t: "hello", name: "Eve" }, { t: "edit", mid: "m", ops: [{ t: "px", cells: [[0, 0, "r"]] }], label: "Dot" })
    await until("turned away", () => c.closed)
    assert.equal(c.closed!.code, CLOSED.nameless, JSON.stringify(name)); assert.deepEqual(c.heard, [{ t: "closing", say: ["live.nameless"] }], "and told nothing but why")
  }
  // A page from before, which cannot ask
  assert.equal((await hello(off, id, { id: "old", name: "Guest" })).closed?.code, CLOSED.nameless)
  await sleep(100)
  assert.equal((await off.join(id, "Ben")).of("welcome")[0]!.rev, 1)
  assert.deepEqual(anna.of("people").at(-1)!.people.map((p) => p.name), ["Anna", "Ben"]); assert.ok(anna.of("here").every((m) => !m.watching))
  // Later on a name can be changed, not taken away
  anna.send({ t: "hello", name: " " }); await until("refused", () => anna.of("refused").length === 1)
  anna.send({ t: "hello", name: "Annika" }); await until("renamed", () => anna.of("people").at(-1)!.people.some((p) => p.name === "Annika"))
})

test("whoever started a mini needs no name, is called Author, and alone sees who is looking", async () => {
  const { id, keep, starter } = await start(off)
  assert.ok(starter && !keep)
  const author = await hello(off, id, { secret: secretOf("a"), started: ["wrong", starter] }), view = welcome(author).view!
  assert.equal(welcome(author).you.name, "Author"); assert.deepEqual(welcome(author).watchers, [])
  const ben = await off.join(id, "Ben", visitor())
  assert.ok(!("watchers" in welcome(ben))); assert.deepEqual(welcome(ben).people.map((p) => p.name).sort(), ["Author", "Ben"])
  const vera = await hello(off, view, { name: "Vera" }), theo = await hello(off, view, { name: "Theo" }), second = await hello(off, view, { name: "Theo" })
  await until("the names", () => lookers(author).join() === "Theo,Theo,Vera")
  assert.deepEqual([vera, theo].map((c) => said(c, "show")[0].author), [undefined, undefined])
  // Pages that have not said a name yet do not count.
  const silent = off.open(view, visitor()); await until("it is open", () => silent.ws.readyState === 1)
  const fourth = await hello(off, view, { name: "Uma" }); await until("four with a name", () => ben.of("here").at(-1)?.watching === 4)
  silent.ws.close(); fourth.ws.close(); await until("three again", () => ben.of("here").at(-1)?.watching === 3)
  const heres = ben.of("here").length
  // Renamed, which changes no number
  vera.send({ t: "hello", name: "Verena" }, { t: "hello", name: "" }); await until("the new name", () => lookers(author).join() === "Theo,Theo,Verena")
  assert.equal(said(vera, "refused").length, 1); assert.equal(ben.of("here").length, heres, "so nobody else is told anything")
  second.ws.close(); await until("one left", () => lookers(author).join() === "Theo,Verena")
  // The author's second tab, and the author behind the view-only link
  const tab = await hello(off, id, { secret: secretOf("a"), started: [starter] })
  assert.deepEqual(welcome(tab).watchers!.toSorted(), ["Theo", "Verena"]); tab.ws.close(); await until("one tab again", () => tab.closed)
  const self = await hello(off, view, { started: [starter] }); assert.equal(self.closed, undefined); assert.equal(said(self, "show")[0].author, true)
  await until("the author looks", () => lookers(author).includes("Author"))
  // With a name of their own
  author.send({ t: "hello", name: "Mira" }); await until("renamed", () => ben.of("people").at(-1)!.people.some((p) => p.name === "Mira"))
  author.send({ t: "hello", name: "" }); await until("and back", () => ben.of("people").at(-1)!.people.some((p) => p.name === "Author"))
  for (const [who, c] of Object.entries({ ben, vera, theo, self })) assert.doesNotMatch(JSON.stringify(c.heard), /Vere?n?a|Theo|"watchers"/, who)
  assert.doesNotMatch(JSON.stringify([vera.heard, theo.heard, self.heard]), /Author"|Ben|Mira/)
  for (const c of [author, ben, vera]) assert.ok(!JSON.stringify(c.heard).includes(starter))
  // Agents are not asked, are told no names of those who look, and cannot pass as the author
  for (const agent_name of [undefined, "Claude", "Author"]) {
    const m = await off.tool("get_mini", { mini: id, agent_name }, visitor())
    assert.ok(m.rows); assert.doesNotMatch(JSON.stringify(m), /Verena|Theo/); assert.equal(m.people.filter((p: any) => p.name.startsWith("Author")).length, 1)
  }
  assert.ok((await off.tool("get_mini", { mini: view }, visitor())).rows)
  const files = await Promise.all((await readdir(off.data)).map((f) => readFile(join(off.data, f), "latin1")))
  assert.doesNotMatch(files.join("\n"), /Verena|Theo/); assert.ok(!files.join("\n").includes(starter), "only its hash is stored")
})

test("the author's list is right for those who come and go around a reload, and for who proves it later", async () => {
  const { id, starter } = await start(off), first = await hello(off, id, { secret: secretOf("a"), started: [starter] }), view = welcome(first).view!
  await sleep(2100) // the next change is told at once, the one after it only later
  const vera = await hello(off, view, { name: "Vera" }); await until("Vera", () => lookers(first).join() === "Vera")
  const theo = await hello(off, view, { name: "Theo" }); first.ws.close()
  const again = await hello(off, id, { secret: secretOf("a"), started: [starter] }); assert.deepEqual(welcome(again).watchers, ["Vera", "Theo"])
  theo.ws.close(); await until("Theo is gone", () => lookers(again).join() === "Vera")
  // The keep link of an agent, opened in a page that is there already
  const anna = await off.join(id, "Anna", visitor()); assert.ok(!("watchers" in welcome(anna)))
  anna.send({ t: "hello", name: "Anna", started: [{}, "x".repeat(5000), starter] }); await until("she is known now", () => lookers(anna).join() === "Vera")
  vera.ws.close(); await until("empty", () => !lookers(anna).length)
})

test("the author is still known after a restart", async () => {
  const first = await startServer()
  try {
    const { id, starter } = await start(first); await first.end()
    const again = await startServer({}, { data: first.data })
    try { assert.deepEqual(welcome(await hello(again, id, { secret: secretOf("a"), started: [starter] })).watchers, []) } finally { await again.stop() }
  } finally { await first.stop() }
})

test("once somebody owns a mini, the author is whoever is signed in to that account", () => withServer(async (s) => {
  const anna = await new Browser(s).signIn(101), ben = await new Browser(s).signIn(102), nobody = new Browser(s), as = (b: Browser) => ({ ...b.address, cookie: b.cookie, origin: s.url })
  const { id, keep } = await nobody.create()
  const early = await hello(s, id, { secret: secretOf("n"), started: [keep] }, as(nobody)), view = welcome(early).view!
  assert.equal(welcome(early).you.name, "Author"); assert.equal((await hello(s, id, {}, as(anna))).closed!.code, CLOSED.nameless, "an account alone is not enough")
  // Anna has the page open under a name when the mini becomes hers.
  const page = await hello(s, id, { secret: secretOf("Anna"), name: "Anna" }, as(anna)); assert.ok(!("watchers" in welcome(page)))
  await hello(s, view, { name: "Vera" }); await until("the first author sees it", () => lookers(early).join() === "Vera")
  assert.equal((await anna.claim(id, keep)).status, 200)
  await until("now Anna does", () => lookers(page).join() === "Vera")
  await hello(s, view, { name: "Theo" }); await until("both", () => lookers(page).length === 2)
  assert.deepEqual(said(early, "watchers").at(-1), { t: "watchers" }, "and only she: the first author's page is told to forget the names")
  const mine = await hello(s, id, { secret: secretOf("other browser") }, as(anna)); assert.equal(welcome(mine).you.name, "Author"); assert.equal(welcome(mine).watchers!.length, 2)
  assert.equal((await hello(s, view, {}, as(anna))).closed, undefined, "also through the other link")
  for (const [b, started] of [[ben, []], [nobody, [keep]]] as const) for (const link of [id, view]) assert.equal((await hello(s, link, { started }, as(b))).closed?.code, CLOSED.nameless)
  // The owner keeps it when a link is replaced
  const { edit } = (await anna.go("POST", `/api/minis/${id}/links`, { replace: "edit" })).body
  assert.equal(welcome(await hello(s, edit, { secret: secretOf("Anna") }, as(anna))).you.name, "Author")
  await until("the page that is no longer the author's connects again", () => early.closed); assert.equal(early.closed!.code, 1012)
  // The cookie counts only for the site itself
  assert.equal((await hello(s, edit, {}, { ...as(anna), origin: s.url.replace("http:", "https:") })).closed?.code, CLOSED.nameless)
  // Signed out in another tab: the page is told once to forget the names, and nobody new
  const last = await hello(s, edit, { secret: secretOf("Anna") }, as(anna)); await until("told", () => lookers(last).length >= 2)
  await anna.go("POST", "/api/sign-out", {}); const count = said(last, "watchers").length
  await hello(s, view, { name: "Zoe" }); await until("connects again", () => last.closed); assert.equal(last.closed!.code, 1012)
  assert.deepEqual(said(last, "watchers").slice(count), [{ t: "watchers" }]); assert.doesNotMatch(JSON.stringify(last.heard), /Zoe/)
  assert.equal((await hello(s, edit, { secret: secretOf("Anna") }, as(anna))).closed?.code, CLOSED.nameless, "and then needs a name")
}))

test("a mini from before knows its author by the keep secret, and the keep link of an agent counts", () => withServer(async (s) => {
  const { id, keep } = await new Browser(s).create()
  const file = join(s.data, id + ".links"), links = JSON.parse(await readFile(file, "utf8")); assert.match(links.starter, /^[0-9a-f]{64}$/)
  await s.end(); delete links.starter; await writeFile(file, JSON.stringify(links))
  await withServer(async (again) => {
    assert.equal(welcome(await hello(again, id, { secret: secretOf("a"), started: [keep] })).you.name, "Author")
    const made = await again.tool("create_mini", {}, visitor()), secret = made.keep_link.split("#keep=")[1]
    assert.equal(welcome(await hello(again, made.link.split("/m/")[1], { secret: secretOf("a"), started: [secret] })).you.name, "Author")
  }, {}, s.data)
}))

test("while the database is away, the owner's open page stays, and learns no new names", () => withServer(async (s) => {
  const anna = await new Browser(s).signIn(101), { id } = await anna.create(), as = { ...anna.address, cookie: anna.cookie, origin: s.url }
  const page = await hello(s, id, { secret: secretOf("Anna") }, as), view = welcome(page).view!
  await hello(s, view, { name: "Vera" }); await until("Vera", () => lookers(page).join() === "Vera")
  const file = join(s.data, (await readdir(s.data)).find((f) => f.endsWith(".db"))!), seen = said(page, "watchers").length
  await rename(file, file + ".away"); await s.advance(61_000)
  await hello(s, view, { name: "Theo" }); await until("the number", () => page.of("here").at(-1)?.watching === 2); await sleep(100)
  assert.equal(page.closed, undefined); assert.equal(said(page, "watchers").length, seen)
  await rename(file + ".away", file); await s.advance(61_000)
  await hello(s, view, { name: "Zoe" }); await until("all of them again", () => lookers(page).length === 3)
}))
