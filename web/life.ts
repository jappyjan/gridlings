// The line under the header of a drawing: how long the mini stays, and how to keep it.
import { lockedText, type Site } from "../shared/protocol.ts"
import { el } from "./dom.ts"
import type { Live } from "./live.ts"
import { ask, cameBack, intent, note, ownWords, plansHint, Refused, secrets, sells, signInLink, site, takeSecret, when } from "./site.ts"

const URGENT_MS = 3 * 3_600_000

export type LifeBar = {
  bar: HTMLElement
  /** The same as pressing the button in the line */
  keep(): void
  readonly mayKeep: boolean
  /** It is in the gallery of whoever is signed in here. */
  readonly mine: boolean
  /** Called whenever one of these may have changed */
  onChange(): void
}

export function lifeBar(id: string, live: Live, save: () => void, toast: (text: string) => void): LifeBar {
  const words = el("p", {}), said = el("p", { role: "status", className: "said" })
  const keepButton = el("button", { type: "button", className: "primary", onclick: () => void keep() }, "Keep this mini")
  const saveButton = el("button", { type: "button", className: "secondary", onclick: save }, "Save as file")
  const gallery = el("a", { href: "/gallery" }, "Your gallery")
  const plans = el("p", { hidden: true }, ...plansHint())
  const bar = el("section", { className: "life", "aria-label": "How long this mini stays", hidden: true }, words, said, plans, gallery, keepButton, saveButton)
  let here: Site | null = null
  /** What the server says to the signed-in person alone */
  let own: { life: Live["life"]; mine: boolean } = { life: null, mine: false }
  const self: LifeBar = {
    bar, keep: () => void keep(), onChange() {},
    get mayKeep() { return !keepButton.hidden },
    get mine() { return own.mine && live.life?.state !== "anonymous" },
  }
  /** Until then nobody knows whether it is one's own. */
  let loaded = false, asked = false

  const dialog = el("dialog", { closedby: "any", "aria-labelledby": "keep-title" },
    el("h1", { id: "keep-title" }, "Keep this mini"),
    el("p", {}, "Sign in with your GitHub account, and this mini goes into your private gallery. We store only the number of your GitHub account, not your name or email address", el("span", { className: "unless" }), "."),
    el("p", { className: "terms" }),
    el("div", { className: "answers" },
      el("button", { type: "button", className: "primary", autofocus: true, onclick: () => void leave() }, "Sign in with GitHub"),
      el("button", { type: "button", className: "secondary", onclick: () => { dialog.close(); save() } }, "Save as file instead"),
      el("form", { method: "dialog" }, el("button", { className: "quiet" }, "Not now"))),
    el("p", {}, el("a", { href: "/privacy", target: "_blank" }, "What we store about you")))
  bar.append(dialog)

  const say = (text: string) => { said.textContent = text; bar.hidden = !text && !live.life && !words.textContent }

  /** Everything drawn so far has to be on the server before this page may go away. */
  async function sent(): Promise<boolean> {
    if (live.settled && !live.online) { say(OFFLINE); return false }
    if (!live.settled) say("Sending your latest changes…")
    for (let i = 0; i < 100; i++) {
      if (live.online && live.settled) { say(""); return true }
      await new Promise((r) => setTimeout(r, 100))
    }
    say(UNSENT)
    return false
  }
  const OFFLINE = "You are offline, so this mini cannot be kept right now. Try again once you are connected."
  const UNSENT = "Your latest changes are not on the server yet, so this mini cannot be kept right now. Try again once you are connected."
  async function leave() {
    dialog.close()
    say("")
    if (!(await sent())) return
    intent.leave(id)
    location.href = signInLink(`/m/${id}`)
  }
  async function claim() {
    const all = secrets.of(id)
    for (let i = 0; ; i++) try { return void (await ask("POST", `/api/minis/${id}/claim`, { secret: all[i] })) } catch (e) {
      if (!(e instanceof Refused && e.status === 403 && i + 1 < all.length)) throw e
    }
  }
  async function keep() {
    if (keepButton.ariaDisabled) return
    say("")
    if (!here?.account) {
      const t = here?.terms
      dialog.querySelector(".terms")!.textContent = t ? `It is free for ${t.freeDays} days, then read-only for ${t.lockedDays} days, and is then deleted. You can keep ${t.minis} minis and save any of them as a file.` : ""
      if (sells(here)) dialog.querySelector(".terms")!.append(" ", ...plansHint())
      dialog.querySelector(".unless")!.textContent = here?.shop ? ", unless you buy a plan" : ""
      return dialog.showModal()
    }
    keepButton.ariaDisabled = "true"
    try {
      if (!(await sent())) return
      await claim()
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
      mayKeep = !!life.open || !!secrets.of(id).length
      const left = (life.until ?? Infinity) - Date.now()
      urgent = left < URGENT_MS
      text = !life.until ? "" : left > 0 ? `Nobody keeps this mini yet. It will be removed ${when(life.until)} unless somebody changes it. ` : "The time of this mini is over. It will be removed as soon as nobody has it open. Any change keeps it for longer. "
      if (life.open && !secrets.of(id).length) text += "Whoever has the edit link can keep it: the first one gets it."
      if (!mayKeep) text += "Only the person who started it can keep it. You can save it as a file."
    } else if (mine) {
      const o = ownWords(life?.state === "locked" ? life : own.life, here!.terms.lockedDays)
      text = `This mini is in your gallery. ${o.text}`
      urgent = o.urgent
    } else if (life?.state === "locked") { text = lockedText(life); urgent = true }
    else if (life?.state === "kept") text = asked ? "Somebody keeps this mini in their gallery." : "This mini is in a gallery."
    else if (here?.accounts === "down") text = "Accounts are temporarily unavailable. You can go on drawing, and no mini is removed meanwhile."
    if (words.textContent !== text) words.textContent = text
    bar.classList.toggle("urgent", urgent)
    keepButton.hidden = !mayKeep
    saveButton.hidden = !(life?.state === "anonymous" || life?.state === "locked" || urgent)
    // Also where a full gallery is in the way
    gallery.hidden = !mine && !(here?.account && life?.state === "anonymous")
    const me = here?.account
    // Only to the owner, once the limits are in the way
    plans.hidden = !sells(here) || !me || me.unlimited || !((mine && urgent) || (mayKeep && me.minis >= here!.terms.minis))
    bar.hidden = !life && !text && !said.textContent
    self.onChange()
  }

  live.on("life", async () => {
    // Nothing is said about it any more, or again: the accounts may be away, or back.
    if (loaded && (!live.life || here?.accounts === "down")) here = (await site()) ?? here
    if (live.life?.state === "kept" || live.life?.state === "locked") return void refresh()
    show()
  })
  // The keep link of an agent, opened in the tab that already shows the mini
  addEventListener("hashchange", () => { takeSecret(id); live.rename(); show() })
  setInterval(show, 30_000)
  // What was not sent yet has arrived meanwhile.
  for (const e of ["status", "entries"] as const) live.on(e, () => { if ((said.textContent === UNSENT || said.textContent === OFFLINE) && live.online && live.settled) say("") })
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
  return self
}
