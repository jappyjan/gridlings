// The dialog under "Share": one link for looking and one for drawing, and what sets them apart.
import { copy, el, icon, me, recent } from "./dom.ts"
import type { Live } from "./live.ts"
import type { LifeBar } from "./life.ts"
import { ask, confirm, note, when } from "./site.ts"

const BLOCKED = "Copying was blocked. Select the text and copy it."

/** A text to copy. `what` is named once it is copied. */
function row(id: string, label: string, value: string, what: string, tell: (t: string) => void) {
  const field = el("input", { id, type: "text", readOnly: true, value, onfocus: () => field.select() })
  const node = el("div", { className: "copy" }, el("label", { htmlFor: id }, label),
    el("span", {}, field, el("button", { type: "button", className: "secondary", "aria-label": `Copy ${what}`, onclick: async () => tell((await copy(field.value)) ? `Copied ${what}.` : BLOCKED) }, "Copy")))
  return { node, field }
}
function choice(kind: "eye" | "pencil", title: string, ...kids: (Node | string)[]) {
  return el("section", { className: `choice ${kind}` }, el("h3", {}, icon(kind), title), ...kids)
}
const LOOK = "For public posts. People see the drawing live and can download the file, but cannot change it."
const DRAW = "Only for people you trust. Anyone with this link can change everything."
const address = (way: "m" | "v", link: string) => `${location.origin}/${way}/${link}`

function frame(...kids: (Node | string)[]) {
  const said = el("p", { role: "status", className: "said" })
  const dialog = el("dialog", { closedby: "any", className: "share", "aria-labelledby": "share-title" }, el("h2", { id: "share-title" }, "Share this mini"), ...kids,
    el("form", { method: "dialog" }, el("button", { className: "primary" }, "Done"), said))
  let quiet = 0
  const tell = (text: string) => { said.textContent = ""; clearTimeout(quiet); quiet = window.setTimeout(() => (said.textContent = text), 50) }
  dialog.addEventListener("close", () => (said.textContent = ""))
  return { dialog, tell }
}

/** Whoever may only look can pass on only that. */
export function shareView(link: string) {
  let tell = (_: string) => {}
  const f = frame(choice("eye", "Can only look", el("p", {}, LOOK), row("share-view", "View-only link", address("v", link), "the view-only link", (t) => tell(t)).node))
  tell = f.tell
  return f.dialog
}

export function shareDialog(id: string, live: Live, life: LifeBar) {
  let tell = (_: string) => {}
  const say = (t: string) => tell(t)
  const link = address("m", id), command = `claude mcp add --transport http gridlings ${location.origin}/mcp`

  // ---- replacing a link, for the owner ----
  const replaceView = el("button", { type: "button", className: "quiet", onclick: async () => {
    if (!live.online) return say("You are offline. Replace the link once you are reconnected.")
    if (!(await confirm("Replace the view-only link?", "Replace view-only link", el("p", {}, "The present view-only link stops working at once, for everybody who has it. Where you posted it, you have to post the new one."), el("p", {}, "The edit link and the drawing stay as they are.")))) return
    try { await ask("POST", `/api/minis/${id}/links`, { replace: "view" }); say("The view-only link was replaced. The old one no longer works.") } catch (e) { say((e as Error).message) }
  } }, "Replace view-only link")
  const replaceEdit = el("button", { type: "button", className: "quiet", onclick: async () => {
    if (!live.online) return say("You are offline. Replace the link once you are reconnected.")
    if (!(await confirm("Replace the edit link?", "Replace edit link", el("p", {}, "The present edit link stops working at once. Everybody who is drawing with it now has to leave, and agents lose it, too. Send the new link to the people you trust."), el("p", {}, "The drawing, its history, its earlier versions and the view-only link stay as they are.")))) return
    if (!live.online) return say("You are offline. Replace the link once you are reconnected.")
    if (!live.settled) return say("Your latest changes are not on the server yet. Try again in a moment.")
    live.moving = true
    try {
      const { edit } = await ask<{ edit: string }>("POST", `/api/minis/${id}/links`, { replace: "edit" })
      recent.drop(id)
      note.leave("The edit link was replaced. The old one no longer works.")
      location.replace(`/m/${edit}`)
    } catch (e) { live.notMoved(); say((e as Error).message) }
  } }, "Replace edit link")

  const view = row("share-view", "View-only link", "", "the view-only link", say), noView = el("p", {}, "The view-only link is not available right now. Reload this page in a few minutes.")
  const drawText = el("p", {}, DRAW)
  const keepText = el("p", {}), keepButton = el("button", { type: "button", className: "secondary", onclick: () => { dialog.close(); life.keep() } }, "Keep this mini")
  const keep = el("div", { className: "ends" }, keepText, keepButton)
  const name = el("input", { id: "my-name", type: "text", maxLength: 24, value: me.name === "Guest" ? "" : me.name, placeholder: "Guest", autocomplete: "nickname", onchange: () => { me.rename(name.value); live.rename() } })
  const browser = el("p", { className: "webmcp" })
  const agents = el("div", {},
    el("h3", {}, "Bring an agent"),
    row("mcp", "Connect Claude Code once. Other MCP clients: use the address at the end.", command, "the command", say).node,
    row("ask", "Then ask it. This contains the edit link, so the agent can draw.", `Join my mini at ${link} with the Gridlings tools and draw with me.`, "the text for your agent, with the edit link", say).node,
    browser)
  const f = frame(
    choice("eye", "Can only look", el("p", {}, LOOK), view.node, noView, replaceView),
    choice("pencil", "Can draw", drawText, row("share", "Edit link", link, "the edit link", say).node, replaceEdit),
    keep,
    el("div", { className: "copy" }, el("label", { htmlFor: "my-name" }, "Your name, as others here see it"), el("span", {}, name)),
    agents)
  const { dialog } = f
  tell = f.tell

  const show = () => {
    const now = live.life, locked = now?.state === "locked"
    view.field.value = live.viewLink && address("v", live.viewLink)
    view.node.hidden = !live.viewLink
    noView.hidden = !!live.viewLink
    drawText.textContent = locked ? "Nobody can draw at the moment. It is read-only because its free period has ended. With this link people also see the history and the names in it." : DRAW
    agents.hidden = locked
    replaceView.hidden = replaceEdit.hidden = !life.mine
    keep.hidden = now?.state !== "anonymous" || !now.until
    keepButton.hidden = !life.mayKeep
    if (now?.state === "anonymous" && now.until)
      keepText.textContent = `Nobody keeps this mini yet. ${now.until > Date.now() ? `It will be removed ${when(now.until)} unless somebody changes it` : "It will be removed soon unless somebody changes it"}, and then both links stop working. ${life.mayKeep ? "Keep it, and they go on working." : "Only the person who started it can keep it."}`
  }
  live.on("life", show)
  live.on("links", show)
  life.onChange = show
  show()
  return {
    dialog, open() { show(); dialog.showModal() },
    agent(n: number) {
      browser.textContent = n
        ? `WebMCP is on: an agent in this browser can use ${n} drawing tools on this page.`
        : "WebMCP is not available in this browser. In Chrome, turn on chrome://flags/#enable-webmcp-testing and reload to let an agent in the browser draw here."
      browser.classList.toggle("on", n > 0)
    },
  }
}
