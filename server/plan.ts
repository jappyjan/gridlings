// Shows or changes what an account may have: node server/plan.ts <account ID> [free|unlimited|charged-back]
// free and unlimited are what you grant. A plan somebody paid for is separate, and is only shown. charged-back ends it.
// The person finds the ID on their account page. The running server notices by itself.
import { existsSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { startsOver } from "../shared/plans.ts"
import { FILE, STEPS } from "./database.ts"

const file = join(process.env.DATA_DIR ?? join(import.meta.dirname, "../data"), FILE)
const [id = "", plan] = process.argv.slice(2)
const stop = (text: string): never => { console.error(text); process.exit(1) }

if (!id || (plan && !["free", "unlimited", "charged-back"].includes(plan))) stop("Use: node server/plan.ts <account ID> [free|unlimited|charged-back]")
if (!existsSync(file)) stop(`There is no ${file}. Check DATA_DIR.`)
const db = new DatabaseSync(file, { timeout: 10_000 })
if (db.prepare("PRAGMA user_version").get()!.user_version !== STEPS.length) stop("The database belongs to another version of this program.")
const now = Date.now()
if (plan === "charged-back") {
  // The running server does the rest: it ends the plan, removes the card and writes a mail.
  const { changes } = db.prepare("UPDATE contracts SET disputed_at = ? WHERE account = ? AND state = 'active'").run(now, id)
  if (!changes) stop(`The account ${id} has no paid plan.`)
  console.log("The paid plan ends within a minute, if the server is running.")
} else if (plan) {
  // Whoever goes back to free still gets the whole read-only time to export everything.
  const { changes } = db.prepare("UPDATE accounts SET plan = ?1, free_since = CASE WHEN ?1 = 'free' AND plan <> 'free' THEN ?2 ELSE free_since END WHERE id = ?3 AND plan <> ?1").run(plan, now, id)
  // After a subscription all minis start over with their free time. If one ended while this was granted, that is now.
  const last = db.prepare("SELECT why FROM contracts WHERE account = ? AND started_at IS NOT NULL ORDER BY state = 'active' DESC, ended_at DESC LIMIT 1").get(id)
  if (plan === "free" && changes && startsOver(last?.why)) db.prepare("UPDATE minis SET kept_at = ? WHERE owner = ? AND kept_at IS NOT NULL").run(now, id)
}
const a = db.prepare("SELECT plan, (SELECT count(*) FROM minis WHERE owner = accounts.id) AS minis FROM accounts WHERE id = ?").get(id) as { plan: string; minis: number } | undefined
const paid = db.prepare("SELECT id, plan, price, country, provider, paid_until, ends_at, failing_since FROM contracts WHERE account = ? AND state = 'active'").get(id) as { id: string; plan: string; price: number; country: string; provider: string; paid_until: number | null; ends_at: number | null; failing_since: number | null } | undefined
db.close()
if (!a) stop(`There is no account ${id}.`)
else console.log(`${id}: ${a.plan === "unlimited" ? "unlimited, minis stay for as long as the person wants" : `free, with the usual limits${paid ? ", but it is still paid for" : ""}`}. Minis: ${a.minis}.`)
const day = (at: number) => new Date(at).toISOString().slice(0, 10)
if (paid) console.log(`Paid plan ${paid.id}: ${paid.plan}, €${(paid.price / 100).toFixed(2)}, ${paid.provider}, ${paid.country}${paid.paid_until ? `, paid until ${day(paid.paid_until)}` : ""}${paid.ends_at ? `, cancelled, ends ${day(paid.ends_at)}` : ""}${paid.failing_since ? ", the last charge failed" : ""}.`)
