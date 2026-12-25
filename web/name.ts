// The name others see. Everybody who comes through a link is asked for it once; whoever started the mini never is.
import { AUTHOR, chosenName, looksLike } from "../shared/names.ts"
import { el, me } from "./dom.ts"
import type { Live } from "./live.ts"
import { cameBack, page, signInLink, site, takeSecret } from "./site.ts"

/** `optional`: the author may do without one. */
function nameForm(yes: string, done: () => void, optional = () => false, ...more: Node[]) {
  const field = el("input", { id: "my-name", type: "text", maxLength: 24, value: me.name, autocomplete: "nickname", autofocus: true, "aria-describedby": "name-wrong", placeholder: optional() ? AUTHOR : "", oninput: () => { wrong.textContent = ""; field.ariaInvalid = null } })
  const wrong = el("p", { id: "name-wrong", className: "wrong", role: "alert" })
  return el("form", { className: "naming-form", noValidate: true, onsubmit: (e: Event) => {
    e.preventDefault()
    const name = chosenName(field.value)
    if (!name && !(optional() && !field.value.trim())) {
      wrong.textContent = looksLike(field.value) ? "This name cannot be used. Choose another one." : "Enter a name first."
      field.ariaInvalid = "true"
      return field.focus()
    }
    me.rename(name)
    done()
  } }, el("label", { htmlFor: "my-name" }, "Your name"), field, wrong, el("div", { className: "answers" }, el("button", { className: "primary" }, yes), ...more))
}

/** The dialog that is open. There is only one at a time, so nothing in it is there twice. */
let asking: HTMLDialogElement | null = null

const why = (looks: boolean) => looks
  ? "The person who made this mini can see who is looking at it. Everybody else sees only how many are looking."
  : "Everybody who can draw here sees your name next to what you draw, also later in the list of changes."
const FREE = "Any name will do, nobody checks it. This browser remembers it for the next mini."

/** Before anything of the mini is there. Settles once there is a name. */
export function askName(app: HTMLElement, id: string, looks: boolean): Promise<void> {
  return new Promise((settle) => {
    const done = () => { removeEventListener("hashchange", kept); forget(); settle() }
    // The keep link of an agent, opened in this tab: the server may know the author by it.
    const kept = () => { takeSecret(id); done() }
    if (!looks) addEventListener("hashchange", kept)
    const forget = me.onRenamed((name) => { if (name) { me.name = name; done() } })
    // If it went well, what comes after needs to know, too.
    const how = new URLSearchParams(location.search).get("signin"), told = how && how !== "ok" ? cameBack() : ""
    const own = el("p", { hidden: true }, "Is this your own mini? ", el("a", { href: signInLink(location.pathname) }, "Sign in with GitHub"), " instead.")
    page(app, "What is your name?", el("section", { className: "panel" }, told ? el("p", { role: "status" }, el("strong", {}, told)) : "", el("p", {}, "Somebody shared a mini with you. ", why(looks)), el("p", {}, FREE), nameForm(looks ? "Look at the mini" : "Open the mini", done)), own)
    app.querySelector<HTMLInputElement>("#my-name")!.focus()
    // Signing in leads back to the edit link only.
    if (!looks) void site().then((s) => {
      own.hidden = s?.accounts !== "on" || (!!s.account && how !== "ok")
      if (s?.account && how === "ok") own.textContent = "You are signed in, but this mini is not in your gallery."
    })
  })
}

/** While the mini is open. `must`: the server no longer lets this page in without a name. */
export function nameDialog(live: Live, must = false): Promise<void> {
  return new Promise((done) => {
    if (must) asking?.close()
    const cancel = el("button", { type: "button", className: "secondary", onclick: () => dialog.close() }, "Cancel")
    let named = false
    const form = nameForm(must ? "Go on" : "Save name", () => { named = true; dialog.close() }, () => !must && live.isAuthor, ...(must ? [] : [cancel]))
    const dialog = el("dialog", { "aria-labelledby": "name-title", oncancel: (e: Event) => { if (must) e.preventDefault() } },
      el("h2", { id: "name-title" }, must ? "What is your name?" : "Change your name"), el("p", {}, must || !live.isAuthor ? why(live.looks) : `${live.looks ? "Only you see who is looking at your mini." : "Everybody who can draw here sees it."} Without a name you are shown as “${AUTHOR}”.`), form)
    asking = dialog
    // Entered in another tab
    const forget = must ? me.onRenamed((name) => { if (name) { me.name = name; named = true; dialog.close() } }) : () => {}
    dialog.addEventListener("close", () => {
      if (must && !named) return dialog.showModal() // some browsers close it at the second Esc all the same
      forget()
      if (asking === dialog) asking = null
      dialog.remove()
      if (named && !must) live.rename()
      done()
    })
    document.body.append(dialog)
    dialog.showModal()
  })
}

/** Says who one is here, and changes it. */
export function nameLine(live: Live) {
  const change = el("button", { type: "button", className: "quiet", onclick: async () => {
    // The dialog closes the list this button is in. Then the focus goes back to what opens the list.
    const list = change.closest("[popover]")
    await nameDialog(live)
    show()
    if (list) document.querySelector<HTMLElement>(`[popovertarget="${list.id}"]`)?.focus()
  } }, "Change name")
  const name = el("strong", {}), line = el("p", { className: "my-name" }, el("span", {}, "You are here as ", name), change)
  // The server may have added a number, because somebody else has the same name.
  const show = () => { name.textContent = live.looks ? me.name || (live.isAuthor ? AUTHOR : "") : live.you.name }
  live.on("people", show)
  live.on("status", show)
  show()
  return line
}
