// Shows or changes what an account may have: node server/plan.ts <account ID> [free|unlimited]
// The person finds the ID on their account page. The running server notices by itself.
import { existsSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { FILE, STEPS } from "./database.ts"

const file = join(process.env.DATA_DIR ?? join(import.meta.dirname, "../data"), FILE)
const [id = "", plan] = process.argv.slice(2)
const stop = (text: string): never => { console.error(text); process.exit(1) }

if (!id || (plan && plan !== "free" && plan !== "unlimited")) stop("Use: node server/plan.ts <account ID> [free|unlimited]")
if (!existsSync(file)) stop(`There is no ${file}. Check DATA_DIR.`)
const db = new DatabaseSync(file, { timeout: 10_000 })
if (db.prepare("PRAGMA user_version").get()!.user_version !== STEPS.length) stop("The database belongs to another version of this program.")
// Whoever goes back to free still gets the whole read-only time to export everything.
if (plan) db.prepare("UPDATE accounts SET plan = ?1, free_since = CASE WHEN ?1 = 'free' AND plan <> 'free' THEN ?2 ELSE free_since END WHERE id = ?3").run(plan, Date.now(), id)
const a = db.prepare("SELECT plan, (SELECT count(*) FROM minis WHERE owner = accounts.id) AS minis FROM accounts WHERE id = ?").get(id) as { plan: string; minis: number } | undefined
db.close()
if (!a) stop(`There is no account ${id}.`)
else console.log(`${id}: ${a.plan === "unlimited" ? "unlimited, minis stay for as long as the person wants" : "free, with the usual limits"}. Minis: ${a.minis}.`)
