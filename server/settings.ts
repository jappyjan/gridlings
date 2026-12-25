// What the owner of the site decides about accounts and how long minis are kept.
import { setting } from "./limits.ts"

const HOUR = 3_600_000, DAY = 24 * HOUR

export type Operator = { name: string; address: string; contact: string }
export type SignIn = { id: string; secret: string; url: string; operator: Operator; github: string; api: string }

export const TERMS = {
  /** A mini without an owner is removed so long after its last change. */
  anonymous: setting("ANONYMOUS_HOURS", 24) * HOUR,
  /** Minis per account */
  most: setting("FREE_MINIS", 20),
  /** An owned mini can be changed for so long after it was kept, */
  free: setting("FREE_DAYS", 90) * DAY,
  /** then only be looked at and exported for so long. After that it is deleted. */
  locked: setting("LOCKED_DAYS", 30) * DAY,
  /** How long the backups made elsewhere are kept, for the privacy notice */
  backupDays: setting("BACKUP_DAYS", 14),
}

/** The same for the pages, in the units they name */
export const terms = () => ({ anonymousHours: TERMS.anonymous / HOUR, minis: TERMS.most, freeDays: TERMS.free / DAY, lockedDays: TERMS.locked / DAY, backupDays: TERMS.backupDays })

const local = (u: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
/** Null unless it is https, or http on this computer. */
function site(text: string | undefined): URL | null {
  const u = URL.parse(text ?? "")
  return u && (u.protocol === "https:" || (u.protocol === "http:" && local(u))) ? u : null
}

/** All of it, or what is missing. Without any one of these nobody could keep a mini, or nobody would answer for the data. */
export function signIn(env: Record<string, string | undefined>): SignIn | { missing: string[]; operator?: Operator } {
  const has = (k: string) => env[k]?.trim() ?? "", missing = ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "OPERATOR_NAME", "OPERATOR_ADDRESS", "OPERATOR_CONTACT"].filter((k) => !has(k))
  const url = site(env.PUBLIC_URL)
  if (!url) missing.push(env.PUBLIC_URL ? "PUBLIC_URL (it must start with https://)" : "PUBLIC_URL")
  const operator = { name: has("OPERATOR_NAME"), address: has("OPERATOR_ADDRESS").replaceAll("\\n", "\n"), contact: has("OPERATOR_CONTACT") }
  if (missing.length) return { missing, ...(operator.name && operator.address && operator.contact && { operator }) }
  return {
    id: has("GITHUB_CLIENT_ID"), secret: has("GITHUB_CLIENT_SECRET"), url: url!.origin, operator,
    // Only the tests change these: they bring their own stand-in for GitHub.
    github: site(env.GITHUB_URL)?.origin ?? "https://github.com", api: site(env.GITHUB_API_URL)?.origin ?? "https://api.github.com",
  }
}
