// Names people choose for themselves. The page and the server have to agree on what counts as one.
import { shorten } from "./doc.ts"

/** What whoever started or owns a mini is called without a name of their own. The server gives it; nobody can choose it. */
export const AUTHOR = "Author"
/** What people see instead in their own language. Nobody can choose these either, or they would pass as the author. */
export const GIVEN = ["Author", "Guest", "Urheber/in", "Gast", "Auteur/trice", "Invité/e", "Autor/a", "Invitado/a"].map((n) => n.toLowerCase())

/** Also in wide letters, and with characters in between that nobody can see. No blank may fit in two places, or some names take ages. */
const NUMBER = /[\s\p{Default_Ignorable_Code_Point}\p{Cf}]*(?:[(\uff08][\s\p{Nd}\p{Default_Ignorable_Code_Point}\p{Cf}]*(?:[)\uff09][\s\p{Default_Ignorable_Code_Point}\p{Cf}]*)?)+$/u
/** What a name looks like. Characters that nobody can see do not make it another one. */
export const looksLike = (name: string) => name.normalize("NFKC").replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}\u2800]/gu, "").replace(/\s+/g, " ").trim().toLowerCase()
/** Without a number at the end: that is for telling people of the same name apart. "" if nothing is left that can be seen. */
export function plain(v: unknown): string {
  const name = typeof v === "string" ? shorten(v, 24).replace(NUMBER, "") : ""
  return looksLike(name) ? name : ""
}
/** "" if it is none. "Guest" is what everybody without a name was called before, so it says nothing, in any language. */
export function chosenName(v: unknown): string {
  const name = plain(v)
  return GIVEN.includes(looksLike(name)) ? "" : name
}
/** Agents are never asked. They cannot pass as the author either, in any language. */
export const agentName = (v: unknown) => { const name = plain(v); return name && (looksLike(name) === "guest" || !GIVEN.includes(looksLike(name))) ? name : "Agent" }
