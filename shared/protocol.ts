import type { Doc, Op } from "./doc.ts"

export type Person = { id: string; name: string; kind: "human" | "agent"; colour: string }
/** One line of the history. Undoing keeps the line and flips `undone`. */
export type Entry = { id: number; by: Person; label: string; at: number; undone: boolean; stroke?: string }

/**
 * How long a mini stays. Times are in ms.
 * anonymous: nobody owns it. It is removed at `until`; `open`: whoever has the link may keep it.
 * kept: somebody owns it. Only the owner is told `until` when it can be changed.
 * locked: it can only be looked at and exported, and is deleted at `until`.
 */
export type Life = { state: "anonymous"; until?: number; open?: boolean } | { state: "kept"; until?: number } | { state: "locked"; until: number }

/** What GET /api/site says. */
export type Site = {
  /** Whether people can keep minis: "down" if the database cannot be used at the moment */
  accounts: "on" | "off" | "down"
  account?: { id: string; minis: number; unlimited: boolean }
  operator?: { name: string; address: string; contact: string }
  terms: { anonymousHours: number; minis: number; freeDays: number; lockedDays: number; backupDays: number }
  cloudflare: boolean
}
/** One mini in GET /api/gallery. No `doc`: its drawing is missing or damaged. */
export type Kept = { id: string; doc?: Doc; changed: number; life: Life | null }

export type ToServer =
  | { t: "hello"; id: string; name: string }
  | { t: "edit"; mid: string; ops: Op[]; label: string; stroke?: string; agent?: string }
  | { t: "undo"; entry: number; undone: boolean; mid?: string }
  | { t: "cursor"; at: [number, number] | null }
  | { t: "agent"; name: string }

export type ToClient =
  | { t: "welcome"; doc: Doc; rev: number; entries: Entry[]; people: Person[]; you: Person; unsaved?: boolean; life?: Life | null }
  | { t: "edit"; rev: number; ops: Op[]; entry: Entry; by: Person; mid?: string }
  /** `gone`: this line of the history and all older ones can no longer be undone. */
  | { t: "refused"; mid?: string; reason: string; gone?: number }
  /** Whether the server can store the drawing at the moment. */
  | { t: "saving"; ok: boolean }
  /** How long the mini stays has changed. */
  | { t: "life"; life: Life | null }
  /** The mini is gone. The connection closes right after. */
  | { t: "removed"; reason: string }
  | { t: "people"; people: Person[] }
  | { t: "cursor"; id: string; at: [number, number] | null }

/** Why the server closes a connection right after accepting it. The reason sent along is meant for people. */
export const CLOSED = { roomFull: 4001, visitorFull: 4002, serverFull: 4003, damaged: 4004, removed: 4005 } as const

// A page uses the time of its reader, like for every other date there. The server does not know it and says which one it uses.
const PAGE = "document" in globalThis, DATE = new Intl.DateTimeFormat("en", { day: "numeric", month: "long", year: "numeric", ...(!PAGE && { timeZone: "UTC" }) })
/** The same text for people and agents. The server decides; the page only says it earlier. */
export const lockedText = (life: Life & { state: "locked" }) =>
  `This mini is read-only because its free period has ended. It can still be viewed and exported until ${DATE.format(life.until)}${PAGE ? "" : " (UTC)"}, then it is deleted.`
