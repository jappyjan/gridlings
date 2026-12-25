// Temporary links to a print file, for slicers. They have no cookies, may ask more than once and log
// the address, so it must work by itself, but never contain the mini's own link, with which one can draw.
import { randomBytes } from "node:crypto"
import { LIMITS, Refusal, Slots } from "./limits.ts"

/** `link`: the link of the mini it was made with, for rooms.enter(). If the owner replaces that one, this ends too. */
type PrintLink = { link: string; orca?: string; until: number; release: () => void }

export class PrintLinks {
  /** The oldest first. In memory only: a restart ends them all. */
  #links = new Map<string, PrintLink>()
  #slots = new Slots(LIMITS.visitorPrintLinks, LIMITS.printLinks)

  /** Returns the code of a new link. `orca`: a key of ORCA_PRINTERS */
  add(who: string, link: string, orca?: string): string {
    for (const [code, l] of this.#links) {
      if (l.until > Date.now()) break
      this.#links.delete(code)
      l.release()
    }
    const release = this.#slots.take(who)
    if (release === "visitor") throw new Refusal(429, `Too many print links from your address (${who}). Try again in ${LIMITS.printLinkMs / 60_000} minutes, or use the normal download.`, LIMITS.printLinkMs / 1000)
    if (release === "total") throw new Refusal(503, "The server is very busy. Try again in a few minutes, or use the normal download.", 120)
    const code = randomBytes(16).toString("hex")
    this.#links.set(code, { link, orca, until: Date.now() + LIMITS.printLinkMs, release })
    return code
  }
  /** Null if there never was such a link, or its time is over. */
  find(code: string): Pick<PrintLink, "link" | "orca"> | null {
    const l = this.#links.get(code)
    return l && l.until > Date.now() ? l : null
  }
}
