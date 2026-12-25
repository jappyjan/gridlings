// The page behind a view-only link: the drawing live, in 3D and as a file, and nothing to change it with.
import { heightText } from "../shared/doc.ts"
import { t, tell } from "../shared/say.ts"
import { el, icon, recent } from "./dom.ts"
import { BACKS, BASES, connect, downloadButton, downloadMenu, placeMenus, printBox, showAll, tellOnce, toaster, whereText } from "./parts.ts"
import { nameLine } from "./name.ts"
import { shareView } from "./share.ts"
import { foot, startPage, wordmark } from "./site.ts"
import { Stage } from "./stage.ts"
import { offerTools } from "./webmcp.ts"

export async function openView(app: HTMLElement, id: string) {
  const live = await connect(app, id, true)
  if (!live) return
  const { say, toast } = toaster()

  const canvas = el("canvas", { className: "board", tabIndex: 0, role: "application", "aria-label": t("view.board"), "aria-describedby": "where" })
  const stage = new Stage(live, canvas), where = el("p", { id: "where", className: "where", "aria-live": "polite" })
  let at: Parameters<typeof stage.onHover>[0] = null
  const showWhere = () => tellOnce(where, whereText(live.doc, at))
  stage.onHover = (p) => { at = p; showWhere() }

  const print = printBox(), title = el("h1", { className: "title" }), counts = el("p", { className: "counts" }), offline = el("p", { className: "offline", role: "status" })
  const colours = el("ul", { className: "colours" }), settings = el("dl", { className: "facts" }), changes = el("span", {})
  const menu = downloadMenu(id, live, toast), share = shareView(id)
  app.replaceChildren(
    el("header", { className: "bar" }, wordmark(), title,
      counts, el("p", { className: "badge" }, icon("eye"), t("view.only")),
      el("button", { type: "button", className: "secondary", onclick: () => share.showModal() }, t("head.share")), downloadButton()),
    el("section", { className: "mat", "aria-label": t("draw.drawing") }, canvas, showAll(stage), el("div", { className: "foot" }, where, offline)),
    el("aside", { className: "side", "aria-label": t("draw.print") }, print.view, print.facts, print.problems, print.notes,
      el("section", {}, el("h2", {}, t("list.colours")), colours),
      el("section", {}, el("h2", {}, t("set.title")), settings),
      nameLine(live),
      foot(el("a", { href: startPage() }, t("view.own")))),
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
      [t("view.canvas"), t("px", { w: d.w, h: d.h })], [t("set.pixel"), t("mm", { n: p.pixel })], [t("view.changes"), changes], [t("set.thickness"), t("mm", { n: p.core })], [t("set.layer"), t("mm", { n: p.layer })],
      [t("set.back"), BACKS.find(([k]) => k === p.back)?.[1] ?? p.back], [t("set.base"), p.stand === "none" ? t("set.noBase") : BASES.find(([k]) => k === String(p.baseDiameter))?.[1] ?? t("view.baseRound", { n: p.baseDiameter })],
    ] as const).map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v))))
    wait ||= requestAnimationFrame(() => { wait = 0; const r = print.show(live.doc); stage.loose = r.loose; changes.textContent = r.size_mm[0] ? t("view.about", { n: r.filament_changes }) : "–"; stage.draw() })
  }
  const showCounts = () => { const { drawing, watching } = live.counts; counts.textContent = t("view.counts", { drawing, watching }) }
  const showStatus = () => tellOnce(offline, live.online ? "" : tell(live.refusal) || t("view.offline"))
  live.on("doc", show)
  live.on("counts", showCounts)
  live.on("status", showStatus)
  live.on("refused", (why) => toast(tell(why)))
  show(); showCounts(); showStatus()
  recent.add(id, live.doc.name)
  addEventListener("pagehide", () => { if (!live.removed) recent.add(id, live.doc.name) })
  await offerTools(live, id)
}
