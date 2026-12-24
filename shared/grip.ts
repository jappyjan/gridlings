// The spring fingers in the base that hold a mini upright without play.
//
//     ____________________________
//    |   ______________________   |   Seen from above. Along both long sides of the slot runs a
//    |  |__________  __________|  |   narrow pocket, which leaves two fingers rooted at its ends.
//    |   ______ ___||___ ______   |   Near their tips a bump reaches into the slot. The tab pushes
//    |  |                      |  |   the bumps back, and the fingers press on it from the front
//    |  |______    __    ______|  |   and from the back. That takes up the play, whatever the
//    |   __________||__________   |   printer made of the exact sizes, and keeps the tab in the
//    |  |______________________|  |   middle. The fingers bend inside their layers. Both sides
//    |____________________________|   are alike, so a mini looks the same from front and back.
import { up } from "./clip.ts"

/** Air around the tab beside the fit gap, per side */
export const ROOM = 0.05
/** How far a bump reaches into the slot: 0.35 mm more than the usual play */
const REACH = 0.5
/** Half the tip gap, and how far from the middle a bump ends */
const TIP = 0.25, BUMP = 1.75
/** Air behind the fingers. Also stops them before they break. */
const POCKET = 0.8
/** Air between a finger and the base where the finger is longer than the slot */
const SLIT = 0.5
/** Plastic left around the pocket */
const RIM = 1.6
/** How far a printer may be off per side: the fingers bend this much further, mm */
const OFF = 0.2
/** Bending strain that PLA survives */
const STRAIN = 0.035
const THIN = 0.85, STIFF = 1.5, LONGEST = 7.75

export type Grip = {
  /** Heights with how far the bumps reach into the slot there: wide at the top, so the tab finds its way in */
  levels: { z0: number; z1: number; bump: number }[]
  /** Lines the shape needs in the grid, to be mirrored */
  xs: number[]; ys: number[]
  /** Whether a point outside the slot is air because of the fingers */
  empty: (x: number, y: number) => boolean
}

/**
 * Fingers for a slot of half size sx, sy. `covers` says whether the base has plastic at a point.
 * Null if the base is too small for them: then the slot alone has to do.
 */
export function grip(sx: number, sy: number, gap: number, layer: number, height: number, covers: (x: number, y: number) => boolean): Grip | null {
  const push = Math.max(0.1, REACH - gap - ROOM), out = push + gap + ROOM
  for (let reach = LONGEST; ; reach -= 0.25) {
    const arm = reach - (TIP + BUMP) / 2, finger = Math.min(STIFF, (STRAIN * arm ** 2) / (1.5 * (push + OFF)))
    if (finger < THIN) return null
    const back = sy + finger, end = back + POCKET, corner = reach - 0.4
    if (![-1, 1].every((s) => covers(0, s * (end + RIM)) && covers(reach + RIM, s * (end + RIM)) && covers(-reach - RIM, s * (end + RIM)))) continue
    const z = [0, up(0.2, layer), up(1.8, layer), up(2.2, layer), up(2.6, layer), height]
    return {
      // The first layer bulges, so the bump starts a little further back.
      levels: [out - 0.25, out, out - 0.2, out - 0.4, 0].map((b, i) => ({ z0: z[i]!, z1: z[i + 1]!, bump: Math.max(0, +b.toFixed(3)) })),
      xs: [TIP, BUMP, corner, reach], ys: [sy - SLIT, back, back + 0.4, end],
      empty: (u, v) => {
        const x = Math.abs(u), y = Math.abs(v)
        if (x > reach || y > end) return false
        if (y > back) return x < corner || y > back + 0.4 // a step in the corner, where a finger would crack
        if (y > sy) return x < TIP
        return y > sy - SLIT && x > sx
      },
    }
  }
}

/** Whether a point in the slot belongs to a bump. */
export const inBump = (x: number, y: number, sy: number, bump: number) => Math.abs(x) > TIP && Math.abs(x) < BUMP && Math.abs(y) > sy - bump
