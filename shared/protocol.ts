import type { Doc, Op } from "./doc.ts"
import type { Prices } from "./plans.ts"
import type { Said } from "./say.ts"

export type Person = { id: string; name: string; kind: "human" | "agent"; colour: string }
/**
 * One line of the history. Undoing keeps the line and flips `undone`. `turnedBy`: the name of somebody else who undid or
 * redid it last. `restored`: it went back to the version from that time. `label` is English, for agents and for pages from
 * before there were languages. `say` is the same for everybody else, who read it in their own language; labels nobody
 * knows, such as those of agents, have none.
 */
export type Entry = { id: number; by: Person; label: string; say?: Said; at: number; undone: boolean; stroke?: string; turnedBy?: string; restored?: number }
/** An earlier version. `before`: how it was right before somebody restored another one. */
export type Version = { id: number; at: number; before?: true }
/** How many people and agents may draw, and how many pages only look */
export type Counts = { drawing: number; watching: number }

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
  /** Only if anything is or was sold here. `prices`: what is on sale, maybe nothing any more. `copied`: there are copies of payments in the owner's bookkeeping. */
  shop?: { prices: Prices; copied?: boolean }
}
/** One mini in GET /api/gallery. No `doc`: its drawing is missing or damaged. */
export type Kept = { id: string; doc?: Doc; changed: number; life: Life | null }

export type ToServer =
  /**
   * `secret` proves who somebody is, and is sent nowhere else. Whoever only looks does not send it. `started`: secrets that may show
   * that this browser started the mini. Everybody but its author needs a `name`.
   */
  | { t: "hello"; secret?: string; name?: string; started?: string[] }
  /** What it is called in the history: `say`, or for agents a `label` */
  | { t: "edit"; mid: string; ops: Op[]; label?: string; say?: Said; stroke?: string; agent?: string }
  | { t: "undo"; entry: number; undone: boolean; mid?: string; agent?: string }
  | { t: "cursor"; at: [number, number] | null }
  | { t: "agent"; name: string }
  /** Which earlier versions there are */
  | { t: "versions" }
  /** What some of them look like, at most VERSIONS_AT_ONCE */
  | { t: "version"; ids: number[] }
  | { t: "restore"; id: number }

export const VERSIONS_AT_ONCE = 12

/** A reason to tell a person: a code to say in their language, and the same in English for pages that do not know it. */
export type Told = { reason: string; say?: Said }

/** To those who may draw. `agent` is the id of the agent in this page; `view` the link for looking only. */
export type ToClient =
  | { t: "welcome"; doc: Doc; rev: number; entries: Entry[]; people: Person[]; you: Person; agent: string; view?: string; counts: Counts; unsaved?: boolean; life?: Life | null; watchers?: string[] }
  | { t: "edit"; rev: number; ops: Op[]; entry: Entry; by: Person; mid?: string }
  /** `gone`: this line of the history and all older ones can no longer be undone. */
  | ({ t: "refused"; mid?: string; gone?: number } & Told)
  /** Whether the server can store the drawing at the moment. */
  | { t: "saving"; ok: boolean }
  /** How long the mini stays has changed. */
  | { t: "life"; life: Life | null }
  /** The mini is gone. The connection closes right after. */
  | ({ t: "removed" } & Told)
  | Closing
  | { t: "people"; people: Person[] }
  | { t: "cursor"; id: string; at: [number, number] | null }
  | ({ t: "here" } & Counts)
  /** The names of those who only look, one for each page. Only the author is told, and knows by it that they are the author. */
  | { t: "watchers"; names?: string[] }
  /** The link for looking only has changed. */
  | { t: "links"; view?: string }
  | { t: "versions"; list: Version[] }
  /** No `doc`: this one is gone or damaged. */
  | { t: "version"; id: number; doc?: Doc }

/** To those who only look. Nothing here may ever name a person, the history, the owner or the edit link. */
export type ToViewer =
  /** `author`: only to the author, who may look without a name. */
  | ({ t: "show"; doc: Doc; rev: number; author?: true } & Counts)
  | { t: "change"; rev: number; ops: Op[] }
  | ({ t: "here" } & Counts)
  | ({ t: "refused" } & Told)
  | ({ t: "removed" } & Told)
  | Closing

/** Sent right before the server closes the connection, because the reason that goes with closing has room for 123 bytes only. */
export type Closing = { t: "closing"; say: Said }

/** Why the server closes a connection right after accepting it. The reason sent along is English, see Closing. */
export const CLOSED = { roomFull: 4001, visitorFull: 4002, serverFull: 4003, damaged: 4004, removed: 4005, replaced: 4006, nameless: 4007 } as const

/** The same text for people and agents. The server decides; the page only says it earlier. */
export const lockedText = (life: Life & { state: "locked" }): Said => ["life.locked", { date: { date: life.until } }]
