// What the public pages say: the start page and the guides. Only the server reads these texts, so they may be long.
// In them, **bold**, `code` and [links](start) work; a link leads to "start", to a guide by its name, or to an address.
// {=tool.mirror} becomes the text of the app with that key, so a guide always names a button as it is called.
// {n} goes by { one, other }, like in the texts of the app.
import type { Guide } from "../places.ts"
import type { Plural } from "../say.ts"

/** Pictures in a guide. Those that show the app are there once per language. */
export type Picture = "editor" | "parts" | "download" | "agent"
export type Block =
  | { h: string } | { p: string } | { list: readonly string[] } | { steps: readonly string[] } | { code: string }
  | { picture: Picture; alt: string; says: string }
export type GuideText = {
  /** For search results and the tab */
  title: string
  description: string
  heading: string
  lead: string
  /** One sentence about it, on the other pages */
  about: string
  blocks: readonly Block[]
}
export type Question = {
  ask: string
  answer: string | Plural
  /** Instead of `answer` on a site without accounts */
  without?: string
}
export type PublicTexts = {
  title: string
  description: string
  heading: string
  lead: string
  /** What the preview picture shows, for people who cannot see it */
  pictureSays: string
  empty: string
  file: string
  install: string
  shelf: string
  /** Below an example */
  size: string
  how: string
  steps: readonly { title: string; says: string }[]
  questions: string
  faq: readonly Question[]
  guides: string
  otherGuides: string
  startDrawing: string
  /** Leads to this page in the language it is written in, for people whose browser prefers that language */
  offer: string
  guide: Record<Guide, GuideText>
}
