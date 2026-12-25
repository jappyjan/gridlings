// What the drawing page and the page for looking only have in common.
import { swatchOf, type Doc, type Print, type Pt } from "../shared/doc.ts"
import { build, report } from "../shared/solid.ts"
import { ORCA_PRINTERS } from "../shared/threemf.ts"
import { el, icon, prefs } from "./dom.ts"
import { Live } from "./live.ts"
import { askName, nameDialog } from "./name.ts"
import { Preview, type Pose } from "./preview.ts"
import { legalLinks, saveAsFile, site } from "./site.ts"
import { BAMBU_STEPS, SLICERS, slicerLink, systemOf, type Slicer } from "./slicers.ts"
import type { Stage } from "./stage.ts"

/** Screen readers read a status again whenever it is set, so set it only when it changes. */
export const tellOnce = (node: HTMLElement, text: string) => { if (node.textContent !== text) node.textContent = text }

/** Connects, and says meanwhile what is going on. Null if there is no such mini any more; the page then says so. */
export async function connect(app: HTMLElement, id: string, looks = false): Promise<Live | null> {
  document.body.className = "studio"
  const opening = el("p", { className: "opening", role: "status" }, "Opening the mini…")
  app.replaceChildren(opening)
  const live = new Live(id, looks)
  // The first time there is nothing to see yet, so the question has the page to itself.
  live.on("nameless", async () => {
    if (live.doc) await nameDialog(live, true)
    else {
      await askName(app, id, looks)
      document.body.className = "studio"
      app.replaceChildren(opening)
      tellOnce(opening, "Opening the mini…")
    }
    live.introduce()
  })
  const stop = live.on("status", () => {
    if (live.online || live.nameless) return
    if (!opening.previousSibling) {
      document.body.className = "home page"
      app.replaceChildren(el("header", { className: "page-head" }, el("a", { href: "/", className: "wordmark" }, "Gridlings"), el("h1", {}, "This mini cannot be opened")), opening, el("footer", { className: "links" }, el("a", { href: "/" }, "Start page"), ...legalLinks()))
    }
    tellOnce(opening, live.refusal || "The server could not be reached. This page keeps trying.")
  })
  await live.connect()
  stop()
  if (live.removed) { showRemoved(app, live); return null }
  document.body.className = looks ? "studio viewing" : "studio"
  live.on("removed", () => showRemoved(app, live))
  return live
}

/** Instead of an error, and instead of trying forever */
function showRemoved(app: HTMLElement, live: Live) {
  document.querySelectorAll("dialog[open]").forEach((d) => (d as HTMLDialogElement).close())
  document.body.className = "home page"
  document.title = `${live.replaced ? "Link no longer works" : "Removed"} · Gridlings`
  const title = el("h1", { tabIndex: -1 }, live.replaced ? "This link no longer works" : "This mini is gone"), maySave = !!live.doc && !live.looks
  const why = el("p", {}, live.replaced ? `${live.removed} Ask the owner for the new one.` : live.removed)
  // It may be the owner's own other tab.
  if (live.replaced) void site().then((s) => { if (s?.account) why.append(" If the mini is yours, open it from ", el("a", { href: "/gallery" }, "your gallery"), ".") })
  app.replaceChildren(
    el("header", { className: "page-head" }, el("a", { href: "/", className: "wordmark" }, "Gridlings"), title),
    why,
    maySave ? el("p", {}, "This page still has the drawing as you last saw it. Save it as a file, then open the file on the start page to go on with it under a new link.") : "",
    el("div", { className: "tools-row" },
      maySave ? el("button", { type: "button", className: "primary", onclick: () => saveAsFile(live.doc) }, "Save as file") : "",
      el("a", { className: maySave ? "secondary" : "primary", href: "/" }, "Start a new mini")),
    el("footer", { className: "links" }, ...legalLinks()))
  title.focus()
}

export const BACKS: [Print["back"], string][] = [["double", "Relief, two halves"], ["picture", "Flat drawing"], ["plain", "One colour"]]
/** By diameter in mm */
export const BASES: [string, string][] = [["25.6", "1 inch grid"], ["51.2", "2 inch grid"], ["32", "32 mm round"], ["40", "40 mm round"]]
export const whereText = (d: Doc, at: Pt | null) => (at ? `Column ${at[0] + 1}, row ${at[1] + 1}: ${swatchOf(d, d.cells[at[1] * d.w + at[0]]!)?.name ?? "empty"}` : "")

/** Shows while the drawing is zoomed in, and leads back to all of it. */
export function showAll(stage: Stage) {
  const all = el("button", { type: "button", className: "show-all", hidden: true, onclick: () => {
    if (document.activeElement === all) stage.canvas.focus() // the button goes away
    stage.showAll()
  } }, "Show all")
  stage.onZoom = (zoomed) => { all.hidden = !zoomed }
  return all
}

export function toaster() {
  const say = el("p", { role: "status", className: "toast" })
  let quiet = 0
  /** `stay`: if the person is in another program by then, it waits until they are back. */
  const hide = (ms: number, stay: boolean) => {
    clearTimeout(quiet)
    const mine = (quiet = window.setTimeout(() => { if (!stay || document.hasFocus()) say.classList.remove("on") }, ms))
    // The time starts again when they are back, unless there is another message by then.
    if (stay) addEventListener("focus", () => { if (quiet === mine && say.classList.contains("on")) hide(ms, stay) }, { once: true })
  }
  return { say, toast(text: string, ms?: number) { say.textContent = text; say.classList.add("on"); hide(ms ?? 4500, !!ms) } }
}

/** The mini in 3D, and what is known about the print */
export function printBox() {
  const poses = el("div", { role: "group", "aria-label": "Preview", className: "switch" })
  let preview: Preview | null = null
  try { preview = new Preview() } catch { /* no WebGL: everything else still works */ }
  for (const [p, label] of [["standing", "Standing"], ["apart", "Taken apart"], ["plate", "Print bed"]] as [Pose, string][])
    poses.append(el("button", { type: "button", "aria-pressed": String(p === "standing"), onclick: (e: Event) => {
      for (const b of poses.children) b.ariaPressed = String(b === e.currentTarget)
      if (preview) preview.pose = p
    } }, label))
  if (preview) { preview.canvas.setAttribute("role", "img"); preview.canvas.ariaLabel = "3D preview of the printed mini. Drag to turn it." }
  const facts = el("dl", { className: "stats" }), problems = el("ul", { className: "checks" }), notes = el("ul", { className: "checks" })
  const scene = el("div", { className: "scene" }, preview?.canvas ?? el("p", { className: "no3d" }, "This browser cannot show the 3D preview. Everything else still works."), poses)
  // There is one 3D scene: it moves into the dialog and back, and keeps its angle.
  const large = el("dialog", { closedby: "any", className: "large", "aria-label": "3D preview", onclose: () => view.prepend(scene) },
    el("form", { method: "dialog" }, el("button", { className: "corner", "aria-label": "Close", title: "Close (Esc)" }, icon("close"))))
  const view = el("section", { className: "view" }, scene,
    preview && el("button", { type: "button", className: "corner", "aria-label": "Enlarge the 3D preview", title: "Enlarge", onclick: () => { large.prepend(scene); large.showModal() } }, icon("enlarge")))
  return {
    view, large, facts, problems, notes,
    show(doc: Doc) {
      const r = report(doc, build(doc)), [w, h, t] = r.size_mm
      preview?.show(doc)
      facts.replaceChildren(...([
        ["Size", w ? `${w} × ${h} × ${t} mm` : "–"], ["Weight", w ? `${r.grams} g` : "–"],
        ["Needs", `${r.filaments.length} ${r.filaments.length === 1 ? "filament" : "filaments"}`],
      ] as const).map(([k, v]) => el("div", {}, el("dt", { className: "sr" }, k), el("dd", {}, v))))
      problems.replaceChildren(...r.problems.map((p) => el("li", { className: "problem" }, p)))
      notes.replaceChildren(...r.notes.map((p) => el("li", {}, p)))
      return r
    },
  }
}

/** The menu under "Download 3MF". `id` is the link this page was opened with. */
export function downloadMenu(id: string, live: Live, toast: (t: string, ms?: number) => void, save?: () => void) {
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
    toast(orca ? "Downloaded. OrcaSlicer opens it with the colours already assigned." : `Downloaded. In Bambu Studio, ${BAMBU_STEPS}`)
  }
  const system = systemOf(navigator, matchMedia("(any-hover: hover)").matches)
  const openIn = async (slicer: Slicer) => {
    if (!printable()) return
    toast(`Making a link for ${slicer.name}.`)
    // A slicer must not start long after the click, when nobody expects it any more. Browsers may refuse that too.
    const r = await fetch(`/api/minis/${id}/print-link`, { method: "POST", body: JSON.stringify(slicer.printer ? { orca: printer.value } : {}), signal: AbortSignal.timeout(5000) }).catch(() => null)
    const file: unknown = r?.ok ? (await r.json().catch(() => null))?.file : null
    if (typeof file !== "string") return toast(await refusal(r, "The link could not be made. Check your connection and try again."), 10_000)
    el("a", { href: slicerLink(slicer, file, system) }).click()
    // Whether a program opened is something no browser tells.
    toast(`Asked your browser to open ${slicer.name}. ${slicer.hint ? slicer.hint + " " : ""}If nothing happens, install ${slicer.name} or use the normal download.`, 15_000)
  }
  const printer = el("select", { id: "orca-printer", onchange: () => prefs.set("orca", printer.value) }, ...Object.entries(ORCA_PRINTERS).map(([k, p]) => el("option", { value: k }, p.name)))
  printer.value = prefs.get("orca", "a1mini")
  const menu = el("div", { id: "more-files", popover: "auto", className: "menu" },
    el("div", { role: "group", "aria-labelledby": "download-for" },
      el("h2", { id: "download-for" }, "Download for"),
      el("button", { type: "button", onclick: () => get() }, el("strong", {}, "Bambu Studio and others"), el("span", {}, "Standard 3MF. You match the colours to your filaments while importing.")),
      el("button", { type: "button", onclick: () => get(printer.value) }, el("strong", {}, "OrcaSlicer"), el("span", {}, "Colours are already assigned for the printer below.")),
      el("div", { className: "orca" }, el("label", { htmlFor: "orca-printer" }, "Printer"), printer)),
    system !== "mobile" && el("div", { role: "group", "aria-labelledby": "open-in", "aria-describedby": "open-in-how", className: "open-in" },
      el("h2", { id: "open-in" }, "Open in"), el("p", { id: "open-in-how" }, "Without downloading first. OrcaSlicer uses the printer chosen above."),
      ...SLICERS.map((s) => el("button", { type: "button", onclick: () => openIn(s) }, `Open in ${s.name}`))),
    save && el("button", { type: "button", onclick: () => { menu.hidePopover?.(); save() } }, el("strong", {}, "Save as file"), el("span", {}, "A picture of the drawing, with everything needed to go on with it. Open it on the start page.")))
  // A button closes the menu, so the second click of a double click would hit what is below, and draw on the board.
  // Clicks elsewhere are meant, and so are those by keyboard, which have no place.
  menu.addEventListener("click", (first) => {
    if (!first.detail || !(first.target as Element).closest("button")) return
    const stop = (e: MouseEvent) => {
      if (!menu.contains(e.target as Node) && Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) < 10) { e.preventDefault(); e.stopPropagation() }
    }
    for (const type of ["pointerdown", "click"] as const) { addEventListener(type, stop, true); setTimeout(() => removeEventListener(type, stop, true), 500) }
  })
  return menu
}
export const downloadButton = () => el("button", { type: "button", className: "primary", id: "download", popovertarget: "more-files" }, "Download", el("span", { className: "wide" }, " 3MF"))

/** Popovers sit next to the button that opens them; done by hand where anchor positioning is missing. */
export function placeMenus(list: [string, HTMLElement][]) {
  if (CSS.supports("position-area", "block-end")) return
  for (const [sel, box] of list) box.addEventListener("toggle", () => {
    const b = document.querySelector(sel)!.getBoundingClientRect(), m = box.getBoundingClientRect()
    box.style.inset = "auto"
    box.style.left = `${Math.max(8, Math.min(b.right - m.width, innerWidth - m.width - 8))}px`
    box.style.top = `${b.bottom + m.height + 8 < innerHeight ? b.bottom + 6 : Math.max(8, b.top - m.height - 6)}px`
  })
}
