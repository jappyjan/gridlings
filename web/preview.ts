import * as THREE from "three"
import { OrbitControls } from "three/addons/controls/OrbitControls.js"
import type { Doc } from "../shared/doc.ts"
import { BASE_THICKNESS, build, layout, type Body } from "../shared/solid.ts"

export type Pose = "standing" | "apart" | "plate"

export const mesh = (part: Body["parts"][number]) => {
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.Float32BufferAttribute(part.positions, 3))
  g.setIndex(part.triangles)
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: part.hex, roughness: 0.62, flatShading: true }))
  m.castShadow = m.receiveShadow = true
  return m
}

/** The same solids that go into the file, posed in the scene. */
function pose(d: Doc, how: Pose): THREE.Group {
  const all = new THREE.Group(), model = build(d)
  if (!model) return all
  const group = (b: Body) => new THREE.Group().add(...b.parts.map(mesh))
  if (how === "plate") {
    const { places, size } = layout(model)
    for (const { body, x, y } of places) {
      const g = group(body)
      g.rotateX(-Math.PI / 2)
      g.position.set(x - body.origin[0] - size[0] / 2, 0, size[1] / 2 - y + body.origin[1])
      all.add(g)
    }
    return all
  }
  const { foot, thick } = model, apart = how === "apart" ? 13 : 0
  const sole = model.base ? BASE_THICKNESS + (apart ? 8 : 0) : 0
  const front = group(model.front)
  front.position.set(-foot.x, sole - foot.y, model.back ? apart : -thick / 2)
  all.add(front)
  if (model.back) {
    // Seen from behind, the back half is the mirror image, so turning it round lines the outlines up.
    const back = group(model.back)
    back.rotateY(Math.PI)
    back.position.set(d.w * d.print.pixel - foot.x, sole - foot.y, -apart)
    all.add(back)
  }
  model.clips?.at.forEach(({ x, y, turned }, i) => {
    const clip = mesh(model.clips!.body.parts[i]!)
    clip.geometry.center()
    if (turned) clip.rotateZ(Math.PI / 2)
    clip.position.set(x - foot.x, y + sole - foot.y, 0)
    all.add(clip)
  })
  if (model.base) all.add(group(model.base).rotateX(-Math.PI / 2))
  return all
}

export function stage(size: number) {
  const scene = new THREE.Scene()
  scene.add(new THREE.HemisphereLight("#ffffff", "#7fae9f", 2.4))
  const key = new THREE.DirectionalLight("#fff6e6", 3.1)
  key.position.set(-40, 70, 60)
  key.castShadow = true
  key.shadow.mapSize.set(size, size)
  key.shadow.radius = 5
  key.shadow.normalBias = 0.15
  Object.assign(key.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 220 })
  scene.add(key)
  const behind = new THREE.DirectionalLight("#e8f4ff", 1.7)
  behind.position.set(30, 40, -60)
  scene.add(behind)
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.ShadowMaterial({ opacity: 0.32 }))
  ground.rotateX(-Math.PI / 2)
  ground.position.y = -0.02
  ground.receiveShadow = true
  scene.add(ground)
  return scene
}

function frame(cam: THREE.PerspectiveCamera, object: THREE.Object3D, from: THREE.Vector3): THREE.Vector3 {
  const box = new THREE.Box3().setFromObject(object)
  const centre = box.isEmpty() ? new THREE.Vector3(0, 12, 0) : box.getCenter(new THREE.Vector3())
  const r = box.isEmpty() ? 20 : box.getBoundingSphere(new THREE.Sphere()).radius
  const narrow = Math.min(1, cam.aspect)
  cam.position.copy(from).normalize().multiplyScalar((r / Math.sin((cam.fov / 2) * (Math.PI / 180)) / narrow) * 0.98).add(centre)
  cam.lookAt(centre)
  cam.updateProjectionMatrix()
  return centre
}
const VIEW: Record<Pose, THREE.Vector3> = { standing: new THREE.Vector3(-0.62, 0.42, 1), apart: new THREE.Vector3(-1, 0.3, 0.3), plate: new THREE.Vector3(-0.3, 1, 0.75) }

function free(o: THREE.Object3D) {
  o.traverse((m) => { if (m instanceof THREE.Mesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose() } })
}

export class Preview {
  readonly canvas = document.createElement("canvas")
  #gl: THREE.WebGLRenderer
  #scene = stage(1024)
  #cam = new THREE.PerspectiveCamera(28, 1, 1, 2000)
  #controls: OrbitControls
  #shown = new THREE.Group()
  #pose: Pose = "standing"
  #size = ""
  #doc?: Doc
  #wanted = false
  /** How far away the camera was put to fit everything in */
  #far = 0

  constructor() {
    this.#gl = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true })
    this.#gl.shadowMap.enabled = true
    this.#gl.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.#controls = new OrbitControls(this.#cam, this.canvas)
    this.#controls.enablePan = false
    this.#controls.maxPolarAngle = Math.PI / 2 - 0.02
    this.canvas.style.touchAction = "" // OrbitControls sets it, but it depends on the place: see style.css
    this.#controls.addEventListener("change", () => this.#draw())
    new ResizeObserver(([e]) => {
      const { width, height } = e!.contentRect
      if (!width || !height) return
      this.#gl.setSize(width, height, false)
      this.#cam.aspect = width / height
      const from = this.#cam.position.clone().sub(this.#controls.target)
      if (this.#far) this.#fit(from, from.length() / this.#far)
      else this.#fit()
      this.#gl.render(this.#scene, this.#cam) // at once: the new size has emptied the canvas
    }).observe(this.canvas)
  }
  set pose(p: Pose) { this.#pose = p; this.#size = ""; if (this.#doc) this.show(this.#doc) }

  show(d: Doc) {
    this.#doc = d
    free(this.#shown)
    this.#scene.remove(this.#shown)
    this.#shown = pose(d, this.#pose)
    this.#scene.add(this.#shown)
    // Keep the angle the person chose; only start over when the mini itself changes size.
    const size = [d.w, d.h, d.print.pixel, d.print.stand, d.print.back, d.print.baseDiameter, /[^.]/.test(d.cells)].join()
    if (size !== this.#size) { this.#size = size; this.#fit() } else this.#draw()
  }
  #fit(from = VIEW[this.#pose], zoom = 1) {
    const { position } = this.#cam, { target } = this.#controls
    target.copy(frame(this.#cam, this.#shown, from))
    this.#far = position.distanceTo(target)
    position.sub(target).multiplyScalar(zoom).add(target)
    this.#controls.update()
    this.#draw()
  }
  #draw() {
    if (this.#wanted) return
    this.#wanted = true
    requestAnimationFrame(() => { this.#wanted = false; this.#gl.render(this.#scene, this.#cam) })
  }
}

/** Still pictures, all from one renderer. Only scripts/pictures.ts uses this. */
export function portraits(docs: Doc[], w: number, h: number, how: Pose = "standing"): string[] {
  const gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  gl.shadowMap.enabled = true
  gl.setSize(w, h, false)
  const scene = stage(1024), cam = new THREE.PerspectiveCamera(24, w / h, 1, 2000)
  const out = docs.map((d) => {
    const g = pose(d, how)
    scene.add(g)
    frame(cam, g, VIEW[how])
    gl.render(scene, cam)
    scene.remove(g)
    free(g)
    return gl.domElement.toDataURL("image/png")
  })
  gl.dispose()
  gl.forceContextLoss()
  return out
}
