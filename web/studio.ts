import { EMPTY, heightText, MAX_COLOURS, MAX_SIDE, MIN_SIDE, swatchOf, type Op, type Print, type Swatch } from "../shared/doc.ts"
import type { Entry } from "../shared/protocol.ts"
import { resize } from "../shared/tools.ts"
import { el, icon, recent } from "./dom.ts"
import { newStroke, type Live } from "./live.ts"
import { BACKS, BASES, connect, downloadButton, downloadMenu, placeMenus, printBox, showAll, tellOnce, toaster, whereText } from "./parts.ts"
import { nameLine } from "./name.ts"
import { shareDialog } from "./share.ts"
import { Stage, type ToolName } from "./stage.ts"
import { offerTools } from "./webmcp.ts"
import { lifeBar } from "./life.ts"
import { legalLinks, saveAsFile, since } from "./site.ts"
import { versionsDialog } from "./versions.ts"

const TOOLS: [ToolName, string, string][] = [
  ["pencil", "Pencil", "B"], ["eraser", "Eraser", "E"], ["fill", "Fill", "G"], ["line", "Line", "L"],
  ["rect", "Rectangle", "R"], ["ellipse", "Ellipse", "O"], ["pick", "Pick colour", "I"], ["move", "Move drawing", "V"],
]
const NEW_COLOURS = ["#2f5fb3", "#5f9e3a", "#7a4a2b", "#9aa5b1", "#f08a3c", "#8a4fbf", "#f49ac8", "#27a69a", "#ecd9b0", "#6b7280", "#a3d65c", "#4bb3e6"]

const BOARD = "Drawing board. Arrow keys move the cursor, space draws."

export async function openStudio(app: HTMLElement, id: string) {
  const opened = await connect(app, id)
  if (!opened) return
  const live: Live = opened // function declarations below do not know that it was checked
  const { say, toast } = toaster()
  const edit = (ops: Op[], label: string, stroke?: string) => {
    try { live.edit(ops, label, { stroke }).catch(() => {}) } catch (e) { toast((e as Error).message) }
  }

  // ---- drawing board ----
  const canvas = el("canvas", { className: "board", tabIndex: 0, role: "application", "aria-label": BOARD, "aria-describedby": "where" })
  const stage = new Stage(live, canvas)
  stage.key = live.doc.palette[0]?.key ?? EMPTY
  const where = el("p", { id: "where", className: "where", "aria-live": "polite" })
  let at: Parameters<typeof stage.onHover>[0] = null
  const showWhere = () => tellOnce(where, whereText(live.doc, at))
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
  const rule = () => el("span", { role: "separator" })
  const bar = el("div", { role: "toolbar", focusgroup: "toolbar wrap block", "aria-orientation": "vertical", "aria-label": "Drawing tools", className: "tools" },
    ...TOOLS.map(tool), rule(), mirror, rule(), undo, redo)
  roving(bar)
  setTool("pencil")

  // ---- 3D, facts, colours, settings ----
  const print = printBox()
  const colours = el("ul", { className: "colours" })
  const add = el("button", { type: "button", className: "quiet", onclick: () => {
    const used = new Set(live.doc.palette.map((s) => s.key)), hexes = new Set(live.doc.palette.map((s) => s.hex))
    const key = [..."abcdefghijklmnopqrstuvwxyz"].find((k) => !used.has(k))
    if (!key || used.size >= MAX_COLOURS) return toast(`A mini can have at most ${MAX_COLOURS} colours.`)
    edit([{ t: "swatch", swatch: { key, name: `Colour ${used.size + 1}`, hex: NEW_COLOURS.find((h) => !hexes.has(h)) ?? "#888888", height: 0.8 } }], "Added a colour")
    choose(key)
  } }, "Add a colour")
  const choose = (key: string) => {
    stage.key = key
    if (stage.tool === "eraser" || stage.tool === "pick") setTool("pencil")
    showColours()
  }
  stage.onPick = choose

  type Row = { li: HTMLLIElement; update(s: Swatch): void }
  const rowsByKey = new Map<string, Row>()
  function colourRow(key: string): Row {
    const now = () => swatchOf(live.doc, key)
    const change = (patch: Partial<Swatch>, label: string, stroke?: string) => { const s = now(); if (s) edit([{ t: "swatch", swatch: { ...s, ...patch } }], label, stroke) }
    let drag = ""
    const radio = el("input", { type: "radio", name: "colour", id: `c-${key}`, onchange: () => choose(key) })
    const chip = el("label", { htmlFor: `c-${key}`, className: "chip" }, el("span", { className: "sr" }, "Draw with this colour"))
    const name = el("input", { type: "text", id: `n-${key}`, className: "name", maxLength: 40, "aria-label": "Colour name", onfocus: () => choose(key), onchange: () => change({ name: name.value }, `Renamed a colour to ${name.value}`) })
    const slide = el("input", { type: "range", id: `h-${key}`, onpointerdown: () => (drag = newStroke()), onkeydown: () => (drag ||= newStroke()), onblur: () => (drag = ""),
      oninput: () => change({ height: slide.valueAsNumber }, `Set the height of ${now()?.name}`, drag) })
    const out = el("output", { htmlFor: `h-${key}` })
    let pickStroke = ""
    const hex = el("input", { type: "color", id: `x-${key}`, onfocus: () => (pickStroke = newStroke()), oninput: () => change({ hex: hex.value }, `Recoloured ${now()?.name}`, pickStroke ||= newStroke()) })
    const li = el("li", {},
      radio, chip, name,
      el("span", { className: "height" }, slide, out),
      el("div", { className: "more" }, el("label", { htmlFor: `x-${key}` }, "Filament colour", hex),
        el("button", { type: "button", className: "quiet", onclick: () => {
          edit([{ t: "unswatch", key }], `Removed ${now()?.name}`)
          stage.key = live.doc.palette[0]?.key ?? EMPTY
          showColours()
          toast("Colour removed. Undo brings it back.")
        } }, "Remove")))
    return { li, update(s) {
      const on = stage.key === key
      radio.checked = on
      li.classList.toggle("on", on)
      li.style.setProperty("--c", s.hex)
      if (document.activeElement !== name) name.value = s.name
      const l = live.doc.print.layer
      Object.assign(slide, { min: "0", max: String(Math.max(3, s.height)), step: String(l) })
      slide.value = String(s.height)
      slide.ariaLabel = `Height of ${s.name}`
      slide.ariaValueText = `${s.height} millimetres, ${Math.round(s.height / l)} layers`
      slide.style.setProperty("--fill", `${(s.height / Math.max(3, s.height)) * 100}%`)
      slide.style.setProperty("--tick", `${(l / Math.max(3, s.height)) * 100}%`)
      out.textContent = heightText(s.height, l)
      hex.value = s.hex
    } }
  }
  function showColours() {
    const { palette } = live.doc
    if (!swatchOf(live.doc, stage.key) && palette[0]) stage.key = palette[0].key
    for (const [k, r] of rowsByKey) if (!swatchOf(live.doc, k)) { r.li.remove(); rowsByKey.delete(k) }
    palette.forEach((s, i) => {
      let r = rowsByKey.get(s.key)
      if (!r) rowsByKey.set(s.key, (r = colourRow(s.key)))
      if (colours.children[i] !== r.li) colours.insertBefore(r.li, colours.children[i] ?? null)
      r.update(s)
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
  const settings = el("div", { className: "settings" },
    field("Canvas width", number("w", MIN_SIDE, MAX_SIDE, 1, () => live.doc.w, (v) => edit([resize(live.doc, whole(v), live.doc.h)], "Resized the canvas")), "px"),
    field("Canvas height", number("h", MIN_SIDE, MAX_SIDE, 1, () => live.doc.h, (v) => edit([resize(live.doc, live.doc.w, whole(v))], "Resized the canvas")), "px"),
    field("Pixel size", number("pixel", 0.4, 5, 0.1, () => live.doc.print.pixel, (v) => setPrint({ pixel: v }, "Changed the pixel size")), "mm"),
    field("Plate thickness", number("core", 0.4, 6, 0.2, () => live.doc.print.core, (v) => setPrint({ core: v }, "Changed the plate")), "mm"),
    field("Layer height", number("layer", 0.08, 0.32, 0.04, () => live.doc.print.layer, (v) => setPrint({ layer: v }, "Changed the layer height")), "mm"),
    field("Fit gap", number("gap", 0, 0.5, 0.05, () => live.doc.print.gap, (v) => setPrint({ gap: v }, "Changed the fit")), "mm"),
    field("Back side", choice("back", BACKS, () => live.doc.print.back, (v) => setPrint({ back: v as Print["back"] }, "Changed the back"))),
    field("Base", choice("stand", [["none", "No base"], ...BASES],
      () => { const p = live.doc.print; return p.stand === "none" ? "none" : BASES.some(([k]) => k === String(p.baseDiameter)) ? String(p.baseDiameter) : "25.6" },
      (v) => setPrint(v === "none" ? { stand: "none" } : { stand: "base", baseDiameter: Number(v) }, "Changed the base"))),
    field("Plate colour", colourChoice("coreHex", "Darkest in use")),
    field("Base colour", colourChoice("baseHex", "Same as plate")),
  )
  function colourChoice(which: "coreHex" | "baseHex", auto: string) {
    const s = el("select", { id: which, onchange: () => setPrint({ [which]: s.value }, which === "coreHex" ? "Changed the plate colour" : "Changed the base colour") })
    fields.push(() => {
      const v = live.doc.print[which], options: [string, string][] = [["auto", auto], ...live.doc.palette.map((p): [string, string] => [p.hex, p.name])]
      if (!options.some(([h]) => h === v)) options.push([v, v])
      if (document.activeElement !== s) s.replaceChildren(...options.map(([h, t]) => el("option", { value: h }, t)))
      s.value = v
    })
    return s
  }

  // ---- header ----
  const title = el("input", { type: "text", className: "title", id: "title", "aria-label": "Name of the mini", maxLength: 60, onchange: () => edit([{ t: "name", name: title.value }], "Renamed the mini"),
    onkeydown: (e: KeyboardEvent) => { if (e.key === "Enter") title.blur() } })
  const rename = el("button", { type: "button", className: "rename", "aria-label": "Rename the mini", title: "Rename", onclick: () => { title.focus(); title.select() } }, icon("pencil"))
  const people = el("span", { className: "people" }), watching = el("span", { className: "watching" })
  const here = el("button", { type: "button", className: "here", popovertarget: "people-here" }, people, watching)
  const drawingList = el("ul", {}), lookingList = el("ul", {}), lookingText = el("p", {}), peopleBox = el("section", { id: "people-here", popover: "auto", className: "people-box", "aria-label": "People here" },
    el("h2", {}, icon("pencil"), "Drawing"), drawingList, nameLine(live), el("h2", {}, icon("eye"), "Only looking"), lookingList, lookingText)
  const save = () => { try { saveAsFile(live.doc); toast("Saved. Open the file on the start page to go on with it.") } catch (e) { toast((e as Error).message) } }
  const menu = downloadMenu(id, live, toast, save)
  const life = lifeBar(id, live, save, toast), share = shareDialog(id, live, life), versions = versionsDialog(live, toast)
  const head = el("header", { className: "bar" },
    el("a", { href: "/", className: "wordmark" }, "Gridlings"), el("div", { className: "naming" }, title, rename), here,
    el("button", { type: "button", className: "secondary", onclick: () => share.open() }, "Share"),
    downloadButton())

  // ---- history ----
  const lastChange = el("span", { className: "last" })
  const history = el("ol", { className: "history", reversed: true })
  const historyBox = el("div", { id: "history", popover: "auto", className: "history-box" },
    el("div", { className: "history-head" }, el("h2", {}, "Changes"), el("button", { type: "button", className: "secondary", onclick: () => { historyBox.hidePopover?.(); versions.open() } }, "Earlier versions")), history)
  const offline = el("p", { className: "offline", role: "status" })
  const foot = el("div", { className: "foot" }, where, offline, el("button", { type: "button", className: "log", popovertarget: "history" }, el("strong", {}, "Changes"), lastChange))
  const what = (e: Entry) => (e.restored ? `restored the version from ${since(e.restored).replace(/^on /, "")}` : e.label)
  const showHistory = () => {
    const last = live.entries.at(-1)
    lastChange.textContent = last ? `${last.by.name}: ${what(last)}` : "No changes yet"
    history.replaceChildren(...live.entries.slice(-60).reverse().map((e) => el("li", { className: e.undone ? "undone" : "" },
      el("span", { className: "dot", style: `background:${e.by.colour}` }), el("span", { className: "what" }, el("strong", {}, e.by.name), ` ${what(e)}`, e.turnedBy && el("span", { className: "turned" }, `${e.undone ? "Undone" : "Redone"} by ${e.turnedBy}`)),
      el("button", { type: "button", className: "quiet", onclick: () => live.setUndone(e, !e.undone).catch((x: Error) => toast(x.message)) }, e.undone ? "Redo" : "Undo"))))
    undo.ariaDisabled = String(!live.undoable)
    redo.ariaDisabled = String(!live.redoable)
  }

  const settingsBox = el("details", { className: "print" }, el("summary", {}, "Size and print settings"), settings), coloursBox = el("section", {}, el("h2", {}, "Colours and heights"), colours, add)
  app.replaceChildren(head, life.bar,
    el("section", { className: "mat", "aria-label": "Drawing" }, bar, canvas, showAll(stage), foot),
    el("aside", { className: "side", "aria-label": "Print" },
      print.view, print.facts, print.checks,
      coloursBox, settingsBox,
      el("footer", { className: "links" }, el("a", { href: "/" }, "Start page"), ...legalLinks())),
    menu, peopleBox, historyBox, share.dialog, versions.dialog, print.large, say)
  placeMenus([["#download", menu], [".here", peopleBox], [".log", historyBox]])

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
      stage.loose = print.show(live.doc)
      stage.draw()
    })
  }
  /** One letter, and the number that tells people of the same name apart */
  const short = (name: string) => [...name][0]!.toUpperCase() + (/\((\d+)\)$/.exec(name)?.[1] ?? "")
  const showPeople = () => {
    people.replaceChildren(...live.people.map((p) => el("span", { title: p.id === live.you.id ? `${p.name} (you)` : p.name, className: p.kind, style: `--who:${p.colour}` }, p.kind === "agent" ? p.name : short(p.name))))
    drawingList.replaceChildren(...live.people.map((p) => el("li", {}, el("span", { className: "dot", style: `background:${p.colour}` }), p.name, p.id === live.you.id ? " (you)" : p.kind === "agent" ? " (agent)" : "")))
    showWatching()
  }
  const showWatching = () => {
    const n = live.counts.watching, names = live.watchers
    watching.hidden = !n
    watching.replaceChildren(icon("eye"), String(n))
    here.ariaLabel = `People here: ${live.people.length} drawing, ${n} only looking`
    here.title = "Who is here"
    const times = new Map<string, number>()
    for (const name of names ?? []) times.set(name, (times.get(name) ?? 0) + 1)
    lookingList.replaceChildren(...[...times].map(([name, k]) => el("li", {}, k > 1 ? `${name} (${k} pages)` : name)))
    lookingText.textContent = names ? (names.length ? "They chose these names themselves. Only you see them." : "Nobody at the moment. Whoever opens the view-only link shows up here by name.")
      : `${n ? `${n} ${n === 1 ? "person" : "people"}. ` : "Nobody at the moment. "}Only the author of this mini sees their names.`
  }
  live.on("doc", show)
  live.on("entries", showHistory)
  live.on("people", showPeople)
  live.on("counts", showWatching)
  live.on("watchers", showWatching)
  live.on("refused", toast)
  const showStatus = () => tellOnce(offline,
    !live.online ? (live.refusal ? live.refusal + (live.settled ? "" : " Your latest changes are only in this page.") : live.life?.state === "locked" ? "Offline. This page connects again by itself." : "Offline. Keep drawing, your changes are sent when you are back.")
    : live.unsaved ? "Not saved: the server has a problem. Keep this page open, it tries again." : "")
  live.on("status", showStatus)
  /** Read-only: everything that would change the drawing is out of reach. Looking and downloading go on. */
  const showLock = () => {
    const locked = live.life?.state === "locked"
    title.readOnly = rename.hidden = locked
    for (const part of [bar, coloursBox, settings, history]) part.inert = locked
    document.body.classList.toggle("locked", locked)
    canvas.ariaLabel = locked ? "Drawing, read-only. Arrow keys move the cursor." : BOARD
  }
  live.on("life", showLock)
  show(); showHistory(); showPeople(); showStatus(); showLock()
  recent.add(id, live.doc.name)
  addEventListener("pagehide", () => { if (!live.moving && !live.removed) recent.add(id, live.doc.name) })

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

  share.agent(await offerTools(live, id))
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
