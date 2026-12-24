import type { Doc, Op } from "./doc.ts"

export type Person = { id: string; name: string; kind: "human" | "agent"; colour: string }
/** One line of the history. Undoing keeps the line and flips `undone`. */
export type Entry = { id: number; by: Person; label: string; at: number; undone: boolean; stroke?: string }

export type ToServer =
  | { t: "hello"; id: string; name: string }
  | { t: "edit"; mid: string; ops: Op[]; label: string; stroke?: string; agent?: string }
  | { t: "undo"; entry: number; undone: boolean; mid?: string }
  | { t: "cursor"; at: [number, number] | null }
  | { t: "agent"; name: string }

export type ToClient =
  | { t: "welcome"; doc: Doc; rev: number; entries: Entry[]; people: Person[]; you: Person; unsaved?: boolean }
  | { t: "edit"; rev: number; ops: Op[]; entry: Entry; by: Person; mid?: string }
  /** `gone`: this line of the history and all older ones can no longer be undone. */
  | { t: "refused"; mid?: string; reason: string; gone?: number }
  /** Whether the server can store the drawing at the moment. */
  | { t: "saving"; ok: boolean }
  | { t: "people"; people: Person[] }
  | { t: "cursor"; id: string; at: [number, number] | null }

/** Why the server closes a connection right after accepting it. The reason sent along is meant for people. */
export const CLOSED = { roomFull: 4001, visitorFull: 4002, serverFull: 4003, damaged: 4004 } as const
