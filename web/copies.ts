// Copies of the recent minis on this device, to look at without a connection. A copy holds the drawing, when it was seen
// and when it will be removed: nobody's name, no history, and no other link to the mini than the one it was opened with.
import { fromFile, toFile, type Doc } from "../shared/doc.ts"
import type { Life } from "../shared/protocol.ts"
import { COPY, read, recent, write } from "./dom.ts"
import type { Live } from "./live.ts"
import { ask } from "./site.ts"

export type Copy = { doc: Doc; at: number; until?: number }
export const copies = {
  of(link: string): Copy | null {
    const c = read<any>(COPY + link, null)
    try { return c && { doc: fromFile(c.file), at: Number(c.at) || 0, ...(c.until && { until: Number(c.until) }) } } catch { return null }
  },
  /** Without room for it the older copy stays, and everything else works as ever. */
  keep(link: string, { doc, at, until }: Copy) {
    if (!recent.list().some((r) => r.id === link)) return
    // The server opens slightly damaged drawings that a file may not hold.
    try { write(COPY + link, { file: JSON.parse(toFile(doc)), at, until }) } catch { /* the older copy stays */ }
  },
  drop(link: string) { try { localStorage.removeItem(COPY + link) } catch { /* private mode */ } },
}

/** As long as a mini is open its copy follows: shortly after every change, and when the page is left. */
export function follow(live: Live, id: string) {
  let timer = 0, at = Date.now()
  const save = () => {
    clearTimeout(timer)
    timer = 0
    if (live.removed || live.moving) return
    const { life } = live
    copies.keep(id, { doc: live.doc, at, ...(life?.until && life.state !== "kept" && { until: life.until }) })
  }
  const leave = () => {
    if (live.removed || live.moving) return
    if (live.online) at = Date.now()
    recent.add(id, live.doc.name)
    save()
  }
  leave()
  for (const what of ["doc", "life"] as const) live.on(what, () => { at = Date.now(); timer ||= window.setTimeout(save, 1000) })
  addEventListener("pagehide", leave)
  // The last that a phone tells of an app that is swiped away
  document.addEventListener("visibilitychange", () => { if (document.hidden) leave() })
}

/** What the server says about a recent mini. Null: this link opens nothing any more. */
export type Fate = { life: Life | null } | { gone: string } | null
/** Asks about all recent minis, and forgets the copies of those that are gone. Null if there is no answer, which costs no copy. */
export async function checkRecent(): Promise<Record<string, Fate> | null> {
  const links = recent.list().map((r) => r.id)
  if (!links.length) return {}
  const found = await ask<Record<string, Fate>>("GET", `/api/minis?ids=${links.join(",")}`).catch(() => null)
  if (found) for (const link of links) if (found[link] === null || (found[link] && "gone" in found[link])) copies.drop(link)
  return found
}
