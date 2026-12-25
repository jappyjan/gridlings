// The dialog under "Share": one link for looking and one for drawing, and what sets them apart.
import { t } from "../shared/say.ts"
import { copy, el, icon, recent } from "./dom.ts"
import type { Live } from "./live.ts"
import type { LifeBar } from "./life.ts"
import { ask, confirm, note, when, wordsOf } from "./site.ts"

type What = "View" | "Edit" | "Command" | "Ask"
/** A text to copy. `what` is named once it is copied. */
function row(id: string, label: string, value: string, what: What, tell: (text: string) => void) {
  const field = el("input", { id, type: "text", readOnly: true, value, onfocus: () => field.select() })
  const node = el("div", { className: "copy" }, el("label", { htmlFor: id }, label),
    el("span", {}, field, el("button", { type: "button", className: "secondary", "aria-label": t(`share.copy${what}`), onclick: async () => tell((await copy(field.value)) ? t(`share.copied${what}`) : t("share.blocked")) }, t("copy"))))
  return { node, field }
}
function choice(kind: "eye" | "pencil", title: string, ...kids: (Node | string)[]) {
  return el("section", { className: `choice ${kind}` }, el("h3", {}, icon(kind), title), ...kids)
}
const address = (way: "m" | "v", link: string) => `${location.origin}/${way}/${link}`

function frame(...kids: (Node | string)[]) {
  const said = el("p", { role: "status", className: "said" })
  const dialog = el("dialog", { closedby: "any", className: "share", "aria-labelledby": "share-title" }, el("h2", { id: "share-title" }, t("share.title")), ...kids,
    el("form", { method: "dialog" }, el("button", { className: "primary" }, t("done")), said))
  let quiet = 0
  const tell = (text: string) => { said.textContent = ""; clearTimeout(quiet); quiet = window.setTimeout(() => (said.textContent = text), 50) }
  dialog.addEventListener("close", () => (said.textContent = ""))
  return { dialog, tell }
}

/** Whoever may only look can pass on only that. */
export function shareView(link: string) {
  let tell = (_: string) => {}
  const f = frame(choice("eye", t("share.looks"), el("p", {}, t("share.lookWhy")), row("share-view", t("share.view"), address("v", link), "View", (text) => tell(text)).node))
  tell = f.tell
  return f.dialog
}

export function shareDialog(id: string, live: Live, life: LifeBar) {
  let tell = (_: string) => {}
  const say = (text: string) => tell(text)
  const link = address("m", id), command = `claude mcp add --transport http gridlings ${location.origin}/mcp`

  // ---- replacing a link, for the owner ----
  const replaceView = el("button", { type: "button", className: "quiet", onclick: async () => {
    if (!live.online) return say(t("share.offline"))
    if (!(await confirm(t("share.replaceViewAsk"), t("share.replaceView"), el("p", {}, t("share.replaceViewWhy")), el("p", {}, t("share.replaceViewStays"))))) return
    try { await ask("POST", `/api/minis/${id}/links`, { replace: "view" }); say(t("share.replacedView")) } catch (e) { say(wordsOf(e)) }
  } }, t("share.replaceView"))
  const replaceEdit = el("button", { type: "button", className: "quiet", onclick: async () => {
    if (!live.online) return say(t("share.offline"))
    if (!(await confirm(t("share.replaceEditAsk"), t("share.replaceEdit"), el("p", {}, t("share.replaceEditWhy")), el("p", {}, t("share.replaceEditStays"))))) return
    if (!live.online) return say(t("share.offline"))
    if (!live.settled) return say(t("share.unsent"))
    live.moving = true
    try {
      const { edit } = await ask<{ edit: string }>("POST", `/api/minis/${id}/links`, { replace: "edit" })
      recent.drop(id)
      note.leave(t("share.replacedEdit"))
      location.replace(`/m/${edit}`)
    } catch (e) { live.notMoved(); say(wordsOf(e)) }
  } }, t("share.replaceEdit"))

  const view = row("share-view", t("share.view"), "", "View", say), noView = el("p", {}, t("share.noView"))
  const drawText = el("p", {}, t("share.drawWhy"))
  const keepText = el("p", {}), keepButton = el("button", { type: "button", className: "secondary", onclick: () => { dialog.close(); life.keep() } }, t("bar.keep"))
  const keep = el("div", { className: "ends" }, keepText, keepButton)
  const browser = el("p", { className: "webmcp" })
  const agents = el("div", {},
    el("h3", {}, t("share.agent")),
    row("mcp", t("share.connect"), command, "Command", say).node,
    row("ask", t("share.ask"), t("share.askText", { link }), "Ask", say).node,
    browser)
  const f = frame(
    choice("eye", t("share.looks"), el("p", {}, t("share.lookWhy")), view.node, noView, replaceView),
    choice("pencil", t("share.draws"), drawText, row("share", t("share.edit"), link, "Edit", say).node, replaceEdit),
    keep,
    agents)
  const { dialog } = f
  tell = f.tell

  const show = () => {
    const now = live.life, locked = now?.state === "locked"
    view.field.value = live.viewLink && address("v", live.viewLink)
    view.node.hidden = !live.viewLink
    noView.hidden = !!live.viewLink
    drawText.textContent = t(locked ? "share.drawLocked" : "share.drawWhy")
    agents.hidden = locked
    replaceView.hidden = replaceEdit.hidden = !life.mine
    keep.hidden = now?.state !== "anonymous" || !now.until
    keepButton.hidden = !life.mayKeep
    if (now?.state === "anonymous" && now.until)
      keepText.textContent = `${now.until > Date.now() ? t("share.ends", { when: when(now.until) }) : t("share.endsSoon")} ${t(life.mayKeep ? "share.keepIt" : "share.starter")}`
  }
  live.on("life", show)
  live.on("links", show)
  life.onChange = show
  show()
  return {
    dialog, open() { show(); dialog.showModal() },
    agent(n: number) {
      browser.textContent = n ? t("share.webmcp", { n }) : t("share.noWebmcp")
      browser.classList.toggle("on", n > 0)
    },
  }
}
