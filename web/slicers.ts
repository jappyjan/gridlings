// The slicers that can be told to open a file from an address, and how. Read in their source on
// 2026-12-25. PrusaSlicer is missing because it only accepts files from printables.com and thingiverse.com.

export type Slicer = {
  name: string
  scheme: string
  /** Has a scheme of its own on macOS, with the address right behind it */
  mac?: string
  /** Takes over the settings of a printer, so it gets the file for the one chosen in the menu */
  printer?: true
  /** Asks first whether this site can be trusted */
  trusts?: true
  /** Shows a window in which the colours get their filaments */
  matches?: true
}

export const SLICERS: Slicer[] = [
  { name: "Bambu Studio", scheme: "bambustudio", mac: "bambustudioopen", trusts: true, matches: true },
  { name: "OrcaSlicer", scheme: "orcaslicer", printer: true },
  { name: "Creality Print", scheme: "crealityprintlink" },
  { name: "ElegooSlicer", scheme: "elegooslicer" },
  { name: "Snapmaker Orca", scheme: "snapmaker-orca" },
  { name: "QIDI Studio", scheme: "qidistudio", mac: "qidistudioopen", trusts: true },
  { name: "Cura", scheme: "cura" },
]

export type System = "mac" | "mobile" | "other"

/** `mouse`: whether there is a mouse, trackpad or the like. A pen does not count: tablets have one too. */
export function systemOf({ userAgent, maxTouchPoints }: Pick<Navigator, "userAgent" | "maxTouchPoints">, mouse: boolean): System {
  if (/Android|iPhone|iPad|iPod/.test(userAgent)) return "mobile"
  // An iPad says it is a Mac, but no Mac has a touchscreen. Android tablets say they are a computer with Linux.
  if (/Macintosh/.test(userAgent)) return maxTouchPoints > 1 ? "mobile" : "mac"
  return /Linux/.test(userAgent) && maxTouchPoints > 0 && !mouse ? "mobile" : "other"
}

/** The address that makes the slicer open the file. */
export const slicerLink = (s: Slicer, file: string, system: System) =>
  system === "mac" && s.mac ? `${s.mac}://${encodeURIComponent(file)}` : `${s.scheme}://open?file=${encodeURIComponent(file)}`
