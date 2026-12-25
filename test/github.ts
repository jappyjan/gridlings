// A stand-in for GitHub's sign-in, on this computer. It checks what GitHub checks.
// Started by itself, it serves a page to click on: node test/github.ts 4801
import { createHash, randomUUID } from "node:crypto"
import { createServer } from "node:http"

export const APP = { id: "test-app", secret: "test-secret" }
/** What must never be stored */
export const PRIVATE = { login: "octo-anna", name: "Anna Example", email: "anna@example.com", avatar_url: "https://example.com/anna.png" }

export async function startGitHub(port = 0) {
  const codes = new Map<string, { user: number; challenge: string; redirect: string }>(), tokens = new Map<string, number>(), asked: string[] = []
  const http = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x"), q = url.searchParams, json = (v: unknown, status = 200) => res.writeHead(status, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(v))
    if (url.pathname === "/login/oauth/authorize") {
      const link = (user: number) => `<p><a href="${approve(url, user)}">Continue as user ${user}</a></p>`
      return void res.writeHead(200, { "content-type": "text/html" }).end(`<h1>Stand-in for GitHub</h1>${[101, 102, 103, 104, 105, 106, 107, 108, 109].map(link).join("")}<p><a href="${cancel(url)}">Cancel</a></p>`)
    }
    if (url.pathname === "/login/oauth/access_token") {
      let body = ""
      for await (const c of req) body += c
      const b = new URLSearchParams(body), code = codes.get(b.get("code") ?? "")
      codes.delete(b.get("code") ?? "")
      const fine = code && b.get("client_id") === APP.id && b.get("client_secret") === APP.secret && b.get("redirect_uri") === code.redirect
        && createHash("sha256").update(b.get("code_verifier") ?? "").digest("base64url") === code.challenge
      if (!fine) return void json({ error: "bad_verification_code", error_description: "The code passed is incorrect or expired." })
      const token = "gho_" + randomUUID()
      tokens.set(token, code.user)
      return void json({ access_token: token, scope: "", token_type: "bearer" })
    }
    if (url.pathname === "/user") {
      const user = tokens.get(req.headers.authorization?.replace("Bearer ", "") ?? "")
      return void (user ? json({ id: user, ...PRIVATE }) : json({ message: "Bad credentials" }, 401))
    }
    res.writeHead(404).end()
  })
  const back = (from: URL, more: Record<string, string>) => {
    const to = new URL(from.searchParams.get("redirect_uri")!)
    to.search = String(new URLSearchParams({ ...more, state: from.searchParams.get("state")! }))
    return to.href
  }
  /** Where GitHub would send the browser once the person agreed */
  const approve = (from: URL, user: number) => {
    const q = from.searchParams, code = randomUUID()
    asked.push(q.get("scope") ?? "")
    if (q.get("client_id") !== APP.id || q.get("code_challenge_method") !== "S256") throw new Error("GitHub would refuse this")
    codes.set(code, { user, challenge: q.get("code_challenge")!, redirect: q.get("redirect_uri")! })
    return back(from, { code })
  }
  const cancel = (from: URL) => back(from, { error: "access_denied", error_description: "The user has denied your application access." })
  await new Promise<void>((ok) => http.listen(port, "127.0.0.1", ok))
  return {
    url: `http://127.0.0.1:${(http.address() as { port: number }).port}`, approve, cancel, tokens, asked,
    close: () => { http.closeAllConnections(); return new Promise((ok) => http.close(ok)) },
  }
}
export type GitHub = Awaited<ReturnType<typeof startGitHub>>

export const settings = (g: Pick<GitHub, "url">, PUBLIC_URL: string) => ({
  PUBLIC_URL, GITHUB_CLIENT_ID: APP.id, GITHUB_CLIENT_SECRET: APP.secret, GITHUB_URL: g.url, GITHUB_API_URL: g.url,
  OPERATOR_NAME: "Test Operator", OPERATOR_ADDRESS: "Test Street 1\\n12345 Test Town", OPERATOR_CONTACT: "test@example.com",
})
if (import.meta.main) {
  const g = await startGitHub(Number(process.argv[2] ?? 4801)), all = { ...settings(g, "http://localhost:4747"), DATA_DIR: "/tmp/gridlings-try" }
  console.log(`Stand-in for GitHub: ${g.url}\nIn another terminal, then open http://localhost:4747 :\n\n${Object.entries(all).map(([k, v]) => `${k}='${v}'`).join(" ")} pnpm start`)
}
