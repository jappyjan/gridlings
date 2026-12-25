import { EMPTY, heightText, MAX_COLOURS, MAX_SIDE, MIN_SIDE, swatchOf, type Op, type Print, type Swatch } from "../shared/doc.ts"
import type { Entry, Person } from "../shared/protocol.ts"
import { heard, t, tell, type Said } from "../shared/say.ts"
import { bestLook, build, coreColour, filamentChanges, goesThrough, outlineColours, usedColours } from "../shared/solid.ts"
import { resize } from "../shared/tools.ts"
import { follow } from "./copies.ts"
import { el, icon } from "./dom.ts"
import { saveAsFile } from "./file.ts"
import { leaving } from "./language.ts"
import { newStroke, type Live } from "./live.ts"
import { BACKS, BASES, connect, downloadButton, downloadMenu, placeMenus, printBox, showAll, tellOnce, toaster, whereText } from "./parts.ts"
import { nameLine } from "./name.ts"
import { shareDialog } from "./share.ts"
import { Stage, type ToolName } from "./stage.ts"
import { offerTools } from "./webmcp.ts"
import { lifeBar } from "./life.ts"
import { foot as links, from, shownName, startLink, wordmark, wordsOf } from "./site.ts"
import { versionsDialog } from "./versions.ts"

/** The letters are the same in every language: they are where people have learned them in other drawing programs. */
const TOOLS: [ToolName, string][] = [["pencil", "B"], ["eraser", "E"], ["fill", "G"], ["line", "L"], ["rect", "R"], ["ellipse", "O"], ["pick", "I"], ["move", "V"]]
const NEW_COLOURS = ["#2f5fb3", "#5f9e3a", "#7a4a2b", "#9aa5b1", "#f08a3c", "#8a4fbf", "#f49ac8", "#27a69a", "#ecd9b0", "#6b7280", "#a3d65c", "#4bb3e6"]

export async function openStudio(app: HTMLElement, id: string) {
  const opened = await connect(app, id)
  if (!opened) return
  const live: Live = opened // function declarations below do not know that it was checked
  const { say, toast } = toaster()
  const edit = (ops: Op[], what: Said, stroke?: string) => {
    try { live.edit(ops, what, { stroke }).catch(() => {}) } catch (e) { toast(wordsOf(e)) }
  }

  // ---- drawing board ----
  const canvas = el("canvas", { className: "board", tabIndex: 0, role: "application", "aria-label": t("draw.board"), "aria-describedby": "where" })
  const stage = new Stage(live, canvas)
  stage.key = live.doc.palette[0]?.key ?? EMPTY
  const where = el("p", { id: "where", className: "where", "aria-live": "polite" })
  let at: Parameters<typeof stage.onHover>[0] = null
  const showWhere = () => tellOnce(where, whereText(live.doc, at))
  stage.onHover = (p) => { at = p; showWhere() }

  const toolButtons = new Map<ToolName, HTMLButtonElement>()
  const setTool = (tool: ToolName) => {
    stage.tool = tool
    canvas.dataset.tool = tool
    for (const [n, b] of toolButtons) b.ariaPressed = String(n === tool)
  }
  const tool = ([name, key]: (typeof TOOLS)[number]) => {
    const label = t(...([`tool.${name}`] as Said)), b = el("button", { type: "button", "aria-label": label, title: t("tool.key", { name: label, key }), onclick: () => setTool(name) }, icon(name))
    toolButtons.set(name, b)
    return b
  }
  const mirror = el("button", { type: "button", "aria-label": t("tool.mirror"), "aria-pressed": "false", title: t("tool.key", { name: t("tool.mirror"), key: "M" }), onclick: () => toggleMirror() }, icon("mirror"))
  const toggleMirror = () => { stage.mirror = !stage.mirror; mirror.ariaPressed = String(stage.mirror); stage.draw() }
  const undo = el("button", { type: "button", "aria-label": t("tool.undoMine"), title: t("tool.key", { name: t("tool.undo"), key: `${t("tool.ctrl")}+Z` }), onclick: () => step("undoable") }, icon("undo"))
  const redo = el("button", { type: "button", "aria-label": t("tool.redo"), title: t("tool.key", { name: t("tool.redo"), key: `${t("tool.ctrl")}+Shift+Z` }), onclick: () => step("redoable") }, icon("redo"))
  const step = (which: "undoable" | "redoable") => void live.step(which).catch((x) => toast(wordsOf(x)))
  const steps = el("div", { className: "steps" }, undo, redo)
  const rule = () => el("span", { role: "separator" })
  const bar = el("div", { role: "toolbar", focusgroup: "toolbar wrap block", "aria-orientation": "vertical", "aria-label": t("draw.tools"), className: "tools" },
    ...TOOLS.map(tool), rule(), mirror, el("span", { role: "separator", className: "last-rule" }), steps)
  roving(bar)
  setTool("pencil")

  // ---- 3D, facts, colours, settings ----
  const print = printBox()
  const colours = el("ul", { className: "colours" })
  // What to draw with lies next to the tools. What a colour is printed like is set in the list beside the preview.
  const chips = el("div", { role: "radiogroup", "aria-label": t("tool.colour"), className: "chips" })
  const add = el("button", { type: "button", "aria-label": t("colour.add"), title: t("colour.add"), onclick: () => {
    const used = new Set(live.doc.palette.map((s) => s.key)), hexes = new Set(live.doc.palette.map((s) => s.hex))
    const key = [..."abcdefghijklmnopqrstuvwxyz"].find((k) => !used.has(k))
    if (!key || used.size >= MAX_COLOURS) return toast(t("bad.colours", { n: MAX_COLOURS }))
    edit([{ t: "swatch", swatch: { key, name: t("colour.new", { n: used.size + 1 }), hex: NEW_COLOURS.find((h) => !hexes.has(h)) ?? "#888888", height: 0.8 } }], ["did.colourAdded"])
    choose(key)
    toast(t("colour.added"))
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
    const change = (patch: Partial<Swatch>, what: Said, stroke?: string) => { const s = now(); if (s) edit([{ t: "swatch", swatch: { ...s, ...patch } }], what, stroke) }
    let drag = ""
    // On click, not on change: after the eraser, the colour in use can be taken up again.
    const radio = el("input", { type: "radio", name: "colour", id: `c-${key}`, onclick: () => choose(key) })
    const chip = el("label", { className: "pot" }, radio, el("span", { className: "chip" }))
    const name = el("input", { type: "text", id: `n-${key}`, className: "name", maxLength: 40, "aria-label": t("colour.name"), onchange: () => { const to = name.value.trim() || t("colour.unnamed"); change({ name: to }, ["did.colourRenamed", { name: to }]) } })
    const slide = el("input", { type: "range", id: `h-${key}`, onpointerdown: () => (drag = newStroke()), onkeydown: () => (drag ||= newStroke()), onblur: () => (drag = ""),
      oninput: () => change({ height: slide.valueAsNumber }, ["did.colourHeight", { name: now()?.name ?? "" }], drag) })
    const out = el("output", { htmlFor: `h-${key}` })
    let pickStroke = ""
    const hex = el("input", { type: "color", id: `x-${key}`, onfocus: () => (pickStroke = newStroke()), oninput: () => change({ hex: hex.value }, ["did.colourChanged", { name: now()?.name ?? "" }], pickStroke ||= newStroke()) })
    const remove = el("button", { type: "button", className: "remove", title: t("colour.remove"), onclick: () => {
      edit([{ t: "unswatch", key }], ["did.colourRemoved", { name: now()?.name ?? "" }])
      toast(t("colour.removed"))
    } }, icon("cross"))
    const li = el("li", {}, el("span", { className: "dye", title: t("colour.change") }, hex, icon("pencil")), name, el("span", { className: "height" }, slide, out), remove)
    return { li, chip, update(s, place) {
      radio.checked = stage.key === key
      radio.ariaLabel = s.name
      chip.title = place < 9 ? `${s.name} (${place + 1})` : s.name
      for (const e of [chip, li]) e.style.setProperty("--c", s.hex)
      hex.ariaLabel = t("colour.filamentOf", { name: s.name })
      remove.ariaLabel = t("colour.removeOne", { name: s.name })
      if (document.activeElement !== name) name.value = s.name
      const l = live.doc.print.layer
      Object.assign(slide, { min: "0", max: String(Math.max(3, s.height)), step: String(l) })
      slide.value = String(s.height)
      slide.ariaLabel = t("colour.heightOf", { name: s.name })
      slide.ariaValueText = t("colour.heightSpoken", { mm: s.height, n: Math.round(s.height / l) })
      slide.style.setProperty("--fill", `${(s.height / Math.max(3, s.height)) * 100}%`)
      slide.style.setProperty("--tick", `${(l / Math.max(3, s.height)) * 100}%`)
      out.textContent = heightText(s.height, l)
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
    const s = el("select", { id, onchange: () => set(s.value) }, ...options.map(([v, text]) => el("option", { value: v }, text)))
    fields.push(() => (s.value = get()))
    return s
  }
  // Number fields go by the language of the browser, not of the page. Some take only a point and drop a comma without a word: 1,2 would become 12.
  app.addEventListener("beforeinput", ({ data, target }) => {
    if (data !== "," || !(target instanceof HTMLInputElement) || target.type !== "number") return
    let taken = false
    const take = () => { taken = true }
    target.addEventListener("input", take, { once: true })
    setTimeout(() => { target.removeEventListener("input", take); if (!taken && document.activeElement === target) document.execCommand("insertText", false, ".") })
  })
  const setPrint = (patch: Partial<Print>, what: Said) => edit([{ t: "print", patch }], what)
  const whole = (n: number) => Math.round(n)
  const plateField = field(t("set.plate"), colourChoice("coreHex", () => t("set.darkest")))
  fields.push(() => { plateField.hidden = bestLook(live.doc) })
  const settings = el("div", { className: "settings" },
    field(t("set.width"), number("w", MIN_SIDE, MAX_SIDE, 1, () => live.doc.w, (v) => edit([resize(live.doc, whole(v), live.doc.h)], ["did.canvas"])), "px"),
    field(t("set.height"), number("h", MIN_SIDE, MAX_SIDE, 1, () => live.doc.h, (v) => edit([resize(live.doc, live.doc.w, whole(v))], ["did.canvas"])), "px"),
    field(t("set.pixel"), number("pixel", 0.4, 5, 0.1, () => live.doc.print.pixel, (v) => setPrint({ pixel: v }, ["did.pixelSize"])), "mm"),
    field(t("set.thickness"), number("core", 0.4, 6, 0.2, () => live.doc.print.core, (v) => setPrint({ core: v }, ["did.thickness"])), "mm"),
    field(t("set.layer"), number("layer", 0.08, 0.32, 0.04, () => live.doc.print.layer, (v) => setPrint({ layer: v }, ["did.layer"])), "mm"),
    field(t("set.gap"), number("gap", 0, 0.5, 0.05, () => live.doc.print.gap, (v) => setPrint({ gap: v }, ["did.fit"])), "mm"),
    field(t("set.back"), choice("back", BACKS, () => live.doc.print.back, (v) => setPrint({ back: v as Print["back"] }, ["did.back"]))),
    field(t("set.base"), choice("stand", [["none", t("set.noBase")], ...BASES],
      () => { const p = live.doc.print; return p.stand === "none" ? "none" : BASES.some(([k]) => k === String(p.baseDiameter)) ? String(p.baseDiameter) : "25.6" },
      (v) => setPrint(v === "none" ? { stand: "none" } : { stand: "base", baseDiameter: Number(v) }, ["did.base"]))),
    plateField,
    field(t("set.baseColour"), colourChoice("baseHex", () => t(bestLook(live.doc) ? "set.asOutline" : "set.asPlate"))),
  )
  function colourChoice(which: "coreHex" | "baseHex", auto: () => string) {
    const s = el("select", { id: which, onchange: () => setPrint({ [which]: s.value }, [which === "coreHex" ? "did.plateColour" : "did.baseColour"]) })
    fields.push(() => {
      const none = which === "coreHex" ? "darkest" : "auto", now = live.doc.print[which], v = now === "auto" ? none : now, options: [string, string][] = [[none, auto()], ...live.doc.palette.map((p): [string, string] => [p.hex, p.name])]
      if (!options.some(([h]) => h === v)) options.push([v, v])
      if (document.activeElement !== s) s.replaceChildren(...options.map(([h, text]) => el("option", { value: h }, text)))
      s.value = v
    })
    return s
  }

  // ---- best look, or fewer filament changes ----
  let plate = "darkest"
  const way = (id: string, title: string, coreHex: () => string, what: Said) => {
    const radio = el("input", { type: "radio", name: "way", id, "aria-describedby": "why", onchange: () => setPrint({ coreHex: coreHex() }, what) })
    const cost = el("span", { className: "cost" })
    const edge = el("span", { className: "edge", "aria-hidden": "true" })
    return { radio, cost, edge, box: el("label", { className: "way" }, radio, el("span", { className: "face" }, edge, el("span", {}, el("strong", {}, title), " ", cost))) }
  }
  const best = way("best-look", t("way.best"), () => "auto", ["did.bestLook"]), saving = way("save-filament", t("way.saving"), () => plate, ["did.saveFilament"])
  const why = el("p", { id: "why" }), waysBox = el("fieldset", { className: "ways" }, el("legend", { className: "sr" }, t("way.legend")), best.box, saving.box, why)
  fields.push(() => {
    const d = live.doc, through = bestLook(d), edge = outlineColours(d), outline = edge.length === 1 ? edge[0] : null, plain = d.print.back === "plain", hexes = usedColours(d).filter((s) => s.hex !== coreColour(d)).map((s) => s.hex)
    if (d.print.coreHex !== "auto") plate = d.print.coreHex
    best.radio.checked = through
    saving.radio.checked = !through
    best.radio.disabled = plain
    why.textContent = plain ? t("way.plain")
      : outline && (through || outline === coreColour(d)) ? t("way.outline", { name: d.palette.find((s) => s.hex === outline)!.name })
      : t(through ? "way.through" : outline ? "way.plateSame" : "way.plate")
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
    const d = live.doc, through = bestLook(d), cost = (w: typeof best, n: number | null) => (w.cost.textContent = n == null ? "" : t("way.changes", { n }))
    cost(through ? best : saving, now)
    clearTimeout(compare)
    if (now == null || d.print.back === "plain") return void cost(through ? saving : best, null)
    compare = window.setTimeout(() => {
      const other = { ...d, print: { ...d.print, coreHex: through ? plate : "auto" } }, m = build(other)
      cost(through ? saving : best, m && filamentChanges(other, m))
    }, 250)
  }

  // ---- header ----
  const title = el("input", { type: "text", className: "title", id: "title", "aria-label": t("head.name"), maxLength: 60, onchange: () => edit([{ t: "name", name: title.value.trim() || t("mini.untitled") }], ["did.renamed"]),
    onkeydown: (e: KeyboardEvent) => { if (e.key === "Enter") title.blur() } })
  const rename = el("button", { type: "button", className: "rename", "aria-label": t("head.renameMini"), title: t("head.rename"), onclick: () => { title.focus(); title.select() } }, icon("pencil"))
  const people = el("span", { className: "people" }), watching = el("span", { className: "watching" })
  const here = el("button", { type: "button", className: "here", popovertarget: "people-here" }, people, watching)
  const drawingList = el("ul", {}), lookingList = el("ul", {}), lookingText = el("p", {}), peopleBox = el("section", { id: "people-here", popover: "auto", className: "people-box", "aria-label": t("people.box") },
    el("h2", {}, icon("pencil"), t("people.drawing")), drawingList, nameLine(live), el("h2", {}, icon("eye"), t("people.looking")), lookingList, lookingText)
  const save = () => { try { saveAsFile(live.doc); toast(t("head.saved")) } catch (e) { toast(wordsOf(e)) } }
  const menu = downloadMenu(id, live, toast, save)
  const life = lifeBar(id, live, save, toast), share = shareDialog(id, live, life), versions = versionsDialog(live, toast)
  const head = el("header", { className: "bar" },
    wordmark(), el("div", { className: "naming" }, title, rename), here,
    el("button", { type: "button", className: "secondary", onclick: () => share.open() }, t("head.share")),
    downloadButton())

  // ---- history ----
  const lastChange = el("span", { className: "last" })
  const history = el("ol", { className: "history", reversed: true })
  const historyBox = el("div", { id: "history", popover: "auto", className: "history-box" },
    el("div", { className: "history-head" }, el("h2", {}, t("history.title")), el("button", { type: "button", className: "secondary", onclick: () => { historyBox.hidePopover?.(); versions.open() } }, t("history.versions"))), history)
  const offline = el("p", { className: "offline", role: "status" })
  const foot = el("div", { className: "foot" }, where, offline, el("button", { type: "button", className: "log", popovertarget: "history" }, el("strong", {}, t("history.title")), lastChange))
  const what = (e: Entry) => (e.restored ? t("did.restored", { when: from(e.restored) }) : tell(heard(e.say) ?? e.label))
  const showHistory = () => {
    const last = live.entries.at(-1)
    lastChange.textContent = last ? t("history.last", { name: shownName(last.by.name), what: what(last) }) : t("history.none")
    history.replaceChildren(...live.entries.slice(-60).reverse().map((e) => el("li", { className: e.undone ? "undone" : "" },
      el("span", { className: "dot", style: `background:${e.by.colour}` }), el("span", { className: "what" }, el("strong", {}, shownName(e.by.name)), ` ${what(e)}`, e.turnedBy && el("span", { className: "turned" }, t(e.undone ? "history.undone" : "history.redone", { name: shownName(e.turnedBy) }))),
      el("button", { type: "button", className: "quiet", onclick: () => live.setUndone(e, !e.undone).catch((x) => toast(wordsOf(x))) }, t(e.undone ? "tool.redo" : "tool.undo")))))
    undo.ariaDisabled = String(!live.undoable)
    redo.ariaDisabled = String(!live.redoable)
  }

  const settingsBox = el("details", { className: "print" }, el("summary", {}, t("set.title")), settings), coloursBox = el("section", { className: "colours-box" }, el("h2", {}, t("list.filaments")), colours)
  // ---- small screens show one view at a time ----
  const tabs = el("div", { role: "group", "aria-label": t("tab.label"), className: "tabs" })
  const views = ([["draw", t("tab.draw"), "pencil"], ["colours", t("tab.colours"), "list"], ["print", t("tab.print"), "figure"]] as const).map(([name, label, sign]) =>
    ({ name, button: el("button", { type: "button", onclick: () => showView(name) }, icon(sign), el("span", {}, label)) }))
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
  // On phones the colours lie above the last line, which grows with what it has to say.
  new ResizeObserver(() => requestAnimationFrame(() => app.style.setProperty("--foot", `${foot.offsetHeight}px`))).observe(foot)
  placeSteps()

  const side = el("aside", { className: "side", "aria-label": t("draw.print") },
    print.view, print.facts, waysBox, print.problems, coloursBox, print.notes, settingsBox,
    links(startLink()))
  app.replaceChildren(head, life.bar,
    el("section", { className: "mat", "aria-label": t("draw.drawing") }, el("div", { className: "dock" }, bar, paint), canvas, showAll(stage), foot),
    side, tabs, menu, peopleBox, historyBox, share.dialog, versions.dialog, print.large, say)
  showView("draw")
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
      const r = print.show(live.doc), w = r.size_mm[0]
      stage.loose = r.loose
      stage.draw()
      tabs.classList.toggle("warn", r.problems.length > 0 && w > 0)
      views[2]!.button.ariaLabel = r.problems.length && w ? t("tab.attention", { tab: t("tab.print") }) : null
      showCosts(w ? r.filament_changes : null)
    })
  }
  /** One letter, and the number that tells people of the same name apart */
  const short = (name: string) => [...name][0]!.toUpperCase() + (/\((\d+)\)$/.exec(name)?.[1] ?? "")
  const showPeople = () => {
    const nameOf = (p: Person) => p.id === live.you.id ? t("people.you", { name: shownName(p.name) }) : p.kind === "agent" ? t("people.agent", { name: shownName(p.name) }) : shownName(p.name)
    people.replaceChildren(...live.people.map((p) => el("span", { title: p.id === live.you.id ? nameOf(p) : shownName(p.name), className: p.kind, style: `--who:${p.colour}` }, ...(p.kind === "agent" ? [[...shownName(p.name)][0]!, el("span", { className: "wide" }, [...shownName(p.name)].slice(1).join(""))] : [short(shownName(p.name))]))))
    drawingList.replaceChildren(...live.people.map((p) => el("li", {}, el("span", { className: "dot", style: `background:${p.colour}` }), nameOf(p))))
    showWatching()
  }
  const showWatching = () => {
    const n = live.counts.watching, names = live.watchers
    watching.hidden = !n
    watching.replaceChildren(icon("eye"), String(n))
    here.ariaLabel = t("people.count", { drawing: live.people.length, watching: n })
    here.title = t("people.title")
    const times = new Map<string, number>()
    for (const name of names ?? []) times.set(name, (times.get(name) ?? 0) + 1)
    lookingList.replaceChildren(...[...times].map(([name, k]) => el("li", {}, k > 1 ? t("people.pages", { name: shownName(name), n: k }) : shownName(name))))
    lookingText.textContent = names ? t(names.length ? "people.chosen" : "people.nobodyYet") : n ? t("people.some", { n }) : t("people.nobody")
  }
  live.on("doc", show)
  live.on("entries", showHistory)
  live.on("people", showPeople)
  live.on("counts", showWatching)
  live.on("watchers", showWatching)
  live.on("refused", (why) => toast(tell(why)))
  const showStatus = () => tellOnce(offline,
    !live.online ? (live.refusal ? tell(live.refusal) + (live.settled ? "" : ` ${t("status.onlyHere")}`) : t(live.life?.state === "locked" ? "view.offline" : "status.offline"))
    : live.unsaved ? t("status.unsaved") : "")
  live.on("status", showStatus)
  /** Read-only: everything that would change the drawing is out of reach. Looking and downloading go on. */
  const showLock = () => {
    const locked = live.life?.state === "locked"
    title.readOnly = rename.hidden = locked
    for (const part of [bar, steps, paint, waysBox, coloursBox, settings, history]) part.inert = locked
    document.body.classList.toggle("locked", locked)
    canvas.ariaLabel = t(locked ? "draw.boardLocked" : "draw.board")
  }
  live.on("life", showLock)
  show(); showHistory(); showPeople(); showStatus(); showLock()
  follow(live, id)

  addEventListener("keydown", (e) => {
    const target = e.target as HTMLElement
    if (target.matches?.("input:not([type=range], [type=radio], [type=color]), select, textarea") || document.querySelector("dialog[open]")) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); return step(e.shiftKey ? "redoable" : "undoable") }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); return step("redoable") }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const hit = TOOLS.find((x) => x[1] === e.key.toUpperCase())
    if (hit) setTool(hit[0])
    else if (e.key.toLowerCase() === "m") toggleMirror()
    else if (/^[1-9]$/.test(e.key)) { const s = live.doc.palette[Number(e.key) - 1]; if (s) choose(s.key) }
  })

  // Another language means opening the page again, which must not cost anything that is not sent yet.
  leaving.ready = () => live.online && live.settled
  leaving.waits = (go) => { for (const e of ["status", "entries", "refused"] as const) live.on(e, () => { if (leaving.ready()) go() }) }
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
