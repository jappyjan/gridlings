import { zipSync } from "fflate"
import { EMPTY, swatchOf, type Doc } from "../shared/doc.ts"
import { toPicture } from "../shared/picture.ts"
import type { Kept, Site } from "../shared/protocol.ts"
import { el, me } from "./dom.ts"
import { ask, cameBack, confirm, download, ENDING, onDate, ownWords, page, plainName, Refused, saveAsFile, sayNow, signInButton, site } from "./site.ts"

/** The drawing from the front, one screen pixel each; the page enlarges it. */
function picture(d: Doc): HTMLCanvasElement {
  const c = el("canvas", { width: d.w, height: d.h, "aria-hidden": "true" }), g = c.getContext("2d")
  for (let i = 0; g && i < d.cells.length; i++) {
    if (d.cells[i] === EMPTY) continue
    g.fillStyle = swatchOf(d, d.cells[i]!)?.hex ?? "#888"
    g.fillRect(i % d.w, (i / d.w) | 0, 1, 1)
  }
  return c
}
/** Every mini as a file, in one ZIP. Returns how many could not be put in. */
export function saveAll(minis: Kept[]): number {
  const files: Record<string, Uint8Array> = {}
  let missing = 0
  for (const { doc } of minis) try {
    const made = toPicture(doc!) // throws if anything is wrong with it, which must not cost the others
    let name = plainName(doc!), n = 1
    while (name + ENDING in files) name = `${plainName(doc!)}-${++n}`
    files[name + ENDING] = made
  } catch { missing++ }
  if (missing < minis.length) download(zipSync(files) as Uint8Array<ArrayBuffer>, "gridlings.zip", "application/zip")
  return missing
}
export const loadGallery = () => ask<{ minis: Kept[] }>("GET", "/api/gallery").then((r) => r.minis)
export const DOWN = "Accounts are temporarily unavailable, so your gallery and your account cannot be shown. None of your minis is lost, and nothing is removed meanwhile. Try again in a few minutes."

/** What to show instead if nobody is signed in or nobody can tell. Null if everything is fine. */
export function notIn(s: Site | null, back: string, what: string): Node[] | null {
  const again = el("button", { type: "button", className: "primary", onclick: () => location.reload() }, "Try again")
  if (!s) return [el("p", { role: "alert" }, "The server could not be reached. Check your connection."), again]
  if (s.accounts === "off") return [el("p", {}, "This site has no accounts. Save your minis as files to keep them.")]
  if (s.accounts === "down") return [el("p", { role: "alert" }, DOWN), again]
  if (!s.account) return [el("p", {}, what), signInButton(back)]
  return null
}

export async function openGallery(app: HTMLElement) {
  const title = "Your gallery", told = cameBack()
  const status = el("p", { role: "status", className: "status" })
  page(app, title, el("p", {}, "Loading your minis…"))
  const s = await site(), instead = notIn(s, "/gallery", "Sign in to see the minis you keep. Only you can see your gallery.")
  sayNow(status, told)
  if (instead) return page(app, title, status, ...instead)
  let minis: Kept[]
  try { minis = await loadGallery() } catch (e) {
    return page(app, title, el("p", { role: "alert" }, (e as Error).message), el("button", { type: "button", className: "primary", onclick: () => location.reload() }, "Try again"))
  }

  const { terms } = s!, unlimited = s!.account!.unlimited
  const list = el("ul", { className: "kept" }), count = el("p", {}), empty = el("div", { className: "empty" },
    el("p", {}, "There is nothing here yet. Start a mini while you are signed in, or press “Keep this mini” in one you started before."),
    el("a", { className: "primary", href: "/" }, "Start a mini"))
  const all = el("button", { type: "button", className: "secondary", onclick: async () => {
    let missing: number
    // Somebody may have drawn since this page was opened.
    try {
      missing = saveAll(await loadGallery().catch((e) => { if (e instanceof Refused && e.status === 401) throw e; return minis }))
    } catch (e) { return fail(e) }
    status.textContent = missing ? `${missing} of your minis could not be put into the ZIP file, because the drawing is missing or damaged.` : "The ZIP file with all your minis was downloaded."
  } }, "Save all as ZIP")
  const locked = el("p", { className: "urgent" }, "Some of your minis are read-only because their free period has ended. Save them as files before they are deleted.")
  const show = () => {
    count.textContent = unlimited ? `${minis.length} ${minis.length === 1 ? "mini" : "minis"}.` : `${minis.length} of ${terms.minis} minis.`
    empty.hidden = minis.length > 0
    all.hidden = !minis.length
    locked.hidden = !minis.some((m) => m.life?.state === "locked")
  }
  const fail = (e: unknown) => {
    status.textContent = (e as Error).message
    if (e instanceof Refused && e.status === 401) status.append(" ", signInButton("/gallery"))
    status.scrollIntoView({ block: "nearest" })
  }

  const tile = (m: Kept) => {
    const name = () => m.doc?.name ?? "A mini without a drawing", locked = m.life?.state === "locked", words = ownWords(m.life, terms.lockedDays)
    const field = el("input", { type: "text", value: name(), maxLength: 60, readOnly: locked || !m.doc, "aria-label": "Name", onchange: async () => {
      const before = m.doc!.name
      try {
        m.doc!.name = (await ask<{ name: string }>("PATCH", `/api/gallery/${m.id}`, { name: field.value, by: { id: me.id, name: me.name } })).name
        status.textContent = `Renamed to ${m.doc!.name}.`
      } catch (e) { m.doc!.name = before; fail(e) }
      field.value = name()
      label()
    }, onkeydown: (e: KeyboardEvent) => { if (e.key === "Enter" && !e.isComposing) field.blur() } })
    const open = el("a", { className: "secondary", href: `/m/${m.id}` }, "Open")
    const save = el("button", { type: "button", className: "quiet", onclick: async () => {
      const now = await loadGallery().catch(() => minis)
      try { saveAsFile(now.find((x) => x.id === m.id)?.doc ?? m.doc!) } catch (e) { fail(e) }
    } }, "Save as file")
    const remove = el("button", { type: "button", className: "quiet", onclick: async () => {
      if (!(await confirm(m.doc ? `Delete ${name()}?` : "Delete this mini?", "Delete", el("p", {}, m.doc ? "It is deleted for everyone who has its link, and cannot be brought back. Save it as a file first if you may want it again." : "Its drawing is missing or damaged. A backup may still have it: ask the owner of this site before you delete it. It cannot be brought back afterwards.")))) return
      try { await ask("DELETE", `/api/gallery/${m.id}`) } catch (e) { return fail(e) }
      minis = minis.filter((x) => x !== m)
      const next = (li.nextElementSibling ?? li.previousElementSibling)?.querySelector("input")
      li.remove()
      show()
      status.textContent = `${name()} was deleted.`
      ;(next ?? empty.querySelector("a")!).focus()
    } }, "Delete")
    const label = () => { open.ariaLabel = `Open ${name()}`; save.ariaLabel = `Save ${name()} as a file`; remove.ariaLabel = `Delete ${name()}` }
    label()
    const li = el("li", {},
      m.doc ? el("a", { className: "frame", href: `/m/${m.id}`, tabIndex: -1, "aria-hidden": "true" }, picture(m.doc)) : el("p", { className: "frame" }, "The drawing is missing or damaged. A backup may still have it: ask the owner of this site."),
      field, el("p", {}, `Changed ${onDate(m.changed)}.`), words.text && el("p", { className: words.urgent ? "urgent" : "" }, words.text),
      el("div", { className: "actions" }, m.doc && open, m.doc && save, remove))
    return li
  }
  list.append(...minis.map(tile))
  show()
  page(app, title, el("div", { className: "tools-row" }, count, all, el("a", { href: "/account" }, "Your account")), status,
    locked, empty, list)
}
