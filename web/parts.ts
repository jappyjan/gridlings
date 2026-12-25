// What the drawing page and the page for looking only have in common.
import { swatchOf, type Doc, type Print, type Pt } from "../shared/doc.ts"
import { knows, speak, t, tell, type Key } from "../shared/say.ts"
import { build, report } from "../shared/solid.ts"
import { ORCA_PRINTERS } from "../shared/threemf.ts"
import { copies } from "./copies.ts"
import { el, icon, prefs, rich } from "./dom.ts"
import { saveAsFile } from "./file.ts"
import { Live } from "./live.ts"
import { askName, nameDialog } from "./name.ts"
import { leaving, preferred } from "./language.ts"
import { openedOffline } from "./net.ts"
import type { Pose, Preview } from "./preview.ts"
import { reachable } from "./reach.ts"
import { foot, serverSays, site, startLink, startPage, wordmark } from "./site.ts"
import { SLICERS, slicerLink, systemOf, type Slicer } from "./slicers.ts"
import type { Stage } from "./stage.ts"

/** Screen readers read a status again whenever it is set, so set it only when it changes. */
export const tellOnce = (node: HTMLElement, text: string) => { if (node.textContent !== text) node.textContent = text }

/** Connects, and says meanwhile what is going on. Null if there is no such mini any more; the page then says so. */
export async function connect(app: HTMLElement, id: string, looks = false): Promise<Live | null> {
  document.body.className = "studio"
  const opening = el("p", { className: "opening", role: "status" }, t("open.opening"))
  app.replaceChildren(opening)
  const live = new Live(id, looks)
  // The first time there is nothing to see yet, so the question has the page to itself.
  live.on("nameless", async () => {
    if (live.doc) await nameDialog(live, true)
    else {
      await askName(app, id, looks)
      document.body.className = "studio"
      app.replaceChildren(opening)
      tellOnce(opening, t("open.opening"))
    }
    live.introduce()
  })
  // Without a connection there may still be a copy of it here. The page goes on trying behind it.
  let alone = false
  const showAlone = async () => {
    if (alone || live.doc) return
    alone = true
    const copy = copies.of(id)
    if (copy) return (await import("./view.ts")).showCopy(app, id, copy, () => !live.doc)
    document.body.className = "home page"
    document.title = `${t("offline.title")} · Gridlings`
    app.replaceChildren(el("header", { className: "page-head" }, wordmark(), el("h1", {}, t("offline.title"))), opening, foot(startLink()))
    tellOnce(opening, t("offline.mini"))
  }
  if (openedOffline()) void showAlone()
  const stop = live.on("status", () => {
    if (live.online || live.nameless || alone) return
    if (!live.refusal) void reachable().then((there) => { if (!there && !live.online) void showAlone() })
    if (!opening.previousSibling) {
      document.body.className = "home page"
      app.replaceChildren(el("header", { className: "page-head" }, wordmark(), el("h1", {}, t("open.cannot"))), opening, foot(startLink()))
    }
    tellOnce(opening, tell(live.refusal) || t("open.trying"))
  })
  await live.connect()
  stop()
  document.querySelectorAll("dialog[open]").forEach((d) => (d as HTMLDialogElement).close()) // of the copy
  live.on("removed", () => copies.drop(id))
  if (live.removed) { copies.drop(id); showRemoved(app, live); return null }
  document.body.className = looks ? "studio viewing" : "studio"
  live.on("removed", () => showRemoved(app, live))
  return live
}

/** Instead of an error, and instead of trying forever */
function showRemoved(app: HTMLElement, live: Live) {
  document.querySelectorAll("dialog[open]").forEach((d) => (d as HTMLDialogElement).close())
  document.body.className = "home page"
  document.title = `${t(live.replaced ? "open.linkGoneTab" : "open.goneTab")} · Gridlings`
  const title = el("h1", { tabIndex: -1 }, t(live.replaced ? "open.linkGone" : "open.gone")), maySave = !!live.doc && !live.looks
  const why = el("p", {}, live.replaced ? `${tell(live.removed)} ${t("open.askOwner")}` : tell(live.removed))
  // It may be the owner's own other tab.
  if (live.replaced) void site().then((s) => { if (s?.account) why.append(" ", ...rich(t("open.yours"), (text) => el("a", { href: "/gallery" }, text))) })
  app.replaceChildren(
    el("header", { className: "page-head" }, wordmark(), title),
    why,
    maySave ? el("p", {}, t("open.still")) : "",
    el("div", { className: "tools-row" },
      maySave ? el("button", { type: "button", className: "primary", onclick: () => saveAsFile(live.doc) }, t("save.file")) : "",
      el("a", { className: maySave ? "secondary" : "primary", href: startPage() }, t("open.new"))),
    foot())
  title.focus()
  // Opening the page again would lose the drawing that can still be saved here, so only the words change.
  leaving.ready = () => !maySave
  leaving.waits = () => {
    if (!knows(preferred())) return
    speak(preferred())
    document.documentElement.lang = preferred()
    showRemoved(app, live)
  }
}

export const BACKS: [Print["back"], string][] = [["double", t("back.double")], ["picture", t("back.picture")], ["plain", t("back.plain")]]
/** By diameter in mm */
export const BASES: [string, string][] = [["25.6", t("base.inch1")], ["51.2", t("base.inch2")], ["32", t("base.mm32")], ["40", t("base.mm40")]]
export const whereText = (d: Doc, at: Pt | null) => (at ? t("where.pixel", { x: at[0] + 1, y: at[1] + 1, colour: swatchOf(d, d.cells[at[1] * d.w + at[0]]!)?.name ?? t("empty") }) : "")

/** Shows while the drawing is zoomed in, and leads back to all of it. */
export function showAll(stage: Stage) {
  const all = el("button", { type: "button", className: "show-all", hidden: true, onclick: () => {
    if (document.activeElement === all) stage.canvas.focus() // the button goes away
    stage.showAll()
  } }, t("show.all"))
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
  const poses = el("div", { role: "group", "aria-label": t("preview.label"), className: "switch" })
  let preview: Preview | null = null, pose: Pose = "standing", shown: Doc | undefined
  for (const [p, label] of [["standing", t("preview.standing")], ["apart", t("preview.apart")], ["plate", t("preview.plate")]] as [Pose, string][])
    poses.append(el("button", { type: "button", "aria-pressed": String(p === "standing"), onclick: (e: Event) => {
      for (const b of poses.children) b.ariaPressed = String(b === e.currentTarget)
      pose = p
      if (preview) preview.pose = p
    } }, label))
  const facts = el("dl", { className: "stats" }), problems = el("ul", { className: "checks" }), notes = el("ul", { className: "checks" })
  const scene = el("div", { className: "scene" }, poses)
  // There is one 3D scene: it moves into the dialog and back, and keeps its angle.
  const large = el("dialog", { closedby: "any", className: "large", "aria-label": t("preview.title"), onclose: () => view.prepend(scene) },
    el("form", { method: "dialog" }, el("button", { className: "corner", "aria-label": t("close"), title: t("preview.close") }, icon("close"))))
  const enlarge = el("button", { type: "button", className: "corner", "aria-label": t("preview.enlargeLabel"), title: t("preview.enlarge"), onclick: () => { large.prepend(scene); large.showModal() } }, icon("enlarge"))
  const view = el("section", { className: "view" }, scene)
  // Three.js is far larger than everything else together. Nobody has to wait for it to draw.
  void import("./preview.ts").then((m) => {
    try { preview = new m.Preview() } catch { return void scene.prepend(el("p", { className: "no3d" }, t("preview.none"))) } // no WebGL: everything else still works
    preview.canvas.setAttribute("role", "img")
    preview.canvas.ariaLabel = t("preview.canvas")
    preview.pose = pose
    scene.prepend(preview.canvas)
    view.append(enlarge)
    if (shown) preview.show(shown)
  }, () => scene.prepend(el("p", { className: "no3d" }, t("preview.missing"))))
  return {
    view, large, facts, problems, notes,
    show(doc: Doc) {
      const r = report(doc, build(doc)), [w, h, thick] = r.size_mm
      shown = doc
      preview?.show(doc)
      facts.replaceChildren(...([
        [t("facts.size"), w ? t("facts.sizeValue", { w, h: h!, t: thick! }) : "–"], [t("facts.weight"), w ? t("facts.weightValue", { n: r.grams }) : "–"],
        [t("facts.needs"), t("facts.filaments", { n: r.filaments.length })],
      ] as const).map(([k, v]) => el("div", {}, el("dt", { className: "sr" }, k), el("dd", {}, v))))
      problems.replaceChildren(...r.problems.map((p) => el("li", { className: "problem" }, tell(p))))
      notes.replaceChildren(...r.notes.map((p) => el("li", {}, tell(p))))
      return r
    },
  }
}

/** The menu under the button for downloading. `id` is the link this page was opened with. */
export function downloadMenu(id: string, live: Live, toast: (text: string, ms?: number) => void, save?: () => void) {
  /** Says what is in the way of a print file. */
  const printable = () => {
    const no = !live.online ? t("get.offline")
      : !live.settled ? t("get.unsent")
      : !/[^.]/.test(live.doc.cells) ? t("get.empty") : ""
    // Also with a message: on a narrow screen the open menu would cover it.
    menu.hidePopover?.()
    if (no) toast(no)
    return !no
  }
  const refusal = async (r: Response | null, otherwise: string): Promise<string> => {
    const answer = r && !r.ok ? await r.json().catch(() => null) : null
    return serverSays(answer) || (r && !r.ok ? t("no.trouble") : otherwise)
  }
  const get = async (orca?: string) => {
    if (!printable()) return
    toast(t("get.making"))
    const r = await fetch(`/api/minis/${id}/mini.3mf${orca ? `?orca=${orca}` : ""}`).catch(() => null), file = r?.ok ? await r.blob().catch(() => null) : null
    if (!file) return toast(await refusal(r, t("get.failed")))
    const href = URL.createObjectURL(file)
    el("a", { href, download: /filename="([^"]+)"/.exec(r!.headers.get("content-disposition") ?? "")?.[1] ?? "mini.3mf" }).click()
    setTimeout(() => URL.revokeObjectURL(href), 60_000)
    toast(t(orca ? "get.orcaDone" : "get.bambuDone"))
  }
  const system = systemOf(navigator, matchMedia("(any-hover: hover)").matches)
  const openIn = async (slicer: Slicer) => {
    const name = { slicer: slicer.name }
    if (!printable()) return
    toast(t("get.linking", name))
    // A slicer must not start long after the click, when nobody expects it any more. Browsers may refuse that too.
    const r = await fetch(`/api/minis/${id}/print-link`, { method: "POST", body: JSON.stringify(slicer.printer ? { orca: printer.value } : {}), signal: AbortSignal.timeout(5000) }).catch(() => null)
    const file: unknown = r?.ok ? (await r.json().catch(() => null))?.file : null
    if (typeof file !== "string") return toast(await refusal(r, t("get.linkFailed")), 10_000)
    el("a", { href: slicerLink(slicer, file, system) }).click()
    // Whether a program opened is something no browser tells.
    toast([t("get.asked", name), slicer.trusts && t("get.trust", name), slicer.matches && t("get.match"), t("get.nothing", name)].filter(Boolean).join(" "), 15_000)
  }
  const printer = el("select", { id: "orca-printer", onchange: () => prefs.set("orca", printer.value) }, ...Object.entries(ORCA_PRINTERS).map(([k, p]) => el("option", { value: k }, p.name)))
  printer.value = prefs.get("orca", "a1mini")
  const menu = el("div", { id: "more-files", popover: "auto", className: "menu" },
    el("div", { role: "group", "aria-labelledby": "download-for" },
      el("h2", { id: "download-for" }, t("get.for")),
      el("button", { type: "button", onclick: () => get() }, el("strong", {}, t("get.bambu")), el("span", {}, t("get.bambuWhy"))),
      el("button", { type: "button", onclick: () => get(printer.value) }, el("strong", {}, "OrcaSlicer"), el("span", {}, t("get.orcaWhy"))),
      el("div", { className: "orca" }, el("label", { htmlFor: "orca-printer" }, t("get.printer")), printer)),
    system !== "mobile" && el("div", { role: "group", "aria-labelledby": "open-in", "aria-describedby": "open-in-how", className: "open-in" },
      el("h2", { id: "open-in" }, t("get.openIn")), el("p", { id: "open-in-how" }, t("get.openHow")),
      ...SLICERS.map((s) => el("button", { type: "button", onclick: () => openIn(s) }, t("get.openOne", { slicer: s.name })))),
    save && el("button", { type: "button", onclick: () => { menu.hidePopover?.(); save() } }, el("strong", {}, t("save.file")), el("span", {}, t("get.fileWhy"))))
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
/** On small phones only a part of the words is there. */
export const downloadButton = () => el("button", { type: "button", className: "primary", id: "download", "aria-label": t("get.button").replace(/[[\]]/g, ""), popovertarget: "more-files" }, ...rich(t("get.button"), (text) => el("span", { className: "wide" }, text)))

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
