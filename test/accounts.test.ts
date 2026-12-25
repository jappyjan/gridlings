// Signing in, the gallery, keeping minis and their removal, against a real server with a
// stand-in for GitHub and a clock that can be moved.
import assert from "node:assert/strict"
import { readdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { after, before, test } from "node:test"
import { CLOSED, type Kept, type Life } from "../shared/protocol.ts"
import { STARTERS } from "../shared/starters.ts"
import { toFile } from "../shared/doc.ts"
import { APP, PRIVATE, settings, startGitHub, type GitHub } from "./github.ts"
import { startServer, tempDir, until, visitor, type TestServer } from "./harness.ts"

const HOUR = 3_600_000, DAY = 24 * HOUR
let github: GitHub
before(async () => { github = await startGitHub() })
after(() => github.close())

/** A browser: cookies, its own address, and the Origin that browsers send. */
class Browser {
  jar = new Map<string, string>()
  s: TestServer
  address = visitor()
  constructor(s: TestServer) { this.s = s }
  get cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ") }
  async go(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const r = await fetch(path.startsWith("http") ? path : this.s.url + path, {
      method, redirect: "manual", body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      headers: { ...this.address, ...(this.jar.size && { cookie: this.cookie }), ...(method !== "GET" && { origin: this.s.url }), ...headers },
    })
    for (const c of r.headers.getSetCookie()) {
      const [, k, v] = /^([^=]+)=([^;]*)/.exec(c)!
      if (v) this.jar.set(k!, v)
      else this.jar.delete(k!)
    }
    const text = await r.text()
    return { status: r.status, headers: r.headers, to: r.headers.get("location"), body: (() => { try { return JSON.parse(text) } catch { return text } })() }
  }
  async leave(back = "/") { return new URL((await this.go("GET", `/auth/github?back=${encodeURIComponent(back)}`)).to!) }
  async signIn(user: number, back = "/") {
    const r = await this.go("GET", github.approve(await this.leave(back), user))
    assert.equal(r.to, `${back}?signin=ok`)
    return this
  }
  async create(start = "empty"): Promise<{ id: string; keep?: string; why?: string }> {
    const r = await this.go("POST", "/api/minis", { start })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return r.body
  }
  claim(id: string, secret?: string) { return this.go("POST", `/api/minis/${id}/claim`, { secret }) }
  async gallery(): Promise<Kept[]> { return (await this.go("GET", "/api/gallery")).body.minis }
  async life(id: string): Promise<{ life: Life; mine: boolean }> { return (await this.go("GET", `/api/minis/${id}`)).body }
}
const withServer = async (f: (s: TestServer) => Promise<void>, more: Record<string, string> = {}, data = "") => {
  const s = await startServer((url) => ({ TRUST_PROXY: "1", ...settings(github, url), ...more }), { clock: true, data })
  try { await f(s) } finally { await s.stop() }
}
const files = async (s: TestServer, id: string) => (await readdir(s.data)).filter((f) => f.startsWith(id)).sort()
const row = (s: TestServer, sql: string, ...args: string[]) => { const db = new DatabaseSync(join(s.data, "gridlings.db"), { timeout: 5000 }); try { return db.prepare(sql).all(...args) as any[] } finally { db.close() } }
const draw = (n = 0) => ({ t: "edit", mid: `d${n}-${Math.random()}`, ops: [{ t: "px", cells: [[n % 16, n >> 4, "r"]] }], label: "Draw" })
const cells = (d?: { cells: string }) => d?.cells

test("signing in and out, everywhere, and what is stored", () => withServer(async (s) => {
  const anna = new Browser(s), site = (b: Browser) => b.go("GET", "/api/site").then((r) => r.body)
  assert.deepEqual(await site(anna).then((x) => [x.accounts, x.account]), ["on", undefined])
  assert.equal((await anna.go("GET", "/api/gallery")).status, 401)
  await anna.signIn(101, "/gallery")
  const first = (await site(anna)).account
  assert.equal(first.minis, 0)
  assert.equal(github.asked.at(-1), "", "no scopes")
  const phone = await new Browser(s).signIn(101), ben = await new Browser(s).signIn(102)
  assert.equal((await site(phone)).account.id, first.id); assert.notEqual((await site(ben)).account.id, first.id)

  // Cookies
  const again = await anna.go("GET", github.approve(await anna.leave(), 101)), old = anna.cookie
  const cookie = again.headers.getSetCookie().find((c) => c.startsWith("gridlings="))!
  assert.match(cookie, /; HttpOnly/); assert.match(cookie, /; SameSite=Lax/); assert.match(cookie, /; Path=\//); assert.doesNotMatch(cookie, /Domain/i)
  await anna.signIn(101)
  assert.notEqual(anna.cookie, old, "every sign-in gets a new token")
  assert.equal((await new Browser(s).go("GET", "/api/gallery", undefined, { cookie: old })).status, 401, "and the old one is void")

  // Nothing about the person but GitHub's number
  await anna.create("knight")
  const dump = (await Promise.all((await readdir(s.data)).map((f) => readFile(join(s.data, f), "latin1")))).join("\n")
  for (const secret of [...Object.values(PRIVATE), APP.secret, ...github.tokens.keys(), anna.jar.get("gridlings")!]) assert.ok(!dump.includes(secret), secret)
  assert.ok(!s.log.join("").includes(anna.jar.get("gridlings")!))
  assert.deepEqual(row(s, "SELECT github_id FROM accounts ORDER BY 1").map((r) => r.github_id), [101, 102])

  await anna.go("POST", "/api/sign-out", {})
  assert.equal(anna.jar.size, 0); assert.ok((await site(phone)).account)
  await anna.signIn(101)
  await phone.go("POST", "/api/sign-out", { everywhere: true })
  assert.equal((await site(anna)).account, undefined); assert.ok((await site(ben)).account)
  await s.advance(31 * DAY)
  assert.equal((await site(ben)).account, undefined, "sessions end")
}))

test("sign-in refuses what was tampered with, replayed or leads elsewhere, and is limited", () => withServer(async (s) => {
  const anna = new Browser(s), eve = new Browser(s)
  for (const back of ["https://evil.example/", "//evil.example", "/\\evil.example", "/m/../../x", "javascript:alert(1)", "/m/a?x=1"]) assert.equal((await anna.go("GET", `/auth/github?back=${encodeURIComponent(back)}`)).status, 400, back)
  assert.equal((await anna.go("GET", "/auth/github", undefined, { "sec-fetch-site": "cross-site" })).status, 403)
  // Another browser, a changed state, twice
  const good = github.approve(await anna.leave("/account"), 101)
  assert.equal((await eve.go("GET", good)).to, "/?signin=failed")
  const kept = anna.cookie, bent = new URL(good)
  bent.searchParams.set("state", "x".repeat(43))
  assert.equal((await anna.go("GET", bent.href)).to, "/?signin=failed")
  assert.equal((await anna.go("GET", good, undefined, { cookie: kept })).to, "/account?signin=ok")
  assert.equal((await new Browser(s).go("GET", good, undefined, { cookie: kept })).to, "/?signin=failed")
  // A code GitHub does not know, one of another sign-in, cancelled, too late
  const ben = new Browser(s), wrong = new URL(github.approve(await ben.leave("/gallery"), 102))
  wrong.searchParams.set("code", "nope")
  assert.equal((await ben.go("GET", wrong.href)).to, "/gallery?signin=failed")
  const other = new URL(github.approve(await eve.leave(), 666)), mine = new URL(github.approve(await ben.leave(), 102))
  mine.searchParams.set("code", other.searchParams.get("code")!)
  assert.equal((await ben.go("GET", mine.href)).to, "/?signin=failed", "PKCE ties the code to the browser that asked")
  assert.equal((await ben.go("GET", github.cancel(await ben.leave("/m/brave-owl-aaaaaa")))).to, "/m/brave-owl-aaaaaa?signin=cancelled")
  const late = github.approve(await ben.leave(), 102)
  await s.advance(11 * 60_000)
  assert.equal((await ben.go("GET", late)).to, "/?signin=failed")
  assert.equal(ben.jar.has("gridlings"), false)
  assert.doesNotMatch(s.log.join(""), /nope|test-secret|gho_/)
  const mad = new Browser(s)
  let last = ""
  for (let i = 0; i < 25; i++) last = (await mad.go("GET", "/auth/github")).to!
  assert.equal(last, "/?signin=busy")
  const back = new Browser(s)
  for (let i = 0; i < 25; i++) last = (await back.go("GET", "/auth/github/callback?code=x&state=y")).to!
  assert.equal(last, "/?signin=busy")
}))

test("over https the cookies are tied to this host, and a page without https is another site", () => withServer(async (s) => {
  const [cookie] = (await fetch(`${s.url}/auth/github`, { redirect: "manual" })).headers.getSetCookie()
  assert.match(cookie!, /^__Host-gridlings-signin=/); assert.match(cookie!, /; Secure/)
  for (const [origin, status] of [["http://gridlings.example", 403], ["https://gridlings.example", 401]] as const)
    assert.equal((await fetch(`${s.url}/api/gallery/brave-owl-zzzzzz`, { method: "DELETE", headers: { origin, "x-forwarded-host": "gridlings.example", cookie: "__Host-gridlings=x" } })).status, status)
  assert.deepEqual((await (await fetch(`${s.url}/api/site`)).json() as any).terms, { anonymousHours: 24, minis: 20, freeDays: 90, lockedDays: 30, backupDays: 14 })
}, { PUBLIC_URL: "https://gridlings.example" }))

test("a gallery belongs to one person, also for hand-made requests and other sites", () => withServer(async (s) => {
  const anna = await new Browser(s).signIn(101), ben = await new Browser(s).signIn(102)
  const { id, keep } = await anna.create("knight"), bens = await ben.create()
  assert.equal(keep, undefined, "it is hers from the start")
  const [mini] = await anna.gallery()
  assert.equal(mini!.id, id); assert.deepEqual(mini!.doc, STARTERS.knight); assert.equal((mini!.life as any).state, "kept")
  assert.deepEqual((await ben.gallery()).map((m) => m.id), [bens.id])

  // Ben cannot do anything through his gallery, and the answer is that of a mini that does not exist
  for (const [method, body] of [["DELETE", undefined], ["PATCH", { name: "Mine" }]] as const) {
    const his = await ben.go(method, `/api/gallery/${id}`, body), none = await ben.go(method, "/api/gallery/brave-owl-zzzzzz", body)
    assert.equal(his.status, 404); assert.deepEqual(his.body, none.body)
    assert.equal((await new Browser(s).go(method, `/api/gallery/${id}`, body)).status, 401)
  }
  // Other sites
  for (const origin of ["https://evil.example", "null"]) {
    assert.equal((await anna.go("DELETE", `/api/gallery/${id}`, undefined, { origin })).status, 403)
    assert.equal((await anna.go("DELETE", "/api/account", { minis: 1 }, { origin })).status, 403)
    assert.equal((await anna.go("POST", "/api/sign-out", {}, { origin })).status, 403)
    assert.equal((await anna.go("POST", "/api/minis", {}, { origin })).status, 403)
    const c = s.open(id, { origin })
    await until("the refusal", () => c.closed)
    assert.equal(c.closed!.code, 403)
  }
  const noOrigin = await fetch(`${s.url}/api/gallery/${id}`, { method: "DELETE", headers: { cookie: anna.cookie } })
  assert.equal(noOrigin.status, 403)
  await s.join(id, "Same", { origin: s.url }) // our own page
  assert.equal((await anna.go("GET", "/api/gallery")).headers.get("cache-control"), "no-store")

  // Renaming is an edit like any other
  const c = await s.join(id, "Cleo")
  assert.equal((await anna.go("PATCH", `/api/gallery/${id}`, { name: "Sir Anna", by: { id: "a", name: "Anna" } })).body.name, "Sir Anna")
  await until("Cleo sees it", () => c.of("edit").some((e) => e.ops[0]!.t === "name" && e.by.name === "Anna"))
  // Others learn that it is kept, but nothing more
  assert.deepEqual(c.of("welcome")[0]!.life, { state: "kept" })
  assert.deepEqual(await ben.life(id), { life: { state: "kept" }, mine: false })
  assert.ok((await anna.life(id)).life.until! > Date.now() + 89 * DAY)

  // Deleting: for everyone, with everything, and with a pending save
  c.send(draw())
  await until("the edit", () => c.of("edit").length === 2)
  assert.equal((await anna.go("DELETE", `/api/gallery/${id}`)).status, 200)
  await until("Cleo is told", () => c.closed)
  assert.equal(c.closed!.code, CLOSED.removed); assert.match(c.of("removed")[0]!.reason, /deleted by its owner/)
  await new Promise((r) => setTimeout(r, 1000))
  assert.deepEqual(await files(s, id), [])
  assert.match((await s.tool("draw_rows", { mini: id, rows: ["r"] })).error, /deleted by its owner/)
  const late = s.open(id)
  await until("the answer", () => late.closed)
  assert.equal(late.closed!.code, CLOSED.removed)
  assert.equal((await anna.go("GET", `/m/${id}`)).status, 410)
  assert.equal((await anna.go("GET", "/m/brave-owl-zzzzzz")).to, "/?missing")

  // The account
  const second = await anna.create()
  const { minis } = (await anna.go("GET", "/api/site")).body.account
  assert.equal(minis, 1)
  assert.equal((await anna.go("DELETE", "/api/account", { minis: 0 })).status, 409)
  assert.equal((await anna.go("DELETE", "/api/account", { minis: 1 })).status, 200)
  assert.deepEqual(await files(s, second.id), []); assert.equal((await files(s, bens.id)).length, 2)
  assert.deepEqual(row(s, "SELECT github_id FROM accounts").map((r) => r.github_id), [102])
  assert.equal(row(s, "SELECT * FROM sessions").length, 1); assert.equal(row(s, "SELECT * FROM minis").length, 1)
}))

test("only the creator keeps a mini, once, and with everything drawn before", () => withServer(async (s) => {
  const anna = new Browser(s), { id, keep } = await anna.create()
  assert.match(keep!, /^[\w-]{43}$/)
  const c = await s.join(id, "Anna"), eve = await new Browser(s).signIn(666)
  for (let i = 0; i < 40; i++) c.send(draw(i))
  // Eve has the link and sees everybody's visible ID
  for (const secret of [undefined, c.of("welcome")[0]!.you.id, "anna", "x".repeat(43), 5, null]) assert.equal((await eve.go("POST", `/api/minis/${id}/claim`, { secret })).status, 403)
  assert.equal((await anna.claim(id, keep)).status, 401)
  assert.equal((await anna.go("GET", github.cancel(await anna.leave(`/m/${id}`)))).to, `/m/${id}?signin=cancelled`)
  assert.equal((await anna.life(id)).life.state, "anonymous")
  await anna.signIn(101, `/m/${id}`)
  assert.equal((await anna.claim(id, keep)).status, 200)
  assert.equal((await anna.claim(id, keep)).status, 200, "asking twice does no harm")
  await until("everyone is told", () => c.of("life").some((l) => l.life?.state === "kept"))
  assert.equal(cells((await anna.gallery())[0]!.doc)!.split("r").length - 1, 40)
  assert.equal((await eve.claim(id, keep)).status, 409)
  assert.equal(row(s, "SELECT secret FROM minis WHERE id = ?", id)[0].secret, null)
  assert.ok(!JSON.stringify(c.heard).includes(keep!) && !s.log.join("").includes(keep!))
  assert.ok(!(await readFile(join(s.data, id + ".json"), "utf8")).includes(keep!))

  // Two at once
  const other = await new Browser(s).create(), all = await Promise.all([anna, eve, anna, eve].map((b) => b.claim(other.id, other.keep)))
  const won = all.map((r) => r.status === 200)
  assert.ok((won[0] && won[2] && !won[1] && !won[3]) || (won[1] && won[3] && !won[0] && !won[2]), JSON.stringify(all.map((r) => r.status)))
  assert.equal((await anna.gallery()).length + (await eve.gallery()).length, 2)
  const third = await new Browser(s).create()
  let last = 0
  for (let i = 0; i < 35; i++) last = (await eve.claim(third.id, "x".repeat(43))).status
  assert.equal(last, 429)
}))

test("agents get a separate link to pass on, and nothing else ever shows the secret", () => withServer(async (s) => {
  const made = await s.tool("create_mini", { name: "Ghost", agent_name: "Claude" })
  assert.ok(Date.parse(made.staying.removed_after) > Date.now() + 23 * HOUR); assert.equal(made.staying.status, "anonymous")
  const secret = /#keep=([\w-]{43})$/.exec(made.keep_link)![1]!
  assert.ok(!made.link.includes("#")); assert.match(made.keep_link_note, /Never share/)
  const c = await s.join(made.mini, "Ben"), seen = await s.tool("get_mini", { mini: made.link })
  assert.equal(seen.staying.status, "anonymous")
  assert.ok(!JSON.stringify([seen, c.heard, await s.tool("export_3mf", { mini: made.link }).catch(() => "")]).includes(secret))
  // The endpoint for agents knows no cookies
  const anna = await new Browser(s).signIn(101), hers = await s.tool("create_mini", {}, { cookie: anna.cookie })
  assert.ok(hers.keep_link); assert.equal((await anna.gallery()).length, 0)
  assert.equal((await anna.claim(made.mini, secret)).status, 200)
  assert.equal((await s.tool("get_mini", { mini: made.link })).staying.status, "kept")
  assert.ok(!s.log.join("").includes(secret))
  // An agent that waits while the mini is deleted is told so
  const start = performance.now(), wait = s.tool("wait_for_changes", { mini: made.mini, since_rev: 999, seconds: 30 })
  await new Promise((r) => setTimeout(r, 200))
  await anna.go("DELETE", `/api/gallery/${made.mini}`)
  assert.match((await wait).error, /deleted by its owner/); assert.ok(performance.now() - start < 20_000, "at once, not when the time is over")
}))

test("at the limit nothing more can be kept, and drawing goes on", () => withServer(async (s) => {
  const anna = await new Browser(s).signIn(101)
  const before = await new Browser(s).create()
  await anna.create(); await anna.create()
  const third = await anna.create()
  assert.match(third.why!, /2 of 2/); assert.ok(third.keep)
  const refused = await anna.claim(before.id, before.keep)
  assert.equal(refused.status, 409); assert.match(refused.body.error, /2 of 2 minis.*gallery.*file/)
  assert.deepEqual((await files(s, before.id)), [before.id + ".json"], "no mark stays behind")
  await anna.go("DELETE", `/api/gallery/${(await anna.gallery())[0]!.id}`)
  assert.equal((await anna.claim(before.id, before.keep)).status, 200)
  // Without limits
  const plan = (how: string) => { const db = new DatabaseSync(join(s.data, "gridlings.db"), { timeout: 5000 }); db.prepare("UPDATE accounts SET plan = ?").run(how); db.close() }
  plan("unlimited")
  assert.equal((await anna.claim(third.id, third.keep)).status, 200)
  assert.deepEqual((await anna.gallery()).map((m) => m.life), [1, 2, 3].map(() => ({ state: "kept" })))
}, { FREE_MINIS: "2" }))

test("anonymous minis go 24 hours after their last change, but not under anyone's hands", () => withServer(async (s) => {
  const anna = new Browser(s), still = await anna.create("knight"), edited = await anna.create(), open = await anna.create(), worked = await anna.create()
  await writeFile(join(s.data, still.id + ".json.tmp"), "half")
  const until1 = (await anna.life(still.id)).life.until!
  assert.ok(Math.abs(until1 - Date.now() - DAY) < 10_000)
  await s.advance(20 * HOUR)
  const c = await s.join(edited.id)
  c.send(draw())
  await until("the new date", () => c.of("life").length === 1)
  assert.ok(Math.abs((c.of("life")[0]!.life as any).until - Date.now() - 44 * HOUR) < 10_000)
  await s.leave()
  // Looking does not count
  await s.tool("get_mini", { mini: still.id }); await anna.go("GET", `/m/${still.id}`)
  assert.equal((await anna.life(still.id)).life.until, until1)
  const viewer = await s.join(open.id)
  await s.advance(3.9 * HOUR)
  assert.equal((await files(s, still.id)).length, 2)
  await s.tool("get_mini", { mini: worked.id, agent_name: "Claude" })
  await s.advance(0.2 * HOUR + 1000)
  // `worked` is overdue too, but an agent counts as here for 90 seconds after its last call
  assert.equal((await files(s, open.id)).length, 1); assert.equal((await files(s, worked.id)).length, 1)
  await until("the edit is saved, and its mini is still there", async () => (await files(s, edited.id)).join() === edited.id + ".json")
  await s.leave()
  await until("the one that was open is gone", async () => !(await files(s, open.id)).length)
  assert.equal((await files(s, worked.id)).length, 1)
  const answer = await anna.go("GET", `/api/minis?ids=${[open.id, edited.id, "brave-owl-zzzzzz"].join(",")}`)
  assert.match(answer.body[open.id].gone, /removed after 24 hours without changes/); assert.equal(answer.body[edited.id].life.state, "anonymous"); assert.equal(answer.body["brave-owl-zzzzzz"], null)
  assert.equal((await (await anna.signIn(101)).claim(open.id, open.keep)).status, 410)
  // Undo counts as a change
  const u = await s.join(edited.id)
  await s.advance(20 * HOUR)
  u.send({ t: "undo", entry: u.of("welcome")[0]!.entries.at(-1)!.id, undone: true, mid: "u" })
  await until("the undo", () => u.of("edit").length)
  await s.leave()
  await s.advance(20 * HOUR)
  assert.equal((await files(s, edited.id)).length, 1)
  await s.advance(5 * HOUR)
  assert.deepEqual(await files(s, edited.id), [])
  await s.advance(91 * DAY)
  assert.equal(row(s, "SELECT * FROM removed WHERE id = ?", edited.id).length, 0, "forgotten after 90 days")
}))

test("the free period: read-only after 90 days, deleted 30 days later, unless the plan is lifted", () => withServer(async (s) => {
  const anna = await new Browser(s).signIn(101), { id } = await anna.create("knight")
  // A mini that is being saved also has a .tmp for a moment
  const finished = async () => (await files(s, id)).filter((f) => !f.endsWith(".tmp")).length
  await s.advance(89 * DAY)
  await anna.signIn(101)
  const c = await s.join(id)
  c.send(draw(1))
  await until("the last edit", () => c.of("edit").length === 1)
  await s.advance(DAY + HOUR)
  await until("everyone is told", () => c.of("life").at(-1)?.life?.state === "locked")
  c.send(draw(2), { t: "undo", entry: c.of("edit")[0]!.entry.id, undone: true, mid: "u" }, { ...draw(3), agent: "Bot" })
  await until("three refusals", () => c.of("refused").length === 3)
  for (const r of c.of("refused")) assert.match(r.reason, /read-only because its free period has ended/)
  assert.match((await s.tool("draw_rows", { mini: id, rows: ["r"] })).error, /read-only/)
  assert.equal((await anna.go("PATCH", `/api/gallery/${id}`, { name: "No" })).status, 423)
  const seen = await s.tool("get_mini", { mini: id })
  assert.equal(seen.staying.status, "locked"); assert.equal(seen.name, "Knight")
  assert.equal((await fetch(`${s.url}/api/minis/${id}/mini.3mf`)).status, 200)
  assert.equal((await anna.gallery())[0]!.life!.state, "locked")

  const plan = async (...args: string[]) => { const { execFile } = await import("node:child_process"); return new Promise<string>((ok) => execFile(process.execPath, ["--import", "./test/clock.ts", "server/plan.ts", ...args], { env: { ...process.env, DATA_DIR: s.data, CLOCK_AHEAD: String(s.ahead) } }, (_, out, err) => ok(out + err))) }
  const account = (await anna.go("GET", "/api/site")).body.account.id
  assert.match(await plan("u-nobody", "unlimited"), /no account/i); assert.match(await plan(account), /free/)
  assert.match(await plan(account, "unlimited"), /unlimited/)
  c.send(draw(4))
  await until("drawing works again", () => c.of("edit").length === 2)
  await s.advance(200 * DAY)
  assert.equal(await finished(), 2)
  // Back to free: read-only at once, but there is time left to export
  assert.match(await plan(account, "free"), /free/)
  assert.ok(Math.abs(row(s, "SELECT free_since FROM accounts")[0].free_since - Date.now() - s.ahead) < 60_000, "the script says since when")
  await until("locked again", () => c.of("life").at(-1)?.life?.state === "locked")
  await s.advance(29 * DAY)
  assert.equal(await finished(), 2)
  // Someone only looking does not hold it up
  await s.advance(2 * DAY)
  await until("the viewer is told", () => c.closed)
  assert.match(c.of("removed")[0]!.reason, /free period had ended/); assert.deepEqual(await files(s, id), [])
}))

test("while the database is away, nobody is told that something worked which did not", () => withServer(async (s) => {
  const anna = await new Browser(s).signIn(101), phone = await new Browser(s).signIn(101), file = join(s.data, "gridlings.db")
  const { rename } = await import("node:fs/promises")
  await rename(file, file + ".away"); await s.advance(61_000)
  assert.equal((await anna.go("GET", "/api/site")).body.accounts, "down")
  const made = await anna.create(), other = await new Browser(s).create()
  assert.match(made.why!, /not in your gallery.*temporarily unavailable/); assert.ok(made.keep && other.keep); assert.equal(other.why, undefined)
  const agents = await s.tool("create_mini"), secret = agents.keep_link.split("#keep=")[1]
  const everywhere = await anna.go("POST", "/api/sign-out", { everywhere: true })
  assert.equal(everywhere.status, 503); assert.match(everywhere.body.error, /still signed in everywhere/)
  const here = await phone.go("POST", "/api/sign-out", {})
  assert.equal(here.status, 200); assert.equal(phone.jar.size, 0)
  await rename(file + ".away", file); await s.advance(61_000)
  assert.ok((await anna.go("GET", "/api/site")).body.account, "she is still signed in, as she was told")
  assert.equal((await anna.claim(made.id, made.keep)).status, 200)
  assert.equal((await anna.claim(agents.mini, secret)).status, 200, "also one an agent made")
  assert.equal((await anna.claim(other.id)).status, 403); assert.equal((await anna.life(other.id)).life.state, "anonymous")
}))

test("a list of forgotten minis does not use up the limit on wrong links", () => withServer(async (s) => {
  const anna = new Browser(s), { id } = await anna.create(), ids = Array.from({ length: 11 }, (_, i) => `brave-owl-zzzz${String(i).padStart(2, "z")}`)
  for (let i = 0; i < 10; i++) {
    const { status, body } = await anna.go("GET", `/api/minis?ids=${[...ids, id].join(",")}`)
    assert.equal(status, 200); assert.equal(body[ids[0]!], null); assert.equal(body[id].life.state, "anonymous")
  }
  assert.equal((await anna.go("GET", `/api/minis/${id}`)).status, 200)
}))

test("minis from before get 24 hours once, and anyone with the link can keep them", async () => {
  const data = await tempDir()
  try {
    const old = await startServer({}, { data }), ids: string[] = []
    for (let i = 0; i < 3; i++) ids.push(await old.create("knight"))
    assert.match(old.log.join(""), /Accounts are off, and no mini is ever removed\. Not set: GITHUB_CLIENT_ID, .*OPERATOR_CONTACT, PUBLIC_URL/)
    assert.deepEqual((await (await fetch(`${old.url}/api/site`)).json() as any).accounts, "off")
    const plain = await old.tool("get_mini", { mini: ids[0]! }), made: any = await (await fetch(`${old.url}/api/minis`, { method: "POST" })).json()
    assert.equal(plain.staying, undefined); assert.deepEqual(Object.keys(made), ["id"]); assert.equal((await old.tool("create_mini")).keep_link, undefined)
    assert.equal((await fetch(`${old.url}/auth/github`)).status, 404)
    await old.stop()
    const named = await startServer({ OPERATOR_NAME: "A", OPERATOR_ADDRESS: "B", OPERATOR_CONTACT: "C" }, { data })
    assert.deepEqual((await (await fetch(`${named.url}/api/site`)).json() as any).operator, { name: "A", address: "B", contact: "C" })
    await named.stop()
    assert.ok(!(await readdir(data)).some((f) => f.includes(".db")), "no database while nobody wants one")

    await withServer(async (s) => {
      const anna = await new Browser(s).signIn(101)
      const { life } = await anna.life(ids[0]!)
      assert.ok((life as any).open && Math.abs(life.until! - Date.now() - DAY) < 10_000)
      assert.equal((await anna.claim(ids[0]!)).status, 200)
      await s.advance(10 * HOUR)
    }, {}, data)
    // Restarted: the date stays. The clock starts at the real time again, so only the first hour matters.
    await withServer(async (s) => {
      const until1 = (await new Browser(s).life(ids[1]!)).life.until!
      assert.ok(until1 < Date.now() + DAY - 100)
      const db = new DatabaseSync(join(data, "gridlings.db")); db.exec(`UPDATE minis SET changed_at = 1; UPDATE meta SET value = 1 WHERE key = 'active_since'`); db.close()
    }, {}, data)
    await withServer(async (s) => {
      // Overdue by far, as after a long failure. The file's own date is recent, so go past that too.
      await s.advance(0)
      assert.equal((await files(s, ids[1]!)).length, 1)
      const { utimes } = await import("node:fs/promises")
      await utimes(join(data, ids[1]! + ".json"), 1, 1)
      await s.advance(50 * 60_000)
      assert.equal((await files(s, ids[1]!)).length, 1, "nothing is removed in the first hour")
      await s.advance(11 * 60_000)
      assert.deepEqual(await files(s, ids[1]!), [])
      assert.equal((await files(s, ids[0]!)).length, 2)
      assert.equal((await files(s, ids[2]!)).length, 1, "a file changed lately stays, whatever the database says")
    }, {}, data)
    // Switched off and on again: everyone gets a new date
    const off = await startServer({}, { data })
    assert.equal((await off.tool("get_mini", { mini: ids[2]! })).staying, undefined)
    const between = await off.create()
    await off.stop()
    await withServer(async (s) => {
      for (const id of [ids[2]!, between]) { const { life } = await new Browser(s).life(id); assert.ok(Math.abs(life.until! - Date.now() - DAY) < 10_000); }
      assert.equal(((await new Browser(s).life(between)).life as any).open, true, "nobody was given a secret for it")
    }, {}, data)
  } finally { await rm(data, { recursive: true, force: true }) }
})

test("opening a file gives the same mini under a new link, or says what is wrong", () => withServer(async (s) => {
  const anna = await new Browser(s).signIn(101), guest = new Browser(s), open = (b: Browser, body: string) => b.go("POST", "/api/minis/from-file", body)
  for (const b of [anna, guest]) for (const d of Object.values(STARTERS)) {
    const r = await open(b, toFile(d))
    assert.equal(r.status, 201, JSON.stringify(r.body)); assert.deepEqual((await s.join(r.body.id)).of("welcome")[0]!.doc, d)
    assert.equal(!!r.body.keep, b === guest)
  }
  const count = async () => (await readdir(s.data)).filter((f) => f.endsWith(".json")).length, n = await count(), good = JSON.parse(toFile(STARTERS.knight!))
  for (const [bad, why] of [["nonsense", /JSON/], ["{}", /not a Gridlings file/], ["null", /not a Gridlings file/], [JSON.stringify({ ...good, version: 2 }), /newer version/],
    [JSON.stringify({ ...good, mini: { ...good.mini, w: 99 } }), /Width/], ["x".repeat(70_000), /too large/i]] as const) {
    const r = await open(guest, bad)
    assert.ok(r.status === 400 || r.status === 413, bad.slice(0, 50)); assert.match(r.body.error, why)
  }
  assert.equal(await count(), n)
}))
