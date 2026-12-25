import { EMPTY, MAX_COLOURS, MAX_SIDE, MIN_SIDE, swatchOf, type Op, type Print, type Swatch } from "../shared/doc.ts"
import { bestLook, build, coreColour, filamentChanges, goesThrough, outlineColours, report, usedColours } from "../shared/solid.ts"
import { resize } from "../shared/tools.ts"
import { ORCA_PRINTERS } from "../shared/threemf.ts"
import { copy, el, icon, me, prefs, recent } from "./dom.ts"
import { Live, newStroke } from "./live.ts"
import { Preview, type Pose } from "./preview.ts"
import { Stage, type ToolName } from "./stage.ts"
import { offerTools } from "./webmcp.ts"
import { lifeBar } from "./life.ts"
import { legalLinks, saveAsFile } from "./site.ts"
import { SLICERS, slicerLink, systemOf } from "./slicers.ts"

const TOOLS: [ToolName, string, string][] = [
  ["pencil", "Pencil", "B"], ["eraser", "Eraser", "E"], ["fill", "Fill", "G"], ["line", "Line", "L"],
  ["rect", "Rectangle", "R"], ["ellipse", "Ellipse", "O"], ["pick", "Pick colour", "I"], ["move", "Move drawing", "V"],
]
const NEW_COLOURS = ["#2f5fb3", "#5f9e3a", "#7a4a2b", "#9aa5b1", "#f08a3c", "#8a4fbf", "#f49ac8", "#27a69a", "#ecd9b0", "#6b7280", "#a3d65c", "#4bb3e6"]

const BOARD = "Drawing board. Arrow keys move the cursor, space draws."

export async function openStudio(app: HTMLElement, id: string) {
  document.body.className = "studio"
  const opening = el("p", { className: "opening", role: "status" }, "Opening the mini…")
  app.replaceChildren(opening)
  const live = new Live(id)
  const stop = live.on("status", () => {
    if (live.online) return
    if (!opening.previousSibling) {
      document.body.className = "home page"
      app.replaceChildren(el("header", { className: "page-head" }, el("a", { href: "/", className: "wordmark" }, "Gridlings"), el("h1", {}, "This mini cannot be opened")), opening, el("footer", { className: "links" }, el("a", { href: "/" }, "Start page"), ...legalLinks()))
    }
    tellOnce(opening, live.refusal || "The server could not be reached. This page keeps trying.")
  })
  await live.connect()
  stop()
  if (live.removed) return showRemoved(app, live)
  document.body.className = "studio"
  live.on("removed", () => showRemoved(app, live))

  const say = el("p", { role: "status", className: "toast" })
  let quiet = 0
  const toast = (text: string, ms = 4500) => { say.textContent = text; say.classList.add("on"); clearTimeout(quiet); quiet = window.setTimeout(() => say.classList.remove("on"), ms) }
  const edit = (ops: Op[], label: string, stroke?: string) => {
    try { live.edit(ops, label, { stroke }).catch(() => {}) } catch (e) { toast((e as Error).message) }
  }

  // ---- drawing board ----
  const canvas = el("canvas", { className: "board", tabIndex: 0, role: "application", "aria-label": BOARD, "aria-describedby": "where" })
  const stage = new Stage(live, canvas)
  stage.key = live.doc.palette[0]?.key ?? EMPTY
  const all = el("button", { type: "button", className: "show-all", hidden: true, onclick: () => {
    if (document.activeElement === all) canvas.focus() // the button goes away
    stage.showAll()
  } }, "Show all")
  stage.onZoom = (zoomed) => { all.hidden = !zoomed }
  const where = el("p", { id: "where", className: "where", "aria-live": "polite" })
  let at: Parameters<typeof stage.onHover>[0] = null
  const showWhere = () => {
    const k = at && live.doc.cells[at[1] * live.doc.w + at[0]]
    tellOnce(where, at ? `Column ${at[0] + 1}, row ${at[1] + 1}: ${swatchOf(live.doc, k!)?.name ?? "empty"}` : "")
  }
  stage.onHover = (p) => { at = p; showWhere() }

  const toolButtons = new Map<ToolName, HTMLButtonElement>()
  const setTool = (t: ToolName) => {
    stage.tool = t
    canvas.dataset.tool = t
    for (const [n, b] of toolButtons) b.ariaPressed = String(n === t)
  }
  const tool = ([name, label, key]: (typeof TOOLS)[number]) => {
    const b = el("button", { type: "button", "aria-label": label, title: `${label} (${key})`, onclick: () => setTool(name) }, icon(name))
    toolButtons.set(name, b)
    return b
  }
  const mirror = el("button", { type: "button", "aria-label": "Mirror drawing", "aria-pressed": "false", title: "Mirror drawing (M)", onclick: () => toggleMirror() }, icon("mirror"))
  const toggleMirror = () => { stage.mirror = !stage.mirror; mirror.ariaPressed = String(stage.mirror); stage.draw() }
  const undo = el("button", { type: "button", "aria-label": "Undo my last change", title: "Undo (Ctrl+Z)", onclick: () => step("undoable") }, icon("undo"))
  const redo = el("button", { type: "button", "aria-label": "Redo", title: "Redo (Ctrl+Shift+Z)", onclick: () => step("redoable") }, icon("redo"))
  const step = (which: "undoable" | "redoable") => void live.step(which).catch((x: Error) => toast(x.message))
  const steps = el("div", { className: "steps" }, undo, redo)
  const rule = () => el("span", { role: "separator" })
  const bar = el("div", { role: "toolbar", focusgroup: "toolbar wrap block", "aria-orientation": "vertical", "aria-label": "Drawing tools", className: "tools" },
    ...TOOLS.map(tool), rule(), mirror, el("span", { role: "separator", className: "last-rule" }), steps)
  roving(bar)
  setTool("pencil")

  // ---- 3D ----
  const poses = el("div", { role: "group", "aria-label": "Preview", className: "switch" })
  let preview: Preview | null = null
  try { preview = new Preview() } catch { /* no WebGL: everything else still works */ }
  for (const [p, label] of [["standing", "Standing"], ["apart", "Taken apart"], ["plate", "Print bed"]] as [Pose, string][])
    poses.append(el("button", { type: "button", "aria-pressed": String(p === "standing"), onclick: (e: Event) => {
      for (const b of poses.children) b.ariaPressed = String(b === e.currentTarget)
      if (preview) preview.pose = p
    } }, label))
  if (preview) { preview.canvas.setAttribute("role", "img"); preview.canvas.ariaLabel = "3D preview of the printed mini. Drag to turn it." }
  const scene = el("div", { className: "scene" }, preview?.canvas ?? el("p", { className: "no3d" }, "This browser cannot show the 3D preview. Drawing and download still work."), poses)
  // There is one 3D scene: it moves into the dialog and back, and keeps its angle.
  const large = el("dialog", { closedby: "any", className: "large", "aria-label": "3D preview", onclose: () => view.prepend(scene) },
    el("form", { method: "dialog" }, el("button", { className: "corner", "aria-label": "Close", title: "Close (Esc)" }, icon("close"))))
  const view = el("section", { className: "view" }, scene,
    preview && el("button", { type: "button", className: "corner", "aria-label": "Enlarge the 3D preview", title: "Enlarge", onclick: () => { large.prepend(scene); large.showModal() } }, icon("enlarge")))

  // ---- facts, colours, settings ----
  const facts = el("dl", { className: "stats" }), problems = el("ul", { className: "checks" }), notes = el("ul", { className: "checks" })
  const colours = el("ul", { className: "colours" })
  // What to draw with lies next to the tools. What a colour is printed like is set in the list beside the preview.
  const chips = el("div", { role: "radiogroup", "aria-label": "Colour to draw with", className: "chips" })
  const add = el("button", { type: "button", "aria-label": "Add a colour", title: "Add a colour", onclick: () => {
    const used = new Set(live.doc.palette.map((s) => s.key)), hexes = new Set(live.doc.palette.map((s) => s.hex))
    const key = [..."abcdefghijklmnopqrstuvwxyz"].find((k) => !used.has(k))
    if (!key || used.size >= MAX_COLOURS) return toast(`A mini can have at most ${MAX_COLOURS} colours.`)
    edit([{ t: "swatch", swatch: { key, name: `Colour ${used.size + 1}`, hex: NEW_COLOURS.find((h) => !hexes.has(h)) ?? "#888888", height: 0.8 } }], "Added a colour")
    choose(key)
    toast("Colour added. Its filament and height are in the list of colours.")
  } }, icon("plus"))
  const paint = el("div", { className: "paint" }, chips, add)
  const choose = (key: string) => {
    stage.key = key
    if (stage.tool === "eraser" || stage.tool === "pick") setTool("pencil")
    showColours()
    rowsByKey.get(key)?.chip.scrollIntoView({ block: "nearest", inline: "nearest" })
  }
  stage.onPick = choose

  type Row = { li: HTMLLIElement; chip: HTMLLabelElement; update(s: Swatch, place: number): void }
  const rowsByKey = new Map<string, Row>()
  function colourRow(key: string): Row {
    const now = () => swatchOf(live.doc, key)
    const change = (patch: Partial<Swatch>, label: string, stroke?: string) => { const s = now(); if (s) edit([{ t: "swatch", swatch: { ...s, ...patch } }], label, stroke) }
    let drag = ""
    // On click, not on change: after the eraser, the colour in use can be taken up again.
    const radio = el("input", { type: "radio", name: "colour", id: `c-${key}`, onclick: () => choose(key) })
    const chip = el("label", { className: "pot" }, radio, el("span", { className: "chip" }))
    const name = el("input", { type: "text", id: `n-${key}`, className: "name", maxLength: 40, "aria-label": "Colour name", onchange: () => change({ name: name.value }, `Renamed a colour to ${name.value}`) })
    const slide = el("input", { type: "range", id: `h-${key}`, onpointerdown: () => (drag = newStroke()), onkeydown: () => (drag ||= newStroke()), onblur: () => (drag = ""),
      oninput: () => change({ height: slide.valueAsNumber }, `Set the height of ${now()?.name}`, drag) })
    const out = el("output", { htmlFor: `h-${key}` })
    let pickStroke = ""
    const hex = el("input", { type: "color", id: `x-${key}`, onfocus: () => (pickStroke = newStroke()), oninput: () => change({ hex: hex.value }, `Recoloured ${now()?.name}`, pickStroke ||= newStroke()) })
    const remove = el("button", { type: "button", className: "remove", title: "Remove this colour", onclick: () => {
      edit([{ t: "unswatch", key }], `Removed ${now()?.name}`)
      toast("Colour removed. Undo brings it back.")
    } }, icon("cross"))
    const li = el("li", {}, el("span", { className: "dye", title: "Change the filament colour" }, hex, icon("pencil")), name, el("span", { className: "height" }, slide, out), remove)
    return { li, chip, update(s, place) {
      radio.checked = stage.key === key
      radio.ariaLabel = s.name
      chip.title = place < 9 ? `${s.name} (${place + 1})` : s.name
      for (const e of [chip, li]) e.style.setProperty("--c", s.hex)
      hex.ariaLabel = `Filament colour of ${s.name}`
      remove.ariaLabel = `Remove ${s.name}`
      if (document.activeElement !== name) name.value = s.name
      const l = live.doc.print.layer
      Object.assign(slide, { min: "0", max: String(Math.max(3, s.height)), step: String(l) })
      slide.value = String(s.height)
      slide.ariaLabel = `Height of ${s.name}`
      slide.ariaValueText = `${s.height} millimetres, ${Math.round(s.height / l)} layers`
      slide.style.setProperty("--fill", `${(s.height / Math.max(3, s.height)) * 100}%`)
      slide.style.setProperty("--tick", `${(l / Math.max(3, s.height)) * 100}%`)
      out.textContent = `${s.height.toFixed(l % 0.1 > 0.001 && l % 0.1 < 0.099 ? 2 : 1)} mm`
      hex.value = s.hex
    } }
  }
  function showColours() {
    const { palette } = live.doc
    if (!swatchOf(live.doc, stage.key) && palette[0]) stage.key = palette[0].key
    for (const [k, r] of rowsByKey) if (!swatchOf(live.doc, k)) { r.li.remove(); r.chip.remove(); rowsByKey.delete(k) }
    palette.forEach((s, i) => {
      let r = rowsByKey.get(s.key)
      if (!r) rowsByKey.set(s.key, (r = colourRow(s.key)))
      if (colours.children[i] !== r.li) colours.insertBefore(r.li, colours.children[i] ?? null)
      if (chips.children[i] !== r.chip) chips.insertBefore(r.chip, chips.children[i] ?? null)
      r.update(s, i)
    })
  }

  const fields: (() => void)[] = []
  const field = (label: string, control: HTMLElement, unit?: string) => el("div", { className: "field" }, el("label", { htmlFor: control.id }, label), el("span", {}, control, unit && el("span", { className: "unit" }, unit)))
  const number = (id: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void) => {
    const i = el("input", { type: "number", id, min: String(min), max: String(max), step: String(step), inputMode: "decimal", onchange: () => {
      if (Number.isFinite(i.valueAsNumber)) set(Math.min(max, Math.max(min, i.valueAsNumber)))
      i.value = String(get())
    } })
    fields.push(() => { if (document.activeElement !== i) i.value = String(get()) })
    return i
  }
  const choice = (id: string, options: [string, string][], get: () => string, set: (v: string) => void) => {
    const s = el("select", { id, onchange: () => set(s.value) }, ...options.map(([v, t]) => el("option", { value: v }, t)))
    fields.push(() => (s.value = get()))
    return s
  }
  const setPrint = (patch: Partial<Print>, label: string) => edit([{ t: "print", patch }], label)
  const whole = (n: number) => Math.round(n)
  const plateField = field("Plate colour", colourChoice("coreHex", () => "Darkest in use"))
  fields.push(() => { plateField.hidden = bestLook(live.doc) })
  const settings = el("div", { className: "settings" },
    field("Canvas width", number("w", MIN_SIDE, MAX_SIDE, 1, () => live.doc.w, (v) => edit([resize(live.doc, whole(v), live.doc.h)], "Resized the canvas")), "px"),
    field("Canvas height", number("h", MIN_SIDE, MAX_SIDE, 1, () => live.doc.h, (v) => edit([resize(live.doc, live.doc.w, whole(v))], "Resized the canvas")), "px"),
    field("Pixel size", number("pixel", 0.4, 5, 0.1, () => live.doc.print.pixel, (v) => setPrint({ pixel: v }, "Changed the pixel size")), "mm"),
    field("Body thickness", number("core", 0.4, 6, 0.2, () => live.doc.print.core, (v) => setPrint({ core: v }, "Changed the thickness")), "mm"),
    field("Layer height", number("layer", 0.08, 0.32, 0.04, () => live.doc.print.layer, (v) => setPrint({ layer: v }, "Changed the layer height")), "mm"),
    field("Fit gap", number("gap", 0, 0.5, 0.05, () => live.doc.print.gap, (v) => setPrint({ gap: v }, "Changed the fit")), "mm"),
    field("Back side", choice("back", [["double", "Relief, two halves"], ["picture", "Flat drawing"], ["plain", "One colour"]], () => live.doc.print.back, (v) => setPrint({ back: v as Print["back"] }, "Changed the back"))),
    field("Base", choice("stand", [["none", "No base"], ["25.6", "1 inch grid"], ["51.2", "2 inch grid"], ["32", "32 mm round"], ["40", "40 mm round"]],
      () => { const p = live.doc.print; return p.stand === "none" ? "none" : ["25.6", "51.2", "32", "40"].includes(String(p.baseDiameter)) ? String(p.baseDiameter) : "25.6" },
      (v) => setPrint(v === "none" ? { stand: "none" } : { stand: "base", baseDiameter: Number(v) }, "Changed the base"))),
    plateField,
    field("Base colour", colourChoice("baseHex", () => (bestLook(live.doc) ? "Same as outline" : "Same as plate"))),
  )
  function colourChoice(which: "coreHex" | "baseHex", auto: () => string) {
    const s = el("select", { id: which, onchange: () => setPrint({ [which]: s.value }, which === "coreHex" ? "Changed the plate colour" : "Changed the base colour") })
    fields.push(() => {
      const none = which === "coreHex" ? "darkest" : "auto", now = live.doc.print[which], v = now === "auto" ? none : now, options: [string, string][] = [[none, auto()], ...live.doc.palette.map((p): [string, string] => [p.hex, p.name])]
      if (!options.some(([h]) => h === v)) options.push([v, v])
      if (document.activeElement !== s) s.replaceChildren(...options.map(([h, t]) => el("option", { value: h }, t)))
      s.value = v
    })
    return s
  }

  // ---- best look, or fewer filament changes ----
  let plate = "darkest"
  const way = (id: string, title: string, coreHex: () => string, label: string) => {
    const radio = el("input", { type: "radio", name: "way", id, "aria-describedby": "why", onchange: () => setPrint({ coreHex: coreHex() }, label) })
    const cost = el("span", { className: "cost" })
    const edge = el("span", { className: "edge", "aria-hidden": "true" })
    return { radio, cost, edge, box: el("label", { className: "way" }, radio, el("span", { className: "face" }, edge, el("span", {}, el("strong", {}, title), " ", cost))) }
  }
  const best = way("best-look", "Best look", () => "auto", "Chose the best look"), saving = way("save-filament", "Save filament", () => plate, "Chose to save filament")
  const why = el("p", { id: "why" }), waysBox = el("fieldset", { className: "ways" }, el("legend", { className: "sr" }, "Best look, or save filament"), best.box, saving.box, why)
  fields.push(() => {
    const d = live.doc, through = bestLook(d), edge = outlineColours(d), outline = edge.length === 1 ? edge[0] : null, plain = d.print.back === "plain", hexes = usedColours(d).filter((s) => s.hex !== coreColour(d)).map((s) => s.hex)
    if (d.print.coreHex !== "auto") plate = d.print.coreHex
    best.radio.checked = through
    saving.radio.checked = !through
    best.radio.disabled = plain
    why.textContent = plain ? "Best look needs a back side other than “One colour”, see Size and print settings."
      : outline && (through || outline === coreColour(d)) ? `The outline is all ${d.palette.find((s) => s.hex === outline)!.name}, so the hidden inside is too. Best look with few filament changes.`
      : through ? "Colours at the edge go right through. A one-colour outline would save more changes." : `Plate visible from the side. ${outline ? "Best look costs no extra changes here." : "Fewer filament changes."}`
    waysBox.style.setProperty("--a", hexes[0] ?? coreColour(d))
    waysBox.style.setProperty("--b", hexes[1] ?? hexes[0] ?? coreColour(d))
    // What is inside each way; nothing where the colours go through
    const inside = (coreHex: string) => { const o = { ...d, print: { ...d.print, coreHex } }; return goesThrough(o) ? "transparent" : coreColour(o) }
    best.edge.style.setProperty("--inside", inside("auto"))
    // Only the colours of the outline can be seen from the side.
    best.edge.style.setProperty("--a", edge.length > 1 ? edge[1]! : "")
    best.edge.style.setProperty("--b", edge.length > 1 ? edge[0]! : "")
    saving.edge.style.setProperty("--inside", inside(plate))
  })
  /** Working out the way that is not chosen takes a second model, so it waits for a pause in drawing. */
  let compare = 0
  const showCosts = (now: number | null) => {
    const d = live.doc, through = bestLook(d), tell = (w: typeof best, n: number | null) => (w.cost.textContent = n == null ? "" : `${n} ${n === 1 ? "change" : "changes"}`)
    tell(through ? best : saving, now)
    clearTimeout(compare)
    if (now == null || d.print.back === "plain") return void tell(through ? saving : best, null)
    compare = window.setTimeout(() => {
      const other = { ...d, print: { ...d.print, coreHex: through ? plate : "auto" } }, m = build(other)
      tell(through ? saving : best, m && filamentChanges(other, m))
    }, 250)
  }

  // ---- header ----
  const title = el("input", { type: "text", className: "title", id: "title", "aria-label": "Name of the mini", maxLength: 60, onchange: () => edit([{ t: "name", name: title.value }], "Renamed the mini"),
    onkeydown: (e: KeyboardEvent) => { if (e.key === "Enter") title.blur() } })
  const rename = el("button", { type: "button", className: "rename", "aria-label": "Rename the mini", title: "Rename", onclick: () => { title.focus(); title.select() } }, icon("pencil"))
  const people = el("ul", { className: "people", "aria-label": "People here" })
  const invite = inviteDialog(id, live, toast)
  /** Says what is in the way of a print file. */
  const printable = () => {
    const no = !live.online ? "You are offline. Try again once you are reconnected."
      : !live.settled ? "Your last changes are still being saved. Try again in a moment."
      : !/[^.]/.test(live.doc.cells) ? "Nothing is drawn yet, so there is nothing to print." : ""
    // Also with a message: on a narrow screen the open menu would cover it.
    menu.hidePopover?.()
    if (no) toast(no)
    return !no
  }
  const refusal = async (r: Response | null, otherwise: string): Promise<string> => {
    const answer = r && !r.ok ? await r.json().catch(() => null) : null
    return typeof answer?.error === "string" ? answer.error : r && !r.ok ? "The server has a problem. Try again in a few minutes." : otherwise
  }
  const get = async (orca?: string) => {
    if (!printable()) return
    toast("Making the file.")
    const r = await fetch(`/api/minis/${id}/mini.3mf${orca ? `?orca=${orca}` : ""}`).catch(() => null), file = r?.ok ? await r.blob().catch(() => null) : null
    if (!file) return toast(await refusal(r, "The download failed. Check your connection and try again."))
    const href = URL.createObjectURL(file)
    el("a", { href, download: /filename="([^"]+)"/.exec(r!.headers.get("content-disposition") ?? "")?.[1] ?? "mini.3mf" }).click()
    setTimeout(() => URL.revokeObjectURL(href), 60_000)
    toast(orca ? "Downloaded. OrcaSlicer opens it with the colours already assigned." : "Downloaded. In Bambu Studio, click Next, Complete All, Confirm to match the filaments.")
  }
  const system = systemOf(navigator, matchMedia("(any-pointer: fine)").matches)
  const openIn = async (slicer: (typeof SLICERS)[number]) => {
    if (!printable()) return
    toast(`Making a link for ${slicer.name}.`)
    const r = await fetch(`/api/minis/${id}/print-link`, { method: "POST", body: JSON.stringify(slicer.name === "OrcaSlicer" ? { orca: printer.value } : {}) }).catch(() => null)
    const file: unknown = r?.ok ? (await r.json().catch(() => null))?.file : null
    if (typeof file !== "string") return toast(await refusal(r, "The link could not be made. Check your connection and try again."))
    el("a", { href: slicerLink(slicer, file, system) }).click()
    // Whether a program opened is something no browser tells.
    toast(`Asked your browser to open ${slicer.name}. ${slicer.hint ? slicer.hint + " " : ""}If nothing happens, install ${slicer.name} or use the normal download.`, 15_000)
  }
  const printer = el("select", { id: "orca-printer", onchange: () => prefs.set("orca", printer.value) }, ...Object.entries(ORCA_PRINTERS).map(([k, p]) => el("option", { value: k }, p.name)))
  printer.value = prefs.get("orca", "a1mini")
  const menu = el("div", { id: "more-files", popover: "auto", className: "menu" },
    el("button", { type: "button", onclick: () => get() }, el("strong", {}, "Bambu Studio and others"), el("span", {}, "Standard 3MF. You match the colours to your filaments while importing.")),
    el("button", { type: "button", onclick: () => get(printer.value) }, el("strong", {}, "OrcaSlicer"), el("span", {}, "Colours are already assigned for the printer below.")),
    el("div", { className: "orca" }, el("label", { htmlFor: "orca-printer" }, "Printer"), printer),
    system !== "mobile" && el("div", { role: "group", "aria-labelledby": "open-in", className: "open-in" },
      el("h2", { id: "open-in" }, "Open in"), el("p", {}, "Without downloading first. OrcaSlicer gets the printer above."),
      ...SLICERS.map((s) => el("button", { type: "button", onclick: () => openIn(s) }, `Open in ${s.name}`))),
    el("button", { type: "button", onclick: () => save() }, el("strong", {}, "Save as file"), el("span", {}, "The drawing itself, not for printing. Open it again on the start page to go on.")))
  const save = () => {
    menu.hidePopover?.()
    try { saveAsFile(live.doc); toast("Saved. Open the file on the start page to go on with it.") } catch (e) { toast((e as Error).message) }
  }
  const life = lifeBar(id, live, save, toast)
  const head = el("header", { className: "bar" },
    el("a", { href: "/", className: "wordmark" }, "Gridlings"), el("div", { className: "naming" }, title, rename), people,
    el("button", { type: "button", className: "secondary", onclick: () => invite.open() }, "Invite"),
    el("button", { type: "button", className: "primary", id: "download", popovertarget: "more-files" }, "Download", el("span", { className: "wide" }, " 3MF")))

  // ---- history ----
  const lastChange = el("span", { className: "last" })
  const history = el("ol", { className: "history", reversed: true })
  const historyBox = el("div", { id: "history", popover: "auto", className: "history-box" }, el("h2", {}, "Changes"), history)
  const offline = el("p", { className: "offline", role: "status" })
  const foot = el("div", { className: "foot" }, where, offline, el("button", { type: "button", className: "log", popovertarget: "history" }, lastChange))
  const showHistory = () => {
    const last = live.entries.at(-1)
    lastChange.textContent = last ? `${last.by.name}: ${last.label}` : "No changes yet"
    history.replaceChildren(...live.entries.slice(-60).reverse().map((e) => el("li", { className: e.undone ? "undone" : "" },
      el("span", { className: "dot", style: `background:${e.by.colour}` }), el("span", { className: "what" }, el("strong", {}, e.by.name), ` ${e.label}`),
      el("button", { type: "button", className: "quiet", onclick: () => live.setUndone(e, !e.undone).catch((x: Error) => toast(x.message)) }, e.undone ? "Redo" : "Undo"))))
    undo.ariaDisabled = String(!live.undoable)
    redo.ariaDisabled = String(!live.redoable)
  }

  const settingsBox = el("details", { className: "print" }, el("summary", {}, "Size and print settings"), settings), coloursBox = el("section", { className: "colours-box" }, el("h2", {}, "Filaments and heights"), colours)
  // ---- small screens show one view at a time ----
  const tabs = el("div", { role: "group", "aria-label": "View", className: "tabs" })
  const warning = el("span", { className: "sr" })
  const views = ([["draw", "Draw", "pencil"], ["colours", "Colours", "list"], ["print", "Print", "figure"]] as const).map(([name, label, sign]) =>
    ({ name, button: el("button", { type: "button", onclick: () => showView(name) }, icon(sign), el("span", {}, label), name === "print" && warning) }))
  tabs.append(...views.map((v) => v.button))
  const showView = (name: (typeof views)[number]["name"]) => {
    app.dataset.view = name
    for (const v of views) v.button.ariaPressed = String(v.name === name)
    side.scrollTop = 0
  }
  /** Undo and redo do not fit beside the tools there. Below the drawing they are next to the last change. */
  const small = matchMedia("(max-width: 860px)")
  const placeSteps = () => {
    if (small.matches) foot.prepend(steps)
    else bar.append(steps)
    if (!("focusGroup" in HTMLElement.prototype)) undo.tabIndex = redo.tabIndex = small.matches ? 0 : -1
  }
  small.addEventListener("change", placeSteps)
  placeSteps()

  const side = el("aside", { className: "side", "aria-label": "Print" },
    view, facts, waysBox, problems, coloursBox, notes, settingsBox,
    el("footer", { className: "links" }, el("a", { href: "/" }, "Start page"), ...legalLinks()))
  app.replaceChildren(head, life,
    el("section", { className: "mat", "aria-label": "Drawing" }, el("div", { className: "dock" }, bar, paint), canvas, all, foot),
    side, tabs, menu, historyBox, invite.dialog, large, say)
  showView("draw")
  placeMenus([["#download", menu], [".log", historyBox]])

  // ---- keep everything in step ----
  let wait = 0
  const show = () => {
    const d = live.doc
    if (document.activeElement !== title) title.value = d.name
    document.title = `${d.name} · Gridlings`
    showColours()
    showWhere()
    for (const f of fields) f()
    if (!wait) wait = requestAnimationFrame(() => {
      wait = 0
      const r = report(live.doc, build(live.doc)), [w, h, t] = r.size_mm
      stage.loose = r.loose
      stage.draw()
      preview?.show(live.doc)
      facts.replaceChildren(...([
        ["Size", w ? `${w} × ${h} × ${t} mm` : "–"], ["Weight", w ? `${r.grams} g` : "–"],
        ["Needs", `${r.filaments.length} ${r.filaments.length === 1 ? "filament" : "filaments"}`],
      ] as const).map(([k, v]) => el("div", {}, el("dt", { className: "sr" }, k), el("dd", {}, v))))
      showCosts(w ? r.filament_changes : null)
      problems.replaceChildren(...r.problems.map((p) => el("li", { className: "problem" }, p)))
      tabs.classList.toggle("warn", r.problems.length > 0 && w > 0)
      warning.textContent = r.problems.length && w ? ", needs attention" : ""
      notes.replaceChildren(...r.notes.map((p) => el("li", {}, p)))
    })
  }
  const showPeople = () => people.replaceChildren(...live.people.map((p) => el("li", { title: p.id === live.you.id ? `${p.name} (you)` : p.name, className: p.kind, style: `--who:${p.colour}` },
    p.kind === "agent" ? p.name : [...p.name][0]!.toUpperCase(), el("span", { className: "sr" }, p.kind === "agent" ? " (agent)" : ` ${p.name}`))))
  live.on("doc", show)
  live.on("entries", showHistory)
  live.on("people", showPeople)
  live.on("refused", toast)
  const showStatus = () => tellOnce(offline,
    !live.online ? (live.refusal ? live.refusal + (live.settled ? "" : " Your latest changes are only in this page.") : live.life?.state === "locked" ? "Offline. This page connects again by itself." : "Offline. Keep drawing, your changes are sent when you are back.")
    : live.unsaved ? "Not saved: the server has a problem. Keep this page open, it tries again." : "")
  live.on("status", showStatus)
  /** Read-only: everything that would change the drawing is out of reach. Looking and downloading go on. */
  const showLock = () => {
    const locked = live.life?.state === "locked"
    title.readOnly = rename.hidden = locked
    for (const part of [bar, steps, paint, waysBox, coloursBox, settings, history]) part.inert = locked
    document.body.classList.toggle("locked", locked)
    canvas.ariaLabel = locked ? "Drawing, read-only. Arrow keys move the cursor." : BOARD
    invite.lock(locked)
  }
  live.on("life", showLock)
  show(); showHistory(); showPeople(); showStatus(); showLock()
  recent.add(id, live.doc.name)
  addEventListener("pagehide", () => recent.add(id, live.doc.name))

  addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement
    if (t.matches?.("input:not([type=range], [type=radio], [type=color]), select, textarea") || document.querySelector("dialog[open]")) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); return step(e.shiftKey ? "redoable" : "undoable") }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); return step("redoable") }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const hit = TOOLS.find((x) => x[2] === e.key.toUpperCase())
    if (hit) setTool(hit[0])
    else if (e.key.toLowerCase() === "m") toggleMirror()
    else if (/^[1-9]$/.test(e.key)) { const s = live.doc.palette[Number(e.key) - 1]; if (s) choose(s.key) }
  })

  invite.agent(await offerTools(live, id))
}

/** Instead of an error, and instead of trying forever */
function showRemoved(app: HTMLElement, live: Live) {
  document.querySelectorAll("dialog[open]").forEach((d) => (d as HTMLDialogElement).close())
  document.body.className = "home page"
  document.title = "Removed · Gridlings"
  const title = el("h1", { tabIndex: -1 }, "This mini is gone")
  app.replaceChildren(
    el("header", { className: "page-head" }, el("a", { href: "/", className: "wordmark" }, "Gridlings"), title),
    el("p", {}, live.removed),
    live.doc ? el("p", {}, "This page still has the drawing as you last saw it. Save it as a file, then open the file on the start page to go on with it under a new link.") : "",
    el("div", { className: "tools-row" },
      live.doc ? el("button", { type: "button", className: "primary", onclick: () => saveAsFile(live.doc) }, "Save as file") : "",
      el("a", { className: live.doc ? "secondary" : "primary", href: "/" }, "Start a new mini")),
    el("footer", { className: "links" }, ...legalLinks()))
  title.focus()
}

/** Screen readers read a status again whenever it is set, so set it only when it changes. */
const tellOnce = (node: HTMLElement, text: string) => { if (node.textContent !== text) node.textContent = text }

function inviteDialog(id: string, live: Live, toast: (t: string) => void) {
  const link = `${location.origin}/m/${id}`, command = `claude mcp add --transport http gridlings ${location.origin}/mcp`
  const ask = `Join my mini at ${link} with the Gridlings tools and draw with me.`
  const row = (idd: string, label: string, value: string) => el("div", { className: "copy" }, el("label", { htmlFor: idd }, label),
    el("span", {}, el("input", { id: idd, type: "text", readOnly: true, value, onfocus: (e: Event) => (e.target as HTMLInputElement).select() }),
      el("button", { type: "button", className: "secondary", onclick: async () => toast((await copy(value)) ? "Copied" : "Copying was blocked. Select the text and copy it.") }, "Copy")))
  const name = el("input", { id: "my-name", type: "text", maxLength: 24, value: me.name === "Guest" ? "" : me.name, placeholder: "Guest", autocomplete: "nickname", onchange: () => { me.rename(name.value); live.rename() } })
  const browser = el("p", { className: "webmcp" })
  const title = el("h2", { id: "invite-title" }), share = row("share", "", link)
  const agents = el("div", {},
    el("h3", {}, "Bring an agent"),
    row("mcp", "Connect Claude Code once. Other MCP clients: use the address at the end.", command),
    row("ask", "Then ask it", ask),
    browser)
  const dialog = el("dialog", { closedby: "any", "aria-labelledby": "invite-title" },
    title,
    el("div", { className: "copy" }, el("label", { htmlFor: "my-name" }, "Your name"), el("span", {}, name)),
    share, agents,
    el("form", { method: "dialog" }, el("button", { className: "primary" }, "Done")))
  return {
    dialog, open: () => dialog.showModal(),
    /** Nobody can draw in it any more. */
    lock(locked: boolean) {
      title.textContent = locked ? "Show this mini" : "Draw together"
      share.querySelector("label")!.textContent = locked ? "Link for people. Anyone who has it can look at the mini and save it. It is read-only." : "Link for people. Anyone who has it can draw."
      agents.hidden = locked
    },
    agent(n: number) {
      browser.textContent = n
        ? `WebMCP is on: an agent in this browser can use ${n} drawing tools on this page.`
        : "WebMCP is not available in this browser. In Chrome, turn on chrome://flags/#enable-webmcp-testing and reload to let an agent in the browser draw here."
      browser.classList.toggle("on", n > 0)
    },
  }
}

/** Arrow keys inside the toolbar, for browsers without focusgroup. */
function roving(bar: HTMLElement) {
  if ("focusGroup" in HTMLElement.prototype) return
  const items = [...bar.querySelectorAll("button")]
  items.forEach((b, i) => (b.tabIndex = i ? -1 : 0))
  bar.addEventListener("focusin", (e) => { if (items.includes(e.target as HTMLButtonElement)) for (const b of items) b.tabIndex = b === e.target ? 0 : -1 })
  bar.addEventListener("keydown", (e) => {
    const i = items.indexOf(e.target as HTMLButtonElement), n = items.length
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: n - 1 }[e.key]
    if (to == null) return
    e.preventDefault()
    items[(to + n) % n]!.focus()
  })
}

/** Popovers sit next to the button that opens them; done by hand where anchor positioning is missing. */
function placeMenus(list: [string, HTMLElement][]) {
  if (CSS.supports("position-area", "block-end")) return
  for (const [sel, box] of list) box.addEventListener("toggle", () => {
    const b = document.querySelector(sel)!.getBoundingClientRect(), m = box.getBoundingClientRect()
    box.style.inset = "auto"
    box.style.left = `${Math.max(8, Math.min(b.right - m.width, innerWidth - m.width - 8))}px`
    box.style.top = `${b.bottom + m.height + 8 < innerHeight ? b.bottom + 6 : Math.max(8, b.top - m.height - 6)}px`
  })
}
