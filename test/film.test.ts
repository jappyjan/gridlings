import assert from "node:assert/strict"
import { test } from "node:test"
import * as THREE from "three"
import { STARTERS } from "../shared/starters.ts"
import { cast, LAST, put, type Actor } from "../web/film.ts"

const STEP = 0.5
type Solid = { a: Actor; min: THREE.Vector3; n: [number, number, number]; full: Uint8Array; points: THREE.Vector3[]; r: number }
/** Points all through the inside of a part: where a ray upwards has crossed its surface an odd number of times */
function fill(a: Actor): Solid {
  const meshes = a.o.children as THREE.Mesh[], box = new THREE.Box3()
  for (const m of meshes) { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox!) }
  const size = box.getSize(new THREE.Vector3()), n = [size.x, size.y, size.z].map((v) => Math.max(1, Math.round(v / STEP))) as Solid["n"]
  const full = new Uint8Array(n[0] * n[1] * n[2]), points: THREE.Vector3[] = []
  // Slightly off the grid, so that no ray runs along an edge
  const px = (i: number) => box.min.x + (i + 0.5) * STEP + 0.0131, py = (j: number) => box.min.y + (j + 0.5) * STEP + 0.0077, pz = (l: number) => box.min.z + (l + 0.5) * STEP
  for (const m of meshes) {
    const p = m.geometry.getAttribute("position"), index = m.geometry.index!, hits = new Map<number, number[]>()
    for (let q = 0; q < index.count; q += 3) {
      const [A, B, C] = [0, 1, 2].map((e) => new THREE.Vector3().fromBufferAttribute(p, index.getX(q + e))) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]
      const det = (B.y - C.y) * (A.x - C.x) + (C.x - B.x) * (A.y - C.y)
      if (Math.abs(det) < 1e-9) continue
      const range = (low: number, high: number, from: number, most: number) => [Math.max(0, Math.floor((low - from) / STEP) - 1), Math.min(most - 1, Math.ceil((high - from) / STEP) + 1)] as const
      const [i0, i1] = range(Math.min(A.x, B.x, C.x), Math.max(A.x, B.x, C.x), box.min.x, n[0]), [j0, j1] = range(Math.min(A.y, B.y, C.y), Math.max(A.y, B.y, C.y), box.min.y, n[1])
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const u = ((B.y - C.y) * (px(i) - C.x) + (C.x - B.x) * (py(j) - C.y)) / det, v = ((C.y - A.y) * (px(i) - C.x) + (A.x - C.x) * (py(j) - C.y)) / det
        if (u < 0 || v < 0 || u + v > 1) continue
        const k = j * n[0] + i
        hits.set(k, [...(hits.get(k) ?? []), u * A.z + v * B.z + (1 - u - v) * C.z])
      }
    }
    for (const [k, zs] of hits) for (let l = 0; l < n[2]; l++) if (zs.filter((z) => z > pz(l)).length % 2) full[l * n[0] * n[1] + k] = 1
  }
  full.forEach((on, at) => { if (on) points.push(new THREE.Vector3(px(at % n[0]), py(Math.floor(at / n[0]) % n[1]), pz(Math.floor(at / n[0] / n[1])))) })
  return { a, min: box.min, n, full, points, r: Math.max(...points.map((p) => p.length())) }
}

test("in the film on the start page no part passes through another one or the print bed", () => {
  const { actors } = cast(STARTERS.axolotl!), solids = actors.map(fill), v = new THREE.Vector3(), to = new THREE.Matrix4()
  assert.equal(solids.length, 7, "two halves, the base and four clips")
  for (const s of solids) assert.ok(s.points.length > 100, `${s.a.name} is filled`)
  const inside = (s: Solid, o: Solid) => {
    if (s.a.o.position.distanceTo(o.a.o.position) > s.r + o.r) return 0
    to.copy(o.a.o.matrixWorld).invert().multiply(s.a.o.matrixWorld)
    return s.points.filter((p) => {
      const [i, j, l] = v.copy(p).applyMatrix4(to).sub(o.min).divideScalar(STEP).toArray().map(Math.floor) as [number, number, number]
      return i >= 0 && j >= 0 && l >= 0 && i < o.n[0] && j < o.n[1] && l < o.n[2] && o.full[(l * o.n[1] + j) * o.n[0] + i]
    }).length
  }
  let met = 0
  for (let step = 0; step <= LAST * 50; step++) {
    const t = step / 50
    put(actors, t)
    for (const s of solids) s.a.o.updateMatrixWorld(true)
    const on = solids.filter((s) => s.a.o.visible)
    for (const s of on) {
      // The drawing stands on the ground at first, and what plugs into the base is cut off there.
      if (t > 1.3) assert.equal(s.points.filter((p) => v.copy(p).applyMatrix4(s.a.o.matrixWorld).y < -0.05).length, 0, `${s.a.name} stays above the bed at ${t}`)
      for (const o of on) {
        if (solids.indexOf(s) <= solids.indexOf(o)) continue
        const [small, large] = s.points.length < o.points.length ? [s, o] : [o, s], many = inside(small, large), names = `${small.a.name} and ${large.a.name}`
        // Springs grip where they are meant to, once the parts are together: a sliver of overlap, on this coarse grid too.
        const grips = (t > 3.3 && names.includes("clip") && !names.includes("base")) || (t > 3.7 && names.includes("base") && !names.includes("clip"))
        if (grips) met = Math.max(met, many)
        assert.ok(many <= (grips ? 4 / STEP ** 3 : 0), `${names} at ${t}: ${many} points`)
      }
    }
  }
  assert.ok(met > 0, "the test does notice contact")
})
