import { euro, every, planName, WITHDRAW_DAYS, type Plan, type PlanInfo } from "../shared/plans.ts"
import { LIFETIME, NO_VAT, PRIVATE } from "../shared/terms.ts"
import { el } from "./dom.ts"
import { closed } from "./shop.ts"
import { ask, cameBack, onDate, page, sayNow, sells, signInLink, site } from "./site.ts"

export async function openPricing(app: HTMLElement) {
  const title = "Pricing", told = cameBack(), status = el("p", { role: "status", className: "status" })
  page(app, title, el("p", {}, "Loading the plans…"))
  const s = await site()
  if (closed(app, title, s)) return
  const { terms: t, account, shop } = s!, { month, year, lifetime, commercial } = shop!.prices
  sayNow(status, told)
  const info = account ? await ask<PlanInfo>("GET", "/api/plan").catch(() => null) : null, has = info?.contract
  const mayBuy = (plan: Plan) => !info || (plan === "commercial" ? !!info.commercial : !info.granted && (!has || (plan === "lifetime" && !!info.lifetime)))
  const choose = (plan: Plan, text: string) => {
    if (!mayBuy(plan) || s!.accounts !== "on") return null
    const to = `/checkout?plan=${plan}`
    return el("a", { className: "secondary", href: account ? to : signInLink(to) }, text)
  }
  const price = (cents: number, after: string) => el("p", { className: "price" }, euro(cents), el("span", {}, after))
  const choice = (plan: "month" | "year", cents: number) => el("div", { className: "option" }, price(cents, every(plan)), choose(plan, plan === "month" ? "Choose monthly" : "Choose yearly"))
  /** For whoever has a subscription, the days left in it are taken off. */
  const instead = (plan: "lifetime" | "commercial", full: number, text: string) => {
    const { amount, credit } = (has && info?.[plan]) || { amount: full, credit: 0 }
    return [el("div", { className: "option" }, price(amount, credit && plan === "commercial" ? " for the first year" : every(plan)), choose(plan, text)),
      credit > 0 && el("p", {}, `${euro(credit)} for the days left in your subscription are taken off the price of ${euro(full)}.${plan === "commercial" ? ` After the first year it is ${euro(full)}${every(plan)}.` : ""}`)]
  }
  const now = info?.granted ? "Your account is unlimited already. You do not need a plan." : has ? `You have a plan: ${planName(has.plan).toLowerCase()}.` : ""

  page(app, title, status,
    el("p", { className: "lead" }, "Drawing, sharing, 3D files for your printer and saving minis as files are free for everybody. You pay only if you want to keep more minis in your gallery, or keep them there for longer", commercial ? ", or if you sell what you make." : "."),
    now && el("p", {}, now, " ", el("a", { href: "/account" }, "Your account")),
    sells(s) && s!.accounts !== "on" && el("p", {}, "Accounts are temporarily unavailable, so nothing can be ordered right now. Try again in a few minutes."),
    !sells(s) && el("p", {}, "Nothing is on sale at the moment."),
    el("div", { className: "offers" },
      el("section", { "aria-labelledby": "free" }, el("h2", { id: "free" }, "Free"), price(0, ""),
        el("ul", { className: "points" }, el("li", {}, `${t.minis} minis in your gallery`), el("li", {}, `Each can be changed for ${t.freeDays} days, and then looked at and exported for ${t.lockedDays} more. After that it is deleted`), el("li", {}, "Everything else without a limit"))),
      !!(month || year) && el("section", { "aria-labelledby": "subscription" }, el("h2", { id: "subscription" }, "Subscription"),
        el("ul", { className: "points" }, el("li", {}, "As many minis as you want, for as long as the subscription runs"), el("li", {}, "Renews until you cancel. You can cancel at any time, and it ends when the paid period is over")),
        !!month && choice("month", month), !!year && choice("year", year)),
      !!lifetime && el("section", { "aria-labelledby": "lifetime" }, el("h2", { id: "lifetime" }, "Lifetime"),
        el("ul", { className: "points" }, el("li", {}, "As many minis as you want"), el("li", {}, "You pay once, and nothing renews"), el("li", {}, LIFETIME)),
        ...instead("lifetime", lifetime, "Choose lifetime")),
      !!commercial && el("section", { "aria-labelledby": "commercial" }, el("h2", { id: "commercial" }, "Commercial use"),
        el("ul", { className: "points" }, el("li", {}, "Sell prints and files of what you make here, and use them in your business"), el("li", {}, "As many minis as you want, for as long as the subscription runs"), el("li", {}, "Renews every year until you cancel. You can cancel at any time")),
        ...instead("commercial", commercial, "Choose commercial"),
        has?.plan === "lifetime" && el("p", {}, info!.commercial ? "You keep lifetime. It goes on when this subscription ends." : !!has.withdrawUntil && `You can add this to lifetime after ${onDate(has.withdrawUntil + 86_400_000)}, when the time to withdraw is over.`))),
    !!commercial && el("p", {}, el("strong", {}, "The other plans and the free version are for private use. "), PRIVATE, " ", el("a", { href: "/terms#commercial" }, "More about commercial use")),
    sells(s) && el("ul", { className: "points" },
      el("li", {}, `Money back within ${WITHDRAW_DAYS} days, all of it, without a question.`),
      el("li", {}, `These are total prices. ${NO_VAT}`),
      el("li", {}, "Paid plans are available in the EU for now. The free version works everywhere."),
      !account && el("li", {}, "You need an account here. You sign in with GitHub first, and then come back to the plan you chose.")))
}
