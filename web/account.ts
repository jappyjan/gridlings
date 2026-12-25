import { el } from "./dom.ts"
import { loadGallery, notIn, saveAll } from "./gallery.ts"
import type { PlanInfo } from "../shared/plans.ts"
import { ask, cameBack, confirm, page, Refused, sayNow, site } from "./site.ts"

/** `says`: what was just done here */
export async function openAccount(app: HTMLElement, says = "") {
  const title = "Your account", told = cameBack() || says, status = el("p", { role: "status", className: "status" })
  page(app, title, el("p", {}, "Loading your account…"))
  const s = await site(), instead = notIn(s, "/account", "You are not signed in.")
  sayNow(status, told)
  if (instead) return page(app, title, status, ...instead)
  const { account, terms, shop } = s!, { id, minis, unlimited } = account!
  // Only where plans are or were sold
  const plans = shop ? await import("./plan.ts") : null
  let plan: PlanInfo | null = null, noPlan = ""
  try { plan = plans && (await plans.loadPlan()) } catch (e) { noPlan = `Your plan cannot be shown right now. ${(e as Error).message}` }
  const paid = plan?.contract && !plan.granted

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
    if (plans) plan = await plans.loadPlan()
    const now = (await site())?.account?.minis ?? minis, lost = plans?.whenDeleted(plan), what = now === 1 ? "1 mini" : `${now} minis`
    const said = el("p", { role: "status" })
    const zip = el("button", { type: "button", className: "secondary", onclick: async () => {
      try { const missing = saveAll(await loadGallery()); said.textContent = missing ? `Saved, except for ${missing} whose drawing is missing or damaged.` : "Saved. Check that the ZIP file is there before you go on." } catch (e) { said.textContent = (e as Error).message }
    } }, "Save all as ZIP first")
    const sure = await confirm("Delete your account?", now ? `Delete my account and ${what}` : "Delete my account",
      el("p", {}, now ? `This deletes your account and the ${what} in your gallery, for everyone who has their links. It cannot be undone.` : "This deletes your account. You have no minis in your gallery. It cannot be undone."),
      ...(lost ? [el("p", {}, lost)] : []),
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
    el("p", {}, paid ? "Your minis stay as long as your plan runs." : unlimited ? "Your minis stay as long as you want." : `Each mini in your gallery is free for ${terms.freeDays} days from the day you keep it. Then it is read-only for ${terms.lockedDays} days, and after that it is deleted. Save your minis as files if you want to have them for longer.`),
    el("p", {}, `We know your account only by the number GitHub gave it, not by your name or email address${shop ? ", unless you order a plan: then we also store the email address and country you enter" : ""}. Tell the owner of this site your account ID if you need help.`),
    noPlan && el("p", { role: "alert" }, noPlan),
    plan && plans!.planSection(plan, terms, status, (text) => openAccount(app, text)),
    el("div", { className: "tools-row" }, el("a", { className: "primary", href: "/gallery" }, "Your gallery"),
      el("button", { type: "button", className: "secondary", onclick: leave(false) }, "Sign out"), el("button", { type: "button", className: "secondary", onclick: leave(true) }, "Sign out everywhere")),
    el("section", { "aria-labelledby": "end" }, el("h2", { id: "end" }, "Delete your account"),
      el("p", {}, "This also deletes all minis in your gallery."), el("button", { type: "button", className: "danger", onclick: remove }, "Delete my account")))
  // The button that was pressed is gone.
  if (says) app.querySelector("h1")!.focus()
}
