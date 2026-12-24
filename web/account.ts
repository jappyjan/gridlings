import { el } from "./dom.ts"
import { loadGallery, notIn, saveAll } from "./gallery.ts"
import { ask, cameBack, confirm, page, Refused, sayNow, site } from "./site.ts"

export async function openAccount(app: HTMLElement) {
  const title = "Your account", told = cameBack(), status = el("p", { role: "status", className: "status" })
  page(app, title, el("p", {}, "Loading your account…"))
  const s = await site(), instead = notIn(s, "/account", "You are not signed in.")
  sayNow(status, told)
  if (instead) return page(app, title, status, ...instead)
  const { account, terms } = s!, { id, minis, unlimited } = account!

  const act = (f: () => Promise<void>) => async () => {
    try { await f() } catch (e) {
      if (e instanceof Refused && e.status === 401) return void location.reload()
      status.textContent = (e as Error).message
      status.scrollIntoView({ block: "nearest" })
    }
  }
  const used = el("dd", {}), showUsed = (n: number) => { used.textContent = unlimited ? `${n}, without a limit` : `${n} of ${terms.minis}` }
  showUsed(minis)
  const leave = (everywhere: boolean) => act(async () => { await ask("POST", "/api/sign-out", { everywhere }); location.href = "/" })
  const remove = act(async () => {
    // Counted again now: it may have changed in another tab.
    const now = (await site())?.account?.minis ?? minis, what = now === 1 ? "1 mini" : `${now} minis`
    const said = el("p", { role: "status" })
    const zip = el("button", { type: "button", className: "secondary", onclick: async () => {
      try { const missing = saveAll(await loadGallery()); said.textContent = missing ? `Saved, except for ${missing} whose drawing is missing or damaged.` : "Saved. Check that the ZIP file is there before you go on." } catch (e) { said.textContent = (e as Error).message }
    } }, "Save all as ZIP first")
    const sure = await confirm("Delete your account?", now ? `Delete my account and ${what}` : "Delete my account",
      el("p", {}, now ? `This deletes your account and the ${what} in your gallery, for everyone who has their links. It cannot be undone.` : "This deletes your account. You have no minis in your gallery. It cannot be undone."),
      el("p", {}, `Copies stay in backups for up to ${terms.backupDays} days.`), ...(now ? [zip, said] : []))
    if (!sure) return
    try { await ask("DELETE", "/api/account", { minis: now }) } catch (e) {
      if (e instanceof Refused && e.status === 409) showUsed((await site())?.account?.minis ?? now)
      throw e
    }
    page(app, "Your account was deleted", el("p", { role: "status" }, now ? `Your account and ${what} were deleted.` : "Your account was deleted."), el("a", { className: "primary", href: "/" }, "To the start page"))
    app.querySelector("h1")!.focus()
  })
  page(app, title, status,
    el("dl", { className: "facts" },
      el("div", {}, el("dt", {}, "Minis"), used),
      el("div", {}, el("dt", {}, "Account ID"), el("dd", {}, el("code", {}, id)))),
    el("p", {}, unlimited ? "Your minis stay as long as you want." : `Each mini in your gallery is free for ${terms.freeDays} days from the day you keep it. Then it is read-only for ${terms.lockedDays} days, and after that it is deleted. Save your minis as files if you want to have them for longer.`),
    el("p", {}, "We know your account only by the number GitHub gave it, not by your name or email address. Tell the owner of this site your account ID if you need help."),
    el("div", { className: "tools-row" }, el("a", { className: "primary", href: "/gallery" }, "Your gallery"),
      el("button", { type: "button", className: "secondary", onclick: leave(false) }, "Sign out"), el("button", { type: "button", className: "secondary", onclick: leave(true) }, "Sign out everywhere")),
    el("section", { "aria-labelledby": "end" }, el("h2", { id: "end" }, "Delete your account"),
      el("p", {}, "This also deletes all minis in your gallery."), el("button", { type: "button", className: "danger", onclick: remove }, "Delete my account")))
}
