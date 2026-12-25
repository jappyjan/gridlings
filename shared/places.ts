// The addresses of the public pages: a start page and three guides, each in every language. English has no prefix.
import { isLang, type Lang } from "./say.ts"

export const GUIDES = ["pixel-art-to-3d-print", "multicolour-3mf-bambu-studio-orcaslicer", "draw-with-ai-agents"] as const
export type Guide = (typeof GUIDES)[number]
export type Place = { lang: Lang; guide?: Guide }

export const addressOf = ({ lang, guide }: Place) => (lang === "en" ? "" : `/${lang}`) + (guide ? `/guides/${guide}` : lang === "en" ? "/" : "")
/** Null for everything that is not exactly one of them */
export function placeOf(path: string): Place | null {
  const [, prefix, guide] = /^(?:\/(\w\w)(?=\/|$))?(?:\/|\/guides\/([\w-]+))?$/.exec(path) ?? []
  const place = { lang: prefix ?? "en", ...(guide && { guide }) } as Place
  return isLang(place.lang) && (!guide || GUIDES.includes(guide as Guide)) && addressOf(place) === path ? place : null
}
