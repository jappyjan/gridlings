// Earlier versions of the drawing: look at one, which nobody else notices, or go back to it.
import type { Doc } from "../shared/doc.ts"
import { VERSIONS_AT_ONCE, type Version } from "../shared/protocol.ts"
import { el, picture } from "./dom.ts"
import type { Live } from "./live.ts"
import { confirm, since } from "./site.ts"

export function versionsDialog(live: Live, toast: (t: string) => void) {
  const status = el("p", { role: "status" }), list = el("ul", { className: "shots" })
  const frame = el("div", { className: "frame" }), title = el("h3", { "aria-live": "polite" })
  const restore = el("button", { type: "button", className: "primary", onclick: async () => {
    const v = chosen
    if (!v) return
    if (!live.online) return offline()
    if (!(await confirm("Restore this version?", "Restore this version", el("p", {}, `The drawing goes back to how it was ${since(v.at)}, for everyone.`), el("p", {}, "The present drawing is kept as an earlier version, and you can undo this under “Changes”.")))) return
    dialog.close()
    if (!live.online) return toast("You are offline. Restore it once you are reconnected.")
    restoring = { at: v.at, after: live.entries.at(-1)?.id ?? 0 }
    live.restore(v.id)
  } }, "Restore this version")
  const large = el("section", { className: "chosen", hidden: true, "aria-label": "The chosen version" }, frame, title, restore)
  const dialog = el("dialog", { closedby: "any", className: "versions", "aria-labelledby": "versions-title" },
    el("h2", { id: "versions-title", tabIndex: -1, autofocus: true }, "Earlier versions"),
    el("p", {}, "Saved automatically while people draw, at most every 15 minutes. The older they are, the fewer stay. Only you see what you select here."),
    status, el("div", { className: "both" }, list, large),
    el("form", { method: "dialog" }, el("button", { className: "secondary" }, "Close")))

  let chosen: Version | null = null
  /** Asked for by this page, without an answer so far */
  let restoring: { at: number; after: number } | null = null
  live.on("entries", () => {
    const last = live.entries.at(-1)
    if (!restoring || last?.restored !== restoring.at || last.id <= restoring.after || last.by.id !== live.you.id) return
    restoring = null
    toast("Restored. You can undo it under “Changes”.")
  })
  live.on("refused", () => (restoring = null))
  const docs = new Map<number, Doc | null>(), tiles = new Map<number, HTMLButtonElement>()
  // Pictures are asked for when they come into sight, some at a time.
  let wanted: number[] = [], asking = 0
  /** Asked for, without an answer so far */
  const awaited = new Set<number>()
  const askSoon = () => { asking ||= window.setTimeout(() => { asking = 0; while (wanted.length && live.online) live.askVersion(wanted.splice(0, VERSIONS_AT_ONCE)) }, 50) }
  const need = (id: number) => {
    if (docs.has(id) || awaited.has(id)) return
    awaited.add(id)
    wanted.push(id)
    askSoon()
  }
  const sight = new IntersectionObserver((all) => { for (const e of all) if (e.isIntersecting) need(Number((e.target as HTMLElement).dataset.id)) }, { root: list, rootMargin: "200px" })

  const drawn = (doc: Doc) => /[^.]/.test(doc.cells)
  const draw = (id: number) => {
    const doc = docs.get(id), tile = tiles.get(id)
    if (doc === undefined) return
    tile?.querySelector(".small")!.replaceChildren(!doc ? "Damaged" : drawn(doc) ? picture(doc) : "Empty")
    if (chosen?.id !== id) return
    frame.replaceChildren(!doc ? "This version is damaged." : drawn(doc) ? picture(doc) : "Nothing was drawn yet.")
    restore.disabled = !doc
  }
  const choose = (v: Version) => {
    chosen = v
    for (const [id, b] of tiles) b.ariaPressed = String(id === v.id)
    title.textContent = nameOf(v)
    frame.replaceChildren(live.online ? "" : "You are offline.")
    restore.disabled = true
    restore.hidden = live.life?.state === "locked"
    large.hidden = false
    need(v.id)
    draw(v.id)
    large.scrollIntoView({ block: "nearest" })
  }
  const nameOf = (v: Version) => { const t = since(v.at).replace(/^on /, ""); return `${t[0]!.toUpperCase()}${t.slice(1)}${v.before ? ", before a restore" : ""}` }

  live.on("versions", (all) => {
    status.textContent = all.length ? "" : live.life?.state === "locked" ? "There are no earlier versions." : "There are no earlier versions yet. The first one is kept as soon as somebody changes the drawing."
    sight.disconnect()
    tiles.clear()
    list.replaceChildren(...all.map((v) => {
      const b = el("button", { type: "button", "aria-pressed": "false", onclick: () => choose(v) }, el("span", { className: "small" }), nameOf(v))
      b.dataset.id = String(v.id)
      tiles.set(v.id, b)
      sight.observe(b)
      return el("li", {}, b)
    }))
    for (const v of all) draw(v.id)
  })
  live.on("version", ({ id, doc }) => { awaited.delete(id); docs.set(id, doc ?? null); draw(id) })
  // What was asked for while the connection dropped is never answered, so it is asked for again.
  let cut = false
  const load = () => { status.textContent = "Loading…"; live.askVersions() }
  const offline = () => { cut = true; status.textContent = `You are offline. ${!tiles.size ? "The versions appear" : [...tiles.keys()].every((id) => docs.has(id)) ? "You can restore a version" : "Missing pictures appear"} once you are reconnected.` }
  live.on("status", () => {
    if (!dialog.open || live.online !== cut) return
    if (!live.online) return offline()
    cut = false
    if (!tiles.size) return load()
    status.textContent = ""
    wanted = [...awaited]
    askSoon()
  })
  return {
    dialog,
    open() {
      chosen = null
      large.hidden = true
      list.replaceChildren()
      tiles.clear()
      docs.clear()
      awaited.clear()
      wanted = []
      cut = false
      if (live.online) load()
      else offline()
      dialog.showModal()
    },
  }
}
