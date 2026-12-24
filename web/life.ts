// The line under the header of a drawing: how long the mini stays, and how to keep it.
import { lockedText, type Site } from "../shared/protocol.ts"
import { el } from "./dom.ts"
import type { Live } from "./live.ts"
import { ask, cameBack, intent, note, ownWords, Refused, secrets, signInLink, site, when } from "./site.ts"

const URGENT_MS = 3 * 3_600_000

export function lifeBar(id: string, live: Live, save: () => void, toast: (text: string) => void): HTMLElement {
  const words = el("p", {}), said = el("p", { role: "status", className: "said" })
  const keepButton = el("button", { type: "button", className: "primary", onclick: () => void keep() }, "Keep this mini")
  const saveButton = el("button", { type: "button", className: "secondary", onclick: save }, "Save as file")
  const gallery = el("a", { href: "/gallery" }, "Your gallery")
  const bar = el("section", { className: "life", "aria-label": "How long this mini stays", hidden: true }, words, said, gallery, keepButton, saveButton)
  let here: Site | null = null
  /** What the server says to the signed-in person alone */
  let own: { life: Live["life"]; mine: boolean } = { life: null, mine: false }
  /** Until then nobody knows whether it is one's own. */
  let loaded = false, asked = false

  const dialog = el("dialog", { closedby: "any", "aria-labelledby": "keep-title" },
    el("h1", { id: "keep-title" }, "Keep this mini"),
    el("p", {}, "Sign in with your GitHub account, and this mini goes into your private gallery. We store only the number of your GitHub account, not your name or email address."),
    el("p", { className: "terms" }),
    el("div", { className: "answers" },
      el("button", { type: "button", className: "primary", autofocus: true, onclick: () => void leave() }, "Sign in with GitHub"),
      el("button", { type: "button", className: "secondary", onclick: () => { dialog.close(); save() } }, "Save as file instead"),
      el("form", { method: "dialog" }, el("button", { className: "quiet" }, "Not now"))),
    el("p", {}, el("a", { href: "/privacy", target: "_blank" }, "What we store about you")))
  bar.append(dialog)

  const say = (text: string) => { said.textContent = text; bar.hidden = !text && !live.life }

  /** Everything drawn so far has to be on the server before this page may go away. */
  async function sent(): Promise<boolean> {
    if (!(live.online && live.settled)) say("Sending your latest changes…")
    for (let i = 0; i < 100; i++) {
      if (live.online && live.settled) { say(""); return true }
      await new Promise((r) => setTimeout(r, 100))
    }
    return false
  }
  const UNSENT = "Your latest changes are not on the server yet, so this mini cannot be kept right now. Try again once you are connected."
  async function leave() {
    dialog.close()
    say("")
    if (!(await sent())) return say(UNSENT)
    intent.leave(id)
    location.href = signInLink(`/m/${id}`)
  }
  async function keep() {
    if (keepButton.ariaDisabled) return
    say("")
    if (!here?.account) {
      const t = here?.terms
      dialog.querySelector(".terms")!.textContent = t ? `It is free for ${t.freeDays} days, then read-only for ${t.lockedDays} days, and is then deleted. You can keep ${t.minis} minis and save any of them as a file.` : ""
      return dialog.showModal()
    }
    keepButton.ariaDisabled = "true"
    try {
      if (!(await sent())) return say(UNSENT)
      await ask("POST", `/api/minis/${id}/claim`, { secret: secrets.of(id) })
      secrets.drop(id)
      toast("This mini is now in your gallery.")
      const focused = document.activeElement === keepButton
      await refresh()
      if (focused && !gallery.hidden) gallery.focus() // the button is gone
    } catch (e) {
      if (e instanceof Refused && e.status === 401) { here = await site(); return void again() }
      say((e as Error).message)
    } finally { keepButton.ariaDisabled = null }
  }
  /** The session ended meanwhile: once more from the start. */
  const again = () => { keepButton.ariaDisabled = null; void keep() }

  async function refresh() {
    const last = loaded
    if (here?.account) own = await ask("GET", `/api/minis/${id}`).catch(() => own)
    asked ||= last
    show()
  }

  let before = live.life?.state
  function show() {
    const life = live.life, mine = own.mine && life?.state !== "anonymous"
    if (before === "anonymous" && life?.state === "kept" && !keepButton.ariaDisabled) toast("Somebody keeps this mini now, so it stays for longer.")
    before = life?.state
    let text = "", urgent = false, mayKeep = false
    if (life?.state === "anonymous") {
      mayKeep = !!life.open || !!secrets.of(id)
      const left = (life.until ?? Infinity) - Date.now()
      urgent = left < URGENT_MS
      text = !life.until ? "" : left > 0 ? `Nobody keeps this mini yet. It will be removed ${when(life.until)} unless somebody changes it. ` : "The time of this mini is over. It will be removed as soon as nobody has it open. Any change keeps it for longer. "
      if (life.open && !secrets.of(id)) text += "Whoever has the link can keep it: the first one gets it."
      if (!mayKeep) text += "Only the person who started it can keep it. You can save it as a file."
    } else if (mine) {
      const o = ownWords(life?.state === "locked" ? life : own.life, here!.terms.lockedDays)
      text = `This mini is in your gallery. ${o.text}`
      urgent = o.urgent
    } else if (life?.state === "locked") { text = lockedText(life); urgent = true }
    else if (life?.state === "kept") text = asked ? "Somebody keeps this mini in their gallery." : "This mini is in a gallery."
    if (words.textContent !== text) words.textContent = text
    bar.classList.toggle("urgent", urgent)
    keepButton.hidden = !mayKeep
    saveButton.hidden = !(life?.state === "anonymous" || life?.state === "locked" || urgent)
    gallery.hidden = !mine
    bar.hidden = !life && !said.textContent
  }

  live.on("life", () => { if (live.life?.state === "kept" || live.life?.state === "locked") void refresh(); else show() })
  setInterval(show, 30_000)
  // What was not sent yet has arrived meanwhile.
  for (const e of ["status", "entries"] as const) live.on(e, () => { if (said.textContent === UNSENT && live.online && live.settled) say("") })
  const told = cameBack(), wanted = intent.take() === id, left = note.take()
  show()
  void (async () => {
    here = await site()
    loaded = true
    await refresh()
    if (left) say(left)
    if (told) say(told)
    if (told === "" && wanted && here?.account && live.life?.state === "anonymous") await keep()
  })()
  return bar
}
