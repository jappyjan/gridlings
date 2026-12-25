import { zipSync } from "fflate"
import { toPicture } from "../shared/picture.ts"
import type { Kept, Site } from "../shared/protocol.ts"
import { t } from "../shared/say.ts"
import { checkRecent } from "./copies.ts"
import { el, me, picture } from "./dom.ts"
import { download, ENDING, plainName, saveAsFile } from "./file.ts"
import { ask, cameBack, confirm, onDate, ownWords, page, plansHint, Refused, sayNow, sells, signInButton, site, startPage, wordsOf } from "./site.ts"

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

/** What to show instead if nobody is signed in or nobody can tell. Null if everything is fine. */
export function notIn(s: Site | null, back: string, what: string): Node[] | null {
  const again = el("button", { type: "button", className: "primary", onclick: () => location.reload() }, t("again"))
  if (!s) return [el("p", { role: "alert" }, t("gallery.unreached")), again]
  if (s.accounts === "off") return [el("p", {}, t("gallery.noAccounts"))]
  if (s.accounts === "down") return [el("p", { role: "alert" }, t("gallery.down")), again]
  if (!s.account) return [el("p", {}, what), signInButton(back)]
  return null
}

export async function openGallery(app: HTMLElement) {
  const title = t("link.gallery"), told = cameBack()
  const status = el("p", { role: "status", className: "status" })
  page(app, title, el("p", {}, t("gallery.loading")))
  const s = await site(), instead = notIn(s, "/gallery", t("gallery.signIn"))
  sayNow(status, told)
  if (instead) return page(app, title, status, ...instead)
  let minis: Kept[]
  try { minis = await loadGallery() } catch (e) {
    return page(app, title, el("p", { role: "alert" }, wordsOf(e)), el("button", { type: "button", className: "primary", onclick: () => location.reload() }, t("again")))
  }

  const { terms } = s!, unlimited = s!.account!.unlimited
  const list = el("ul", { className: "kept" }), count = el("p", {}), empty = el("div", { className: "empty" },
    el("p", {}, t("gallery.empty")),
    el("a", { className: "primary", href: startPage() }, t("gallery.start")))
  const all = el("button", { type: "button", className: "secondary", onclick: async () => {
    let missing: number
    // Somebody may have drawn since this page was opened.
    try {
      missing = saveAll(await loadGallery().catch((e) => { if (e instanceof Refused && e.status === 401) throw e; return minis }))
    } catch (e) { return fail(e) }
    status.textContent = missing ? t("gallery.zipMissing", { n: missing }) : t("gallery.zipDone")
  } }, t("gallery.zip"))
  const locked = el("p", { className: "urgent" }, t("gallery.locked")), hint = el("p", {}, ...plansHint())
  const show = () => {
    hint.hidden = !sells(s) || unlimited || !(minis.length >= terms.minis || minis.some((m) => ownWords(m.life, terms.lockedDays).urgent))
    count.textContent = unlimited ? t("gallery.count", { n: minis.length }) : t("gallery.countOf", { n: minis.length, most: terms.minis })
    empty.hidden = minis.length > 0
    all.hidden = !minis.length
    locked.hidden = !minis.some((m) => m.life?.state === "locked")
  }
  const fail = (e: unknown) => {
    status.textContent = wordsOf(e)
    if (e instanceof Refused && e.status === 401) status.append(" ", signInButton("/gallery"))
    status.scrollIntoView({ block: "nearest" })
  }

  const tile = (m: Kept) => {
    const name = () => m.doc?.name ?? t("gallery.noDrawing"), locked = m.life?.state === "locked", words = ownWords(m.life, terms.lockedDays)
    const field = el("input", { type: "text", value: name(), maxLength: 60, readOnly: locked || !m.doc, "aria-label": t("gallery.name"), onchange: async () => {
      const before = m.doc!.name
      try {
        m.doc!.name = (await ask<{ name: string }>("PATCH", `/api/gallery/${m.id}`, { name: field.value.trim() || t("mini.untitled"), by: { name: me.name } })).name
        status.textContent = t("gallery.renamed", { name: m.doc!.name })
      } catch (e) { m.doc!.name = before; fail(e) }
      field.value = name()
      label()
    }, onkeydown: (e: KeyboardEvent) => { if (e.key === "Enter" && !e.isComposing) field.blur() } })
    const open = el("a", { className: "secondary", href: `/m/${m.id}` }, t("gallery.open"))
    const save = el("button", { type: "button", className: "quiet", onclick: async () => {
      const now = await loadGallery().catch(() => minis)
      try { saveAsFile(now.find((x) => x.id === m.id)?.doc ?? m.doc!) } catch (e) { fail(e) }
    } }, t("save.file"))
    const remove = el("button", { type: "button", className: "quiet", onclick: async () => {
      if (!(await confirm(m.doc ? t("gallery.deleteAsk", { name: name() }) : t("gallery.deleteAskThis"), t("delete"), el("p", {}, t(m.doc ? "gallery.deleteWhy" : "gallery.deleteDamaged"))))) return
      try { await ask("DELETE", `/api/gallery/${m.id}`) } catch (e) { return fail(e) }
      void checkRecent() // also the copy from its view-only link
      minis = minis.filter((x) => x !== m)
      const next = (li.nextElementSibling ?? li.previousElementSibling)?.querySelector("input")
      li.remove()
      show()
      status.textContent = t("gallery.deleted", { name: name() })
      ;(next ?? empty.querySelector("a")!).focus()
    } }, t("delete"))
    const label = () => { open.ariaLabel = t("gallery.openOne", { name: name() }); save.ariaLabel = t("gallery.saveOne", { name: name() }); remove.ariaLabel = t("gallery.deleteOne", { name: name() }) }
    label()
    const li = el("li", {},
      m.doc ? el("a", { className: "frame", href: `/m/${m.id}`, tabIndex: -1, "aria-hidden": "true" }, picture(m.doc)) : el("p", { className: "frame" }, t("gallery.damaged")),
      field, el("p", {}, t("gallery.changed", { date: onDate(m.changed) })), words.text && el("p", { className: words.urgent ? "urgent" : "" }, words.text),
      el("div", { className: "actions" }, m.doc && open, m.doc && save, remove))
    return li
  }
  list.append(...minis.map(tile))
  show()
  page(app, title, el("div", { className: "tools-row" }, count, all, el("a", { href: "/account" }, t("link.account"))), status,
    locked, hint, empty, list)
}
