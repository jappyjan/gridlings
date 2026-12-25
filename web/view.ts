// The page behind a view-only link: the drawing live, in 3D and as a file, and nothing to change it with.
import { heightText } from "../shared/doc.ts"
import { bestLook } from "../shared/solid.ts"
import { el, icon, recent } from "./dom.ts"
import { BACKS, BASES, connect, downloadButton, downloadMenu, placeMenus, printBox, showAll, tellOnce, toaster, whereText } from "./parts.ts"
import { nameLine } from "./name.ts"
import { shareView } from "./share.ts"
import { legalLinks } from "./site.ts"
import { Stage } from "./stage.ts"
import { offerTools } from "./webmcp.ts"

export async function openView(app: HTMLElement, id: string) {
  const live = await connect(app, id, true)
  if (!live) return
  const { say, toast } = toaster()

  const canvas = el("canvas", { className: "board", tabIndex: 0, role: "application", "aria-label": "Drawing, view only. Arrow keys move over it and say the colours.", "aria-describedby": "where" })
  const stage = new Stage(live, canvas), where = el("p", { id: "where", className: "where", "aria-live": "polite" })
  let at: Parameters<typeof stage.onHover>[0] = null
  const showWhere = () => tellOnce(where, whereText(live.doc, at))
  stage.onHover = (p) => { at = p; showWhere() }

  const print = printBox(), title = el("h1", { className: "title" }), counts = el("p", { className: "counts" }), offline = el("p", { className: "offline", role: "status" })
  const colours = el("ul", { className: "colours" }), settings = el("dl", { className: "facts" }), changes = el("span", {})
  const menu = downloadMenu(id, live, toast), share = shareView(id)
  app.replaceChildren(
    el("header", { className: "bar" }, el("a", { href: "/", className: "wordmark" }, "Gridlings"), title,
      counts, el("p", { className: "badge" }, icon("eye"), "View only"),
      el("button", { type: "button", className: "secondary", onclick: () => share.showModal() }, "Share"), downloadButton()),
    el("section", { className: "mat", "aria-label": "Drawing" }, canvas, showAll(stage), el("div", { className: "foot" }, where, offline)),
    el("aside", { className: "side", "aria-label": "Print" }, print.view, print.facts, print.problems, print.notes,
      el("section", {}, el("h2", {}, "Colours and heights"), colours),
      el("section", {}, el("h2", {}, "Size and print settings"), settings),
      nameLine(live),
      el("footer", { className: "links" }, el("a", { href: "/" }, "Start a mini of your own"), ...legalLinks())),
    menu, share, print.large, say)
  placeMenus([["#download", menu]])

  let wait = 0
  const show = () => {
    const d = live.doc, p = d.print
    title.textContent = d.name
    document.title = `${d.name} · Gridlings`
    showWhere()
    colours.replaceChildren(...d.palette.map((s) => el("li", { style: `--c:${s.hex}` }, el("span", { className: "chip" }), el("span", { className: "name" }, s.name), el("span", { className: "height" }, heightText(s.height, p.layer)))))
    settings.replaceChildren(...([
      ["Canvas", `${d.w} × ${d.h} px`], ["Pixel size", `${p.pixel} mm`], ["Way to print", bestLook(d) ? "Best look" : "Save filament"], ["Filament changes", changes], ["Body thickness", `${p.core} mm`], ["Layer height", `${p.layer} mm`],
      ["Back side", BACKS.find(([k]) => k === p.back)?.[1] ?? p.back], ["Base", p.stand === "none" ? "No base" : BASES.find(([k]) => k === String(p.baseDiameter))?.[1] ?? `${p.baseDiameter} mm round`],
    ] as const).map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v))))
    wait ||= requestAnimationFrame(() => { wait = 0; const r = print.show(live.doc); stage.loose = r.loose; changes.textContent = r.size_mm[0] ? `about ${r.filament_changes}` : "–"; stage.draw() })
  }
  const showCounts = () => { const { drawing, watching } = live.counts; counts.textContent = `${drawing} drawing, ${watching} looking` }
  const showStatus = () => tellOnce(offline, live.online ? "" : live.refusal || "Offline. This page connects again by itself.")
  live.on("doc", show)
  live.on("counts", showCounts)
  live.on("status", showStatus)
  live.on("refused", toast)
  show(); showCounts(); showStatus()
  recent.add(id, live.doc.name)
  addEventListener("pagehide", () => { if (!live.removed) recent.add(id, live.doc.name) })
  await offerTools(live, id)
}
