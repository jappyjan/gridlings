// Ties the committed pictures to what they show: test/pictures.test.ts fails if a starter changed and its picture did not.
import { createHash } from "node:crypto"
import type { Doc } from "../shared/doc.ts"

export const PICTURES = new URL("../web/public/pictures/", import.meta.url).pathname
export type Stamp = { pictures: Record<string, { w: number; h: number; hash: string }>; drawings: Record<string, string> }
export const hashOf = (data: Buffer | string) => createHash("sha256").update(data).digest("hex").slice(0, 12)
/** Everything that can be seen: not the names, which every language has its own of */
export const looksLike = (d: Doc) => hashOf(JSON.stringify([d.w, d.h, d.cells, d.palette.map((s) => [s.key, s.hex, s.height]), Object.entries(d.print).sort()]))
