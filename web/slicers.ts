// The slicers that can be told to open a file from an address, and how. Read in their source on
// 2026-12-25. PrusaSlicer is missing because it only accepts files from printables.com and thingiverse.com.

type Slicer = {
  name: string
  scheme: string
  /** Has a scheme of its own on macOS, with the address right behind it */
  mac?: string
  /** What to expect there, if it is known */
  hint?: string
}
const ASKS = "If it asks whether you trust this site, choose Yes to continue."

export const SLICERS: Slicer[] = [
  { name: "Bambu Studio", scheme: "bambustudio", mac: "bambustudioopen", hint: `${ASKS} Then click Next, Complete All, Confirm to match the filaments.` },
  { name: "OrcaSlicer", scheme: "orcaslicer" },
  { name: "Creality Print", scheme: "crealityprintlink" },
  { name: "ElegooSlicer", scheme: "elegooslicer" },
  { name: "Snapmaker Orca", scheme: "snapmaker-orca" },
  { name: "QIDI Studio", scheme: "qidistudio", mac: "qidistudioopen", hint: ASKS },
  { name: "Cura", scheme: "cura" },
]

export type System = "mac" | "mobile" | "other"

/** `mouse`: whether there is a mouse, trackpad or the like */
export function systemOf({ userAgent, maxTouchPoints }: Pick<Navigator, "userAgent" | "maxTouchPoints">, mouse: boolean): System {
  if (/Android|iPhone|iPad|iPod/.test(userAgent)) return "mobile"
  // An iPad says it is a Mac, but no Mac has a touchscreen. Android tablets say they are a computer with Linux.
  if (/Macintosh/.test(userAgent)) return maxTouchPoints > 1 ? "mobile" : "mac"
  return /Linux/.test(userAgent) && maxTouchPoints > 0 && !mouse ? "mobile" : "other"
}

/** The address that makes the slicer open the file. */
export const slicerLink = (s: Slicer, file: string, system: System) =>
  system === "mac" && s.mac ? `${s.mac}://${encodeURIComponent(file)}` : `${s.scheme}://open?file=${encodeURIComponent(file)}`
