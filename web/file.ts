// Minis as files. Apart from site.ts, so that the start page can come without the code for pictures.
import { fileName, type Doc } from "../shared/doc.ts"
import { toPicture } from "../shared/picture.ts"
import { el } from "./dom.ts"

export function download(data: BlobPart, name: string, type: string) {
  const href = URL.createObjectURL(new Blob([data], { type }))
  el("a", { href, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(href), 60_000)
}
export const plainName = (d: Doc) => fileName(d).replace(/\.3mf$/, "")
/** The second part of the name tells it from other pictures. */
export const ENDING = ".gridlings.png"
export const saveAsFile = (d: Doc) => download(toPicture(d), plainName(d) + ENDING, "image/png")
