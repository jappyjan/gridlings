// Signing in with GitHub. We ask for nothing but who somebody is, keep the number of their
// GitHub account and forget everything else, the token included.
import type { IncomingMessage, ServerResponse } from "node:http"
import * as oauth from "oauth4webapi"
import { addressOf, placeOf } from "../shared/places.ts"
import { SESSION_SECONDS, SIGN_IN_SECONDS, type Accounts } from "./accounts.ts"
import { complain, Refusal, signIns } from "./limits.ts"
import type { SignIn } from "./settings.ts"
import { langOf } from "./words.ts"

export const CALLBACK = "/auth/github/callback"
/** What the page is told when somebody comes back. */
type Outcome = "ok" | "cancelled" | "failed" | "busy" | "unavailable"

const secure = (c: SignIn) => c.url.startsWith("https:")
/** With this prefix browsers accept them only over https, and only from exactly this host. */
const cookieName = (c: SignIn, name: string) => (secure(c) ? "__Host-" : "") + name
const SESSION = "gridlings", STATE = "gridlings-signin"

function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=")
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim().slice(0, 200) || undefined
  }
}
const setCookie = (res: ServerResponse, c: SignIn, name: string, value: string, seconds: number) =>
  res.appendHeader("set-cookie", `${cookieName(c, name)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure(c) ? "; Secure" : ""}`)

export const sessionOf = (accounts: Accounts, req: IncomingMessage) => accounts.config ? cookie(req, cookieName(accounts.config, SESSION)) : undefined
export const endSession = (accounts: Accounts, res: ServerResponse) => setCookie(res, accounts.config!, SESSION, "", 0)

/** Only pages people can sign in from. Anything else could lead them to another site. */
const isBack = (path: string) => { const at = placeOf(path); return at ? !at.guide : /^\/(m\/[\w-]{1,100}|gallery|account|pricing|checkout\?(plan=(month|year|lifetime|commercial)|order=[\w-]{1,40}|card))$/.test(path) }
function goBack(res: ServerResponse, path: string, outcome: Outcome) {
  res.writeHead(302, { location: `${path}${path.includes("?") ? "&" : "?"}signin=${outcome}`, "cache-control": "no-store" }).end()
}

const server = (c: SignIn): oauth.AuthorizationServer => ({
  issuer: `${c.github}/login/oauth`, authorization_endpoint: `${c.github}/login/oauth/authorize`, token_endpoint: `${c.github}/login/oauth/access_token`,
})
/** http is only possible with a stand-in on this computer, see settings.ts. */
const how = (c: SignIn) => ({ signal: AbortSignal.timeout(10_000), [oauth.allowInsecureRequests]: c.github.startsWith("http:") })

export async function startSignIn(accounts: Accounts, who: string, url: URL, req: IncomingMessage, res: ServerResponse) {
  const c = accounts.config, back = url.searchParams.get("back") ?? "/"
  if (!c) throw new Refusal(404, ["no.accounts"])
  if (!isBack(back)) throw new Refusal(400, ["no.notAPage"])
  // Another site must not sign people in without them noticing.
  if (req.headers["sec-fetch-site"] === "cross-site") throw new Refusal(403, ["no.signInOnPage"])
  if (!signIns.take(who)) return goBack(res, back, "busy")
  const verifier = oauth.generateRandomCodeVerifier(), challenge = await oauth.calculatePKCECodeChallenge(verifier)
  let state: string
  try { state = accounts.leave(verifier, back) } catch { return goBack(res, back, "unavailable") }
  const to = new URL(server(c).authorization_endpoint!)
  to.search = String(new URLSearchParams({ client_id: c.id, redirect_uri: c.url + CALLBACK, response_type: "code", state, code_challenge: challenge, code_challenge_method: "S256" }))
  setCookie(res, c, STATE, state, SIGN_IN_SECONDS)
  res.writeHead(302, { location: to.href, "cache-control": "no-store" }).end()
}

export async function finishSignIn(accounts: Accounts, who: string, url: URL, req: IncomingMessage, res: ServerResponse) {
  const c = accounts.config
  if (!c) throw new Refusal(404, ["no.accounts"])
  const front = addressOf({ lang: langOf(req) })
  if (!signIns.take(who)) return goBack(res, front, "busy")
  // Only the browser that left may come back, and only once.
  const state = cookie(req, cookieName(c, STATE)), q = new URLSearchParams(url.searchParams)
  setCookie(res, c, STATE, "", 0)
  if (!state || q.get("state") !== state) return goBack(res, front, "failed")
  let left: ReturnType<Accounts["comeBack"]>
  try { left = accounts.comeBack(state) } catch { return goBack(res, front, "unavailable") }
  if (!left) return goBack(res, front, "failed")
  let person: number
  try { person = await askGitHub(c, q, state, left.verifier) } catch (e) {
    if (e instanceof oauth.AuthorizationResponseError && e.error === "access_denied") return goBack(res, left.back, "cancelled")
    // Only the message: the rest of the error may hold codes and tokens.
    complain("sign-in", `Signing in with GitHub did not work: ${(e as Error)?.message}`)
    return goBack(res, left.back, "failed")
  }
  try { setCookie(res, c, SESSION, accounts.signIn(person, sessionOf(accounts, req)), SESSION_SECONDS) } catch { return goBack(res, left.back, "unavailable") }
  goBack(res, left.back, "ok")
}

/** The number of somebody's GitHub account. */
async function askGitHub(c: SignIn, q: URLSearchParams, state: string, verifier: string): Promise<number> {
  const as = server(c), client: oauth.Client = { client_id: c.id }
  q.delete("iss") // tells several providers apart; there is only this one
  const params = oauth.validateAuthResponse(as, client, q, state)
  const answer = await oauth.authorizationCodeGrantRequest(as, client, oauth.ClientSecretPost(c.secret), params, c.url + CALLBACK, verifier, how(c))
  const { access_token } = await oauth.processAuthorizationCodeResponse(as, client, answer)
  const r = await fetch(`${c.api}/user`, {
    signal: AbortSignal.timeout(10_000), redirect: "error",
    headers: { authorization: `Bearer ${access_token}`, accept: "application/vnd.github+json", "user-agent": "gridlings" },
  })
  const id = r.ok ? ((await r.json()) as { id?: unknown })?.id : null
  if (!Number.isSafeInteger(id) || (id as number) <= 0) throw new Error(`GitHub did not say who it is (status ${r.status}).`)
  return id as number
}
