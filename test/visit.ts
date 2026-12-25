// A server with accounts, a stand-in for GitHub and a clock that can be moved, and browsers that visit it.
import assert from "node:assert/strict"
import { after, before } from "node:test"
import type { Kept, Life } from "../shared/protocol.ts"
import { settings, startGitHub, type GitHub } from "./github.ts"
import { startServer, visitor, type TestServer } from "./harness.ts"

export let github: GitHub
before(async () => { github = await startGitHub() })
after(() => github.close())

export /** A browser: cookies, its own address, and the Origin that browsers send. */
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
  async create(start = "empty"): Promise<{ id: string; keep?: string; why?: string; say?: unknown[] }> {
    const r = await this.go("POST", "/api/minis", { start })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    return r.body
  }
  claim(id: string, secret?: string) { return this.go("POST", `/api/minis/${id}/claim`, { secret }) }
  async gallery(): Promise<Kept[]> { return (await this.go("GET", "/api/gallery")).body.minis }
  async life(id: string): Promise<{ life: Life; mine: boolean }> { return (await this.go("GET", `/api/minis/${id}`)).body }
}
export const withServer = async (f: (s: TestServer) => Promise<void>, more: Record<string, string> = {}, data = "") => {
  const s = await startServer((url) => ({ TRUST_PROXY: "1", ...settings(github, url), ...more }), { clock: true, data })
  try { await f(s) } finally { await s.stop() }
}
