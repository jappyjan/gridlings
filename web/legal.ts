// The privacy notice and the imprint. The texts are in shared/lang/<language>/legal.ts: drafts for the owner of the site to review.
import type { LegalTexts } from "../shared/lang/en/legal.ts"
import type { Site } from "../shared/protocol.ts"
import { spoken, t, type Lang } from "../shared/say.ts"
import { el } from "./dom.ts"
import { page, site } from "./site.ts"

const TEXTS: Record<Lang, () => Promise<LegalTexts>> = {
  en: () => import("../shared/lang/en/legal.ts").then((m) => m.en),
  de: () => import("../shared/lang/de/legal.ts").then((m) => m.de),
  fr: () => import("../shared/lang/fr/legal.ts").then((m) => m.fr),
  es: () => import("../shared/lang/es/legal.ts").then((m) => m.es),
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

export async function openPrivacy(app: HTMLElement) {
  const [s, x] = await load(), terms = s?.terms, accounts = !!s && s.accounts !== "off"
  if (!s || !terms || !x) return unread(app, t("link.privacy"), x)
  const days = (n: number) => t("days", { n }), values = { hours: t("hours", { n: terms.anonymousHours }), free: days(terms.freeDays), locked: days(terms.lockedDays), backup: days(terms.backupDays) }
  page(app, t("link.privacy"), el("div", { className: "text" },
    p(x.first),
    part(x.responsible, operator(s, x)),
    part(x.visit, p(x.visitAddress), ...(s.cloudflare ? [p(x.visitCloudflare)] : []), p(x.visitBasis)),
    part(x.draw, p(fill(x.drawStored, { author: t("name.author"), guest: t("name.guest") })), p(x.drawVersions), p(x.drawLinks), p(x.drawNames), p(x.drawBasis)),
    part(x.browser, p(x.browserKeeps), list([...x.browserList, accounts ? x.browserSecret : x.withoutSecret]), p(x.browserCopies), p(x.browserAuthor), p(x.browserDelete),
      p(accounts ? x.browserSession : x.withoutSession), p(accounts ? x.browserCookies : x.withoutCookies)),
    ...(accounts ? [
      part(x.account, p(x.accountGitHub), p(x.accountStores), list(x.accountList), p(x.accountOthers), p(x.accountBasis)),
      part(x.time, list(x.timeList.map((text) => fill(text, values)))),
    ] : [part(x.time, p(fill(x.withoutTime, values)))]),
    part(x.others, p(x.othersWho)),
    part(x.rights, p(accounts ? x.rightsList : x.withoutRights), p(x.rightsComplain))))
}
