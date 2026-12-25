// Once a minute: removes what nobody kept and what has run out. What may go is decided in
// accounts.ts, and rooms.ts makes sure that nobody is using it.
import type { Accounts } from "./accounts.ts"
import type { Billing } from "./billing.ts"
import { complain } from "./limits.ts"
import type { Rooms } from "./rooms.ts"

export const EVERY_MS = 60_000

export async function tidyUp(rooms: Rooms, accounts: Accounts) {
  accounts.check()
  accounts.purge()
  rooms.tellLives()
  for (const id of accounts.past()) await rooms.forget(id)
  for (const id of accounts.decided()) await rooms.finishRemoval(id)
  for (const id of accounts.candidates()) await rooms.expire(id)
}

/** `billing` has the same rhythm. It never waits for the minis, nor they for the payment provider. */
export function removeInTime(rooms: Rooms, accounts: Accounts, billing: Billing) {
  let busy = false
  const run = async () => {
    if (busy) return
    busy = true
    try { await tidyUp(rooms, accounts) } catch (e) { complain("tidy", "Could not remove old minis, will try again:", e) } finally { busy = false }
  }
  setInterval(() => { void run(); void billing.work() }, EVERY_MS).unref()
  // What was decided before the last stop
  void run()
  void billing.work()
}
