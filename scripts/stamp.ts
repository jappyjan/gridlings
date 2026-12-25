// Ties the committed pictures to what they show: test/pictures.test.ts fails if a starter or the download menu changed and its picture did not.
import { createHash } from "node:crypto"
import "../server/words.ts" // the texts of all languages
import type { Doc } from "../shared/doc.ts"
import { template, type Key, type Lang } from "../shared/say.ts"

export const PICTURES = new URL("../web/public/pictures/", import.meta.url).pathname
export type Stamp = { pictures: Record<string, { w: number; h: number; hash: string }>; drawings: Record<string, string>; menus: Record<string, string> }
export const hashOf = (data: Buffer | string) => createHash("sha256").update(data).digest("hex").slice(0, 12)
/** Everything that can be seen: not the names, which every language has its own of */
export const looksLike = (d: Doc) => hashOf(JSON.stringify([d.w, d.h, d.cells, d.palette.map((s) => [s.key, s.hex, s.height]), Object.entries(d.print).sort()]))
/** What the download menu says in the guides' picture of it */
const MENU: Key[] = ["head.share", "get.button", "get.bambu", "get.bambuWhy", "get.orcaWhy", "get.printer", "get.for", "get.openIn", "get.openHow", "get.openOne", "save.file", "get.fileWhy"]
export const menuSays = (lang: Lang) => hashOf(JSON.stringify(MENU.map((k) => template(lang, k))))
