import { WITHDRAW_DAYS, type Plan, type PlanInfo } from "../shared/plans.ts"
import { t } from "../shared/say.ts"
import { el } from "./dom.ts"
import { closed, money, per, priceOf } from "./shop.ts"
import { ask, cameBack, days, onDate, page, sayNow, sells, signInLink, site } from "./site.ts"

export async function openPricing(app: HTMLElement) {
  const title = t("link.pricing"), told = cameBack(), status = el("p", { role: "status", className: "status" })
  page(app, title, el("p", {}, t("pricing.loading")))
  const s = await site()
  if (closed(app, title, s)) return
  const { terms, account, shop } = s!, { month, year, lifetime, commercial } = shop!.prices
  sayNow(status, told)
  const info = account ? await ask<PlanInfo>("GET", "/api/plan").catch(() => null) : null, has = info?.contract
  const mayBuy = (plan: Plan) => !info || (plan === "commercial" ? !!info.commercial : !info.granted && (!has || (plan === "lifetime" && !!info.lifetime)))
  const choose = (plan: Plan, text: string) => {
    if (!mayBuy(plan) || s!.accounts !== "on") return null
    const to = `/checkout?plan=${plan}`
    return el("a", { className: "secondary", href: account ? to : signInLink(to) }, text)
  }
  const price = (cents: number, after: string) => el("p", { className: "price" }, money(cents), after && el("span", {}, ` ${after}`))
  const choice = (plan: "month" | "year", cents: number) => el("div", { className: "option" }, price(cents, per(plan)), choose(plan, t(`pricing.${plan}`)))
  /** For whoever has a subscription, the days left in it are taken off. */
  const instead = (plan: "lifetime" | "commercial", full: number) => {
    const { amount, credit } = (has && info?.[plan]) || { amount: full, credit: 0 }, business = plan === "commercial"
    return [el("div", { className: "option" }, price(amount, credit && business ? t("pricing.firstYear") : per(plan)), choose(plan, t(`pricing.${plan}`))),
      credit > 0 && el("p", {}, t("pricing.credit", { credit: money(credit), price: money(full) }), business && ` ${t("pricing.thenYear", { price: priceOf(plan, full) })}`)]
  }
  const now = info?.granted ? t("shop.unlimited") : has ? t("pricing.has", { plan: t(`plan.in.${has.plan}`) }) : ""

  page(app, title, status,
    el("p", { className: "lead" }, t(commercial ? "pricing.leadSells" : "pricing.lead")),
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
        ...instead("lifetime", lifetime)),
      !!commercial && el("section", { "aria-labelledby": "commercial" }, el("h2", { id: "commercial" }, t("pricing.commercialTitle")),
        el("ul", { className: "points" }, el("li", {}, t("pricing.sell")), el("li", {}, t("pricing.manyWhile")), el("li", {}, t("pricing.renewsYear"))),
        ...instead("commercial", commercial),
        has?.plan === "lifetime" && el("p", {}, info!.commercial ? t("pricing.keepsLifetime") : !!has.withdrawUntil && t("pricing.addAfter", { date: onDate(has.withdrawUntil + 86_400_000) })))),
    !!commercial && el("p", {}, el("strong", {}, t("pricing.othersPrivate")), " ", t("plan.private"), " ", el("a", { href: "/terms#commercial" }, t("plan.moreCommercial"))),
    sells(s) && el("ul", { className: "points" },
      el("li", {}, t("pricing.back", { days: days(WITHDRAW_DAYS) })),
      el("li", {}, t("pricing.total", { noVat: t("plan.noVat") })),
      el("li", {}, t("pricing.eu")),
      !account && el("li", {}, t("pricing.signIn"))))
}
