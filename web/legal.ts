// The privacy notice, the imprint and the terms of paid plans. The texts are in shared/lang/<language>: drafts for the owner of the site to review.
import type { LegalTexts } from "../shared/lang/en/legal.ts"
import type { TermsTexts } from "../shared/lang/en/terms.ts"
import { KEEP_YEARS, WITHDRAW_DAYS } from "../shared/plans.ts"
import type { Site } from "../shared/protocol.ts"
import { spoken, t, type Lang } from "../shared/say.ts"
import { asText, terms, type Section } from "../shared/terms.ts"
import { el } from "./dom.ts"
import { download } from "./file.ts"
import { page, site } from "./site.ts"

const TEXTS: Record<Lang, () => Promise<LegalTexts>> = {
  en: () => import("../shared/lang/en/legal.ts").then((m) => m.en),
  de: () => import("../shared/lang/de/legal.ts").then((m) => m.de),
  fr: () => import("../shared/lang/fr/legal.ts").then((m) => m.fr),
  es: () => import("../shared/lang/es/legal.ts").then((m) => m.es),
}
const CONTRACT: Record<Lang, () => Promise<TermsTexts>> = {
  en: () => import("../shared/lang/en/terms.ts").then((m) => m.en),
  de: () => import("../shared/lang/de/terms.ts").then((m) => m.de),
  fr: () => import("../shared/lang/fr/terms.ts").then((m) => m.fr),
  es: () => import("../shared/lang/es/terms.ts").then((m) => m.es),
}
const operator = (s: Site | null, x: LegalTexts) => s?.operator
  ? el("address", {}, s.operator.name, "\n", s.operator.address, "\n\n", s.operator.contact)
  : el("p", {}, s ? x.noOperator : x.notLoaded)
const part = (title: string, ...kids: (Node | string)[]) => el("section", {}, el("h2", {}, title), ...kids)
const p = (text: string) => el("p", {}, text)
const list = (items: string[]) => el("ul", { className: "points" }, ...items.map((text) => el("li", {}, text)))
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, k) => String(values[k]))
/** Null if there is no connection and this device has no copy of the texts. */
const load = () => Promise.all([site(), TEXTS[spoken()]().catch(() => null)])
const unread = (app: HTMLElement, title: string, x: LegalTexts | null) => page(app, title, el("p", { role: "alert" }, x?.noPage ?? t("offline.page")))

export async function openImprint(app: HTMLElement) {
  const [s, x] = await load()
  if (!x) return unread(app, t("link.imprint"), x)
  page(app, t("link.imprint"), el("div", { className: "text" }, part(x.runs, operator(s, x))))
}

const section = (s: Section) => { const e = part(s.title, ...s.body.map(p)); if (s.id) e.id = s.id; return e }

export async function openTerms(app: HTMLElement) {
  const lang = spoken(), [s, x] = await Promise.all([site(), CONTRACT[lang]().catch(() => null)])
  if (!s?.shop || !x) return page(app, t("link.terms"), el("p", { role: "alert" }, t(s && x ? "shop.nothing" : "shop.unreached")))
  const all = terms({ operator: s.operator, terms: s.terms }, x, lang), parts = all.map(section)
  page(app, x.title, el("div", { className: "text terms-text" },
    p(x.intro), ...parts,
    el("p", {}, el("button", { type: "button", className: "secondary", onclick: () => download(`${x.title.toLocaleUpperCase(lang)}\n\n${x.intro}\n\n\n${asText(all, lang)}`, "gridlings-terms.txt", "text/plain") }, t("shop.save")))))
  const wanted = all.find((x) => x.id && location.hash === `#${x.id}`)?.id
  if (!wanted) return
  const there = () => document.getElementById(wanted)!.scrollIntoView()
  there()
  // The text moves once its fonts have arrived.
  void document.fonts.ready.then(there)
}

export async function openPrivacy(app: HTMLElement) {
  const [s, x] = await load(), terms = s?.terms, accounts = !!s && s.accounts !== "off", shop = !!s?.shop
  if (!s || !terms || !x) return unread(app, t("link.privacy"), x)
  const days = (n: number) => t("days", { n }), values = { hours: t("hours", { n: terms.anonymousHours }), free: days(terms.freeDays), locked: days(terms.lockedDays), backup: days(terms.backupDays), withdraw: WITHDRAW_DAYS, keep: KEEP_YEARS }
  // The last of them is about backups, and so about everything before it.
  const stays = [...x.timeList.slice(0, -1), ...(shop ? x.timePlan : []), ...(s.shop?.copied ? [x.timeCopies] : []), x.timeList.at(-1)!]
  page(app, t("link.privacy"), el("div", { className: "text" },
    p(x.first),
    part(x.responsible, operator(s, x)),
    part(x.visit, p(x.visitAddress), ...(s.cloudflare ? [p(x.visitCloudflare)] : []), p(x.visitBasis)),
    part(x.draw, p(fill(x.drawStored, { author: t("name.author"), guest: t("name.guest") })), p(x.drawVersions), p(x.drawLinks), p(x.drawNames), p(x.drawBasis)),
    part(x.browser, p(x.browserKeeps), list([...x.browserList, accounts ? x.browserSecret : x.withoutSecret]), p(x.browserCopies), p(x.browserAuthor), p(x.browserDelete),
      p(accounts ? x.browserSession : x.withoutSession), ...(shop ? [p(x.browserDraft)] : []), p(accounts ? x.browserCookies : x.withoutCookies)),
    ...(accounts ? [
      part(x.account, p(x.accountGitHub + (shop ? ` ${x.accountGitHubShop}` : "")), p(x.accountStores), list(x.accountList), p(x.accountOthers), p(x.accountBasis)),
      ...(shop ? [part(x.plan, p(x.accountStores), list(x.planList), p(x.planPays), p(x.planMails), ...(s.shop?.copied ? [p(x.planCopies)] : []), p(x.planForms), p(fill(x.planBasis, values)))] : []),
      part(x.time, list(stays.map((text) => fill(text, values)))),
    ] : [part(x.time, p(fill(x.withoutTime, values)))]),
    part(x.others, p(shop ? x.othersWhoShop : x.othersWho)),
    part(x.rights, p(accounts ? x.rightsList : x.withoutRights), p(x.rightsComplain))))
}
