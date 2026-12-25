import { WITHDRAW_DAYS, type Plan, type PlanInfo } from "../shared/plans.ts"
import { t } from "../shared/say.ts"
import { el } from "./dom.ts"
import { closed, money, per } from "./shop.ts"
import { ask, cameBack, days, page, sayNow, sells, signInLink, site } from "./site.ts"

export async function openPricing(app: HTMLElement) {
  const title = t("link.pricing"), told = cameBack(), status = el("p", { role: "status", className: "status" })
  page(app, title, el("p", {}, t("pricing.loading")))
  const s = await site()
  if (closed(app, title, s)) return
  const { terms, account, shop } = s!, { month, year, lifetime } = shop!.prices
  sayNow(status, told)
  const info = account ? await ask<PlanInfo>("GET", "/api/plan").catch(() => null) : null, has = info?.contract
  const mayBuy = (plan: Plan) => !info || (!info.granted && (!has || (plan === "lifetime" && !!info.lifetime)))
  const choose = (plan: Plan, text: string) => {
    if (!mayBuy(plan) || s!.accounts !== "on") return null
    const to = `/checkout?plan=${plan}`
    return el("a", { className: "secondary", href: account ? to : signInLink(to) }, text)
  }
  const price = (cents: number, after: string) => el("p", { className: "price" }, money(cents), after && el("span", {}, ` ${after}`))
  const choice = (plan: "month" | "year", cents: number) => el("div", { className: "option" }, price(cents, per(plan)), choose(plan, t(`pricing.${plan}`)))
  const credit = has ? (info?.lifetime?.credit ?? 0) : 0
  const now = info?.granted ? t("shop.unlimited") : has ? t("pricing.has", { plan: t(`plan.in.${has.plan}`) }) : ""

  page(app, title, status,
    el("p", { className: "lead" }, t("pricing.lead")),
    now && el("p", {}, now, " ", el("a", { href: "/account" }, t("link.account"))),
    sells(s) && s!.accounts !== "on" && el("p", {}, t("pricing.down")),
    !sells(s) && el("p", {}, t("pricing.nothing")),
    el("div", { className: "offers" },
      el("section", { "aria-labelledby": "free" }, el("h2", { id: "free" }, t("pricing.free")), price(0, ""),
        el("ul", { className: "points" }, el("li", {}, t("pricing.freeMinis", { n: terms.minis })), el("li", {}, t("pricing.freeTime", { free: days(terms.freeDays), locked: days(terms.lockedDays) })), el("li", {}, t("pricing.freeRest")))),
      !!(month || year) && el("section", { "aria-labelledby": "subscription" }, el("h2", { id: "subscription" }, t("pricing.subscription")),
        el("ul", { className: "points" }, el("li", {}, t("pricing.manyWhile")), el("li", {}, t("pricing.renews"))),
        !!month && choice("month", month), !!year && choice("year", year)),
      !!lifetime && el("section", { "aria-labelledby": "lifetime" }, el("h2", { id: "lifetime" }, t("plan.lifetime")),
        el("ul", { className: "points" }, el("li", {}, t("pricing.many")), el("li", {}, t("pricing.once")), el("li", {}, t("plan.lifetimeMeans"))),
        el("div", { className: "option" }, price(credit ? info!.lifetime!.amount : lifetime, per("lifetime")), choose("lifetime", t("pricing.lifetime"))),
        credit > 0 && el("p", {}, t("pricing.credit", { credit: money(credit), price: money(lifetime) })))),
    sells(s) && el("ul", { className: "points" },
      el("li", {}, t("pricing.back", { days: days(WITHDRAW_DAYS) })),
      el("li", {}, t("pricing.total", { noVat: t("plan.noVat") })),
      el("li", {}, t("pricing.eu")),
      !account && el("li", {}, t("pricing.signIn"))))
}
