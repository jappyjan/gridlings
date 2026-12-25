import { t } from "../shared/say.ts"
import { checkRecent } from "./copies.ts"
import { el } from "./dom.ts"
import { loadGallery, notIn, saveAll } from "./gallery.ts"
import { ask, cameBack, confirm, days, page, Refused, sayNow, site, startPage, wordsOf } from "./site.ts"

export async function openAccount(app: HTMLElement) {
  const title = t("link.account"), told = cameBack(), status = el("p", { role: "status", className: "status" })
  page(app, title, el("p", {}, t("account.loading")))
  const s = await site(), instead = notIn(s, "/account", t("account.signedOut"))
  sayNow(status, told)
  if (instead) return page(app, title, status, ...instead)
  const { account, terms } = s!, { id, minis, unlimited } = account!

  const act = (f: () => Promise<void>) => async () => {
    try { await f() } catch (e) {
      if (e instanceof Refused && e.status === 401) return void location.reload()
      status.textContent = wordsOf(e)
      status.scrollIntoView({ block: "nearest" })
    }
  }
  const used = el("dd", {}), showUsed = (n: number) => { used.textContent = unlimited ? t("account.unlimited", { n }) : t("account.used", { n, most: terms.minis }) }
  showUsed(minis)
  const leave = (everywhere: boolean) => act(async () => { await ask("POST", "/api/sign-out", { everywhere }); location.href = startPage() })
  const remove = act(async () => {
    // Counted again now: it may have changed in another tab.
    const now = (await site())?.account?.minis ?? minis
    const said = el("p", { role: "status" })
    const zip = el("button", { type: "button", className: "secondary", onclick: async () => {
      try { const missing = saveAll(await loadGallery()); said.textContent = missing ? t("account.zipMissing", { n: missing }) : t("account.zipDone") } catch (e) { said.textContent = wordsOf(e) }
    } }, t("account.zipFirst"))
    const sure = await confirm(t("account.deleteAsk"), now ? t("account.deleteWith", { n: now }) : t("account.delete"),
      el("p", {}, now ? t("account.deleteWhy", { n: now }) : t("account.deleteEmpty")),
      el("p", {}, t("account.backups", { n: terms.backupDays })), ...(now ? [zip, said] : []))
    if (!sure) return
    try { await ask("DELETE", "/api/account", { minis: now }) } catch (e) {
      if (e instanceof Refused && e.status === 409) showUsed((await site())?.account?.minis ?? now)
      throw e
    }
    void checkRecent()
    page(app, t("account.gone"), el("p", { role: "status" }, now ? t("account.goneWith", { n: now }) : t("account.goneAll")), el("a", { className: "primary", href: startPage() }, t("account.toStart")))
    app.querySelector("h1")!.focus()
  })
  page(app, title, status,
    el("dl", { className: "facts" },
      el("div", {}, el("dt", {}, t("account.minis")), used),
      el("div", {}, el("dt", {}, t("account.id")), el("dd", {}, el("code", {}, id)))),
    el("p", {}, unlimited ? t("account.stay") : t("account.terms", { free: days(terms.freeDays), locked: days(terms.lockedDays) })),
    el("p", {}, t("account.known")),
    el("div", { className: "tools-row" }, el("a", { className: "primary", href: "/gallery" }, t("link.gallery")),
      el("button", { type: "button", className: "secondary", onclick: leave(false) }, t("account.signOut")), el("button", { type: "button", className: "secondary", onclick: leave(true) }, t("account.signOutAll"))),
    el("section", { "aria-labelledby": "end" }, el("h2", { id: "end" }, t("account.end")),
      el("p", {}, t("account.endWhy")), el("button", { type: "button", className: "danger", onclick: remove }, t("account.delete"))))
}
