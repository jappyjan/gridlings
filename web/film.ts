// The film on the start page: how a mini is made, as a function of one number.
// 0 flat drawing, 1 colours raised, 2 on the print bed, 3 taken apart, 4 finished
// Parts take turns and keep clear of each other. test/film.test.ts measures that on the real solids.
// It brings three.js with it, so the start page only loads it once somebody scrolls.
import * as THREE from "three"
import { BASE_THICKNESS, build, layout, type Body } from "../shared/solid.ts"
import type { Doc } from "../shared/doc.ts"
import type { Room } from "./home.ts"
import { mesh, stage } from "./preview.ts"

export const LAST = 4, TALLER = 3
const { smootherstep, lerp } = THREE.MathUtils
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
type Track = (t: number) => number
/** Rests at every value and glides to the next: from, value, [start, end, value]... */
const track = (first: number, ...moves: [from: number, to: number, value: number][]): Track => (t) => {
  let v = first
  for (const [a, b, next] of moves) { if (t <= a) break; v = lerp(v, next, smootherstep(t, a, b)) }
  return v
}
type Moves = { x: Track; y: Track; z: Track; pitch: Track; yaw?: Track; roll?: Track; deep: Track }
export type Actor = { name: string; o: THREE.Group; moves: Moves; drop: number }

const LYING = -Math.PI / 2, APART = 13, ABOVE = 9

export function cast(d: Doc): { actors: Actor[]; bed: [number, number] } {
  const model = build(d)!, { foot, clips } = model, { places, size } = layout(model), actors: Actor[] = []
  const onBed = (b: Body, x: number, y: number) => { const at = places.find((q) => q.body === b)!; return V(at.x - b.origin[0] - size[0] / 2 + x, 0, size[1] / 2 - at.y + b.origin[1] - y) }
  /** Parts turn around the middle of their back, not around a far corner. */
  const add = (name: string, parts: THREE.Mesh[], mid: THREE.Vector3, moves: Moves, drop = 0) => {
    for (const p of parts) p.geometry.translate(-mid.x, -mid.y, -mid.z)
    actors.push({ name, o: new THREE.Group().add(...parts), moves, drop })
  }
  const middle = (b: Body) => V(b.origin[0] + b.size[0] / 2, b.origin[1] + b.size[1] / 2)

  const f = middle(model.front), fb = onBed(model.front, f.x, f.y), half = model.front.size[1] / 2, high = half + 9
  const up = f.y - foot.y, over = up + BASE_THICKNESS + ABOVE
  add("front", model.front.parts.map(mesh), f, {
    x: track(f.x - foot.x, [1.3, 1.75, fb.x], [2.35, 2.7, f.x - foot.x]),
    y: track(up, [1.08, 1.4, high], [1.6, 1.92, 0], [2.06, 2.34, high], [2.6, 2.85, over], [3.55, 3.92, over - ABOVE]),
    z: track(0, [1.3, 1.75, fb.z], [2.1, 2.42, 30], [2.62, 2.88, APART], [3.08, 3.5, 0]),
    pitch: track(0, [1.3, 1.7, LYING], [2.14, 2.42, 0]),
    deep: track(0.02, [0.1, 0.9, TALLER], [1.05, 1.5, 1]),
  })
  const back = model.back!, b = middle(back), bb = onBed(back, b.x, b.y), bx = d.w * d.print.pixel - foot.x - b.x
  add("back", back.parts.map(mesh), b, {
    x: track(bb.x, [2.35, 2.7, bx]),
    y: track(0, [2.06, 2.34, high], [2.6, 2.85, over], [3.55, 3.92, over - ABOVE]),
    z: track(bb.z, [2.1, 2.4, -38], [2.66, 2.9, -APART], [3.08, 3.5, 0]),
    pitch: track(LYING, [2.14, 2.42, 0]),
    yaw: track(0, [2.36, 2.68, Math.PI]),
    deep: track(0, [1.6, 1.88, 1]),
  })
  const base = model.base!, s = middle(base), sb = onBed(base, s.x, s.y)
  add("base", base.parts.map(mesh), s, {
    x: track(sb.x, [2.36, 2.74, s.x]), y: () => 0, z: track(sb.z, [2.36, 2.74, -s.y]), pitch: () => LYING, deep: track(0, [1.68, 1.92, 1]),
  })
  clips?.at.forEach(({ x, y, turned }, i) => {
    const m = mesh(clips.body.parts[i]!)
    m.geometry.computeBoundingBox()
    const mid = m.geometry.boundingBox!.getCenter(V()), from = onBed(clips.body, mid.x, mid.y), tx = x - foot.x, ty = y + BASE_THICKNESS + ABOVE - foot.y
    // They line up beside the figure first, then slide in between the halves.
    add(`clip ${i}`, [m], mid, {
      x: track(from.x, [2.3, 2.62, tx + 46], [2.74, 2.96, tx]),
      y: track(mid.z, [2.1, 2.5, ty], [3.55, 3.92, ty - ABOVE]),
      z: track(from.z, [2.3, 2.62, 0]),
      pitch: track(LYING, [2.3, 2.6, 0]), roll: track(0, [2.3, 2.6, turned ? Math.PI / 2 : 0]),
      deep: track(0, [1.74, 1.95, 1]),
    }, mid.z)
  })
  return { actors, bed: size }
}

const turn = new THREE.Euler(0, 0, 0, "YXZ")
export function put(actors: Actor[], t: number) {
  for (const { o, moves: m, drop } of actors) {
    const deep = m.deep(t)
    o.visible = deep > 0.004
    o.scale.set(1, 1, Math.max(0.004, deep))
    // On the bed parts grow upwards, layer by layer, as they are printed.
    o.position.set(m.x(t), m.y(t) - drop * (1 - Math.min(1, deep)), m.z(t))
    o.quaternion.setFromEuler(turn.set(m.pitch(t), m.yaw?.(t) ?? 0, m.roll?.(t) ?? 0))
  }
}

function film(d: Doc) {
  const { actors, bed } = cast(d), scene = stage(2048), cam = new THREE.PerspectiveCamera(24, 1, 1, 3000)
  const from = [V(0, 0.02, 1), V(-0.95, 0.42, 0.9), V(0, 1, 0.6), V(-1, 0.32, 0.62), V(-0.55, 0.32, 1)].map((v) => v.normalize())
  const table = new THREE.Mesh(new THREE.BoxGeometry(bed[0] + 16, 2, bed[1] + 20), new THREE.MeshStandardMaterial({ color: "#3a4147", roughness: 0.9, transparent: true }))
  table.position.y = -1.1
  table.receiveShadow = true
  const front = new THREE.DirectionalLight("#ffffff", 0.35)
  front.position.set(0, 10, 100)
  scene.add(front, table, ...actors.map((a) => a.o))
  // What plugs into the base later stays out of sight as long as the drawing stands on the ground.
  const ground = new THREE.Plane(V(0, 1, 0), -0.03)
  for (const m of actors[0]!.o.children as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[]) { m.material.clippingPlanes = [ground]; m.material.clipShadows = true }
  const key = scene.children.find((l): l is THREE.DirectionalLight => l instanceof THREE.DirectionalLight && l.castShadow)!
  Object.assign(key.shadow.camera, { left: -95, right: 95, top: 95, bottom: -95 })
  const looks = from.map((_, i) => {
    put(actors, i)
    const box = new THREE.Box3()
    for (const a of actors) if (a.o.visible) box.expandByObject(a.o)
    const { min, max } = box, centre = box.getCenter(V())
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => V(n & 1 ? max.x : min.x, n & 2 ? max.y : min.y, n & 4 ? max.z : min.z).sub(centre))
    return { centre, corners, r: box.getBoundingSphere(new THREE.Sphere()).radius * (i === 2 ? 1.2 : 0.94) }
  })
  /** From how far away look i just fits */
  const far = (i: number, close: boolean) => {
    const up = Math.tan((cam.fov / 2) * (Math.PI / 180)), { r, corners } = looks[i]!
    // The flat drawing keeps its size: it takes over from the one on the page.
    if (!close || !i) return r / Math.sin(Math.atan(up * Math.min(1, cam.aspect)))
    const z = from[i]!, x = V(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x)
    return (i === 2 ? 1.17 : 1.06) * Math.max(...corners.map((c) => c.dot(z) + Math.max(Math.abs(c.dot(x)) / cam.aspect, Math.abs(c.dot(y))) / up))
  }
  return { scene, cam, see(t: number, close = false) {
    put(actors, t)
    // Squeezed flat, the colours lie so close together that their shadows shimmer.
    key.shadow.intensity = smootherstep(t, 0.05, 0.4)
    table.material.opacity = smootherstep(t, 1.3, 1.65) * (1 - smootherstep(t, 2.4, 2.7))
    table.visible = table.material.opacity > 0
    const i = Math.min(LAST - 1, Math.floor(t)), f = smootherstep(t - i, 0, 1), a = looks[i]!, b = looks[i + 1]!
    // While parts are in the air the camera steps back a little.
    const back = lerp(far(i, close), far(i + 1, close), f) * (1 + (i === 2 ? 0.22 : i === 1 ? 0.12 : 0) * Math.sin(Math.PI * (t - i)) ** 2)
    const centre = a.centre.clone().lerp(b.centre, f)
    cam.position.copy(from[i]!).lerp(from[i + 1]!, f).normalize().multiplyScalar(back).add(centre)
    cam.lookAt(centre)
  } }
}

/** Shows the film in this canvas, always at the moment that `wanted` names. `room` is where the figure stands meanwhile. */
export function play(d: Doc, canvas: HTMLCanvasElement, wanted: () => number, room: (t: number) => Room, still: () => boolean) {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }), { scene, cam, see } = film(d)
  gl.shadowMap.enabled = gl.localClippingEnabled = true
  gl.setPixelRatio(Math.min(devicePixelRatio, 2))
  let now = still() ? wanted() : 0, last = 0, running = false
  const show = () => {
    const r = room(now)
    cam.aspect = r.w / r.h
    // The figure stands in its room, but parts that fly past are not cut off there.
    cam.setViewOffset(r.w, r.h, -r.x, -r.y, canvas.clientWidth, canvas.clientHeight)
    see(now, r.close)
    gl.render(scene, cam)
  }
  const tick = (time: number) => {
    const to = wanted()
    // Follows softly, and as fast on every screen. A frame can be older than the scrolling that asked for it.
    now = still() || Math.abs(to - now) < 0.0005 ? to : now + (to - now) * (1 - Math.exp(-THREE.MathUtils.clamp(time - last, 0, 50) / 110))
    last = time
    show()
    if (now !== to) requestAnimationFrame(tick); else running = false
  }
  const wake = () => { if (!running) { running = true; last = performance.now(); requestAnimationFrame(tick) } }
  addEventListener("scroll", wake, { passive: true })
  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) return
    gl.setSize(w, h, false)
    show() // at once: the new size has emptied the canvas
    wake()
  }).observe(canvas)
}
