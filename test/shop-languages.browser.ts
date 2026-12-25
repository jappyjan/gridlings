// The pages about paid plans in every language, on a phone and on a desktop, and what becomes of a form or an order when
// somebody changes the language. SumUp, GitHub and the mail server are stand-ins. Run `pnpm build` first. SHOTS=<folder> also saves screenshots.
import assert from "node:assert/strict"
import type { en } from "../shared/lang/en/app.ts"
import { SHOP, TERMS_TEXTS } from "../shared/lang/shop.ts"
import { format, type Lang } from "../shared/say.ts"
import { de } from "../shared/lang/de/legal.ts"
import { en as english } from "../shared/lang/en/legal.ts"
import { es } from "../shared/lang/es/legal.ts"
import { fr } from "../shared/lang/fr/legal.ts"
import { settings, startGitHub } from "./github.ts"
import { startServer } from "./harness.ts"
import { ALL, browser, context, HTML, look, page, step, until, wrong } from "./look.ts"
import { selling } from "./shop.ts"
import { startSmtp } from "./smtp.ts"
import { startSumUp } from "./sumup.ts"

const [github, sumup, smtp] = await Promise.all([startGitHub(), startSumUp(), startSmtp()])
const s = await startServer((url) => ({ TRUST_PROXY: "1", ...settings(github, url.replace("127.0.0.1", "localhost")), ...selling(sumup.url, smtp.url) })), shop = s.url.replace("127.0.0.1", "localhost")

const LEGAL = { en: english, de, fr, es }
/** Everything about paid plans, on a site that sells them, with stand-ins for SumUp and the mail server */
async function shopTour(lang: Lang, width: number, height: number, user: number) {
  const c = await context(lang, width, height), p = await page(c), say = (key: keyof typeof SHOP.en | keyof typeof en) => ALL[lang][key] as string, mail = `user${user}@example.org`
  const h1 = (key: Parameters<typeof say>[0]) => p.getByRole("heading", { level: 1, name: say(key), exact: true }).waitFor(), button = (key: Parameters<typeof say>[0]) => p.getByRole("button", { name: say(key), exact: true })
  const dialog = async (name: string, what: string) => { await p.locator(".plan button, .danger").filter({ hasText: name }).first().click(); await p.locator("dialog[open]").waitFor(); await look(p, lang, what) }
  const order = async (plan: string) => { await p.goto(`${shop}/checkout?plan=${plan}`); await p.locator("#country").selectOption("DE"); await p.locator("#email").fill(mail); await button("order.button").click() }
  const start = (key: Parameters<typeof say>[0]) => say(key).split("{")[0]!.trim()
  await p.goto(`${shop}/pricing`); await h1("link.pricing"); await p.locator("#lifetime").waitFor(); await look(p, lang, "shop-pricing")
  await p.goto(`${shop}/terms#withdrawal`); await p.getByRole("heading", { level: 1, name: TERMS_TEXTS[lang].title }).waitFor(); await look(p, lang, "shop-terms")
  await until("the link leads to the withdrawal notice", () => p.evaluate(() => { const y = document.getElementById("withdrawal")!.getBoundingClientRect().top; return y > -5 && y < innerHeight }))
  await p.goto(`${shop}/privacy`); await p.locator("h1").waitFor(); await look(p, lang, "shop-privacy")
  const says = async (key: "browserDraft" | "planMails" | "planCopies" | "timeCopies") => (await p.locator(".text").innerText()).includes(LEGAL[lang][key].slice(0, 60))
  assert.deepEqual([await says("browserDraft"), await says("planMails"), await says("planCopies"), await says("timeCopies")], [true, true, false, false], lang)
  await p.route("**/api/site", async (r) => { const a = await r.fetch(), j = await a.json(); await r.fulfill({ response: a, json: { ...j, shop: { ...j.shop, copied: true } } }) }); await p.reload(); await p.locator(".text").waitFor()
  assert.deepEqual([await says("planCopies"), await says("timeCopies")], [true, true], `${lang}: with copies in the bookkeeping`); await look(p, lang, "shop-privacy-copied"); await p.unroute("**/api/site")
  await p.goto(`${shop}${lang === "en" ? "/" : `/${lang}`}`); await p.locator("footer a[href='/cancel']").waitFor(); await look(p, lang, "shop-start")
  // The public forms: refused by the page, by the server, and received
  for (const [path, title, done, submit] of [["/cancel", "end.title", "end.done", "end.button"], ["/withdraw", "back.title", "back.done", "back.button"]] as const) {
    await p.goto(shop + path); await h1(title); await p.locator("#contract").waitFor(); await look(p, lang, `shop${path.replace("/", "-")}`)
    if (path === "/cancel") { await p.locator("input[name=type][value=cause]").check(); await p.locator("input[name=when][value=day]").check() }
    await button(submit).click(); await look(p, lang, `shop${path.replace("/", "-")}-wrong`); assert.ok(await p.locator('[id$="-wrong"]').filter({ hasText: /./ }).count() >= 3)
    await p.locator("#contract").fill("GL-AAAAA-BBBBB"); await p.locator("#email").fill(`stranger${user}@example.net`)
    if (path === "/cancel") { await p.locator("[name=reason]").fill("—"); await p.locator("[name=until]").fill(new Date(Date.now() + 9e9).toISOString().slice(0, 10)) } else await p.locator("[name=name]").fill("Kim")
    await button(submit).click(); await h1(done); await look(p, lang, `shop${path.replace("/", "-")}-done`)
  }
  // Ordering, by way of signing in
  await p.goto(`${shop}/checkout?plan=year`); await p.locator("main a[href*='/auth/github']").waitFor(); await look(p, lang, "checkout-out"); await p.locator("main a[href*='/auth/github']").click(); await p.getByRole("link", { name: `Continue as user ${user}` }).click()
  await h1("order.title"); await p.locator("#country").waitFor(); await look(p, lang, "checkout"); await button("order.button").click(); await look(p, lang, "checkout-wrong")
  await p.locator("#country").selectOption("other"); await look(p, lang, "checkout-abroad")
  await p.goto(`${shop}/checkout?order=GL-AAAAA-BBBBB`); await p.getByText(say("shopNo.order")).waitFor(); await look(p, lang, "checkout-no-order")
  await order("year"); await h1("pay.save"); await p.getByLabel("Save for future payments").waitFor(); assert.equal(await p.locator("[data-locale]").getAttribute("data-locale"), HTML[lang]); await look(p, lang, "checkout-card")
  await p.getByLabel("Save for future payments").uncheck(); await p.getByRole("button", { name: "Pay", exact: true }).click(); await h1("unsaved.title"); await look(p, lang, "checkout-unsaved")
  await order("year"); await h1("pay.save"); await p.getByLabel("Save for future payments").check(); await p.getByRole("button", { name: "Pay", exact: true }).click(); await h1("paid.title"); await look(p, lang, "checkout-paid")
  // The account
  const account = async () => { await p.goto(`${shop}/account`); await p.locator(".plan dl").waitFor() }
  await account(); await look(p, lang, "account-plan"); await button("plan.change").click(); await look(p, lang, "account-email"); await button("plan.change").click()
  await dialog(start("plan.withdraw"), "account-withdraw"); await p.keyboard.press("Escape"); await dialog(say("account.delete"), "account-delete-plan"); await p.keyboard.press("Escape")
  await p.goto(`${shop}/checkout?card`); await button("card.enter").waitFor(); await look(p, lang, "card"); await p.goto(`${shop}/pricing`); await p.locator("#lifetime").waitFor(); await look(p, lang, "shop-pricing-plan")
  await p.goto(`${shop}/checkout?plan=lifetime`); await p.locator(".sum").waitFor(); await look(p, lang, "checkout-lifetime")
  await account(); await dialog(say("plan.cancel"), "account-cancel"); await p.locator("dialog[open] button").filter({ hasText: say("plan.cancel") }).click(); await until("cancelled", async () => (await p.locator(".plan").innerText()).includes(say("plan.endsOn"))); await look(p, lang, "account-cancelled")
  // What is said about another contract has nothing to do with the own one.
  await p.goto(`${shop}/cancel`); await p.locator("#contract").fill("GL-AAAAA-BBBBB"); await p.locator("#email").fill(mail); await button("end.button").click(); await h1("end.done")
  const ends = await p.evaluate(async () => (await (await fetch("/api/plan")).json()).contract.endsAt as number)
  assert.ok(!(await p.locator("main").innerText()).includes(format(lang, "date", ends)), `${lang}: the date of the own contract`)
  await c.close()
}

try {
  for (const two of (process.env.LANGS ? [process.env.LANGS.split(",") as Lang[]] : [["en", "de"], ["fr", "es"]] as Lang[][])) await Promise.all(two.flatMap((lang) => { const n = 101 + 2 * ["en", "de", "fr", "es"].indexOf(lang); return [shopTour(lang, 360, 740, n), shopTour(lang, 1440, 900, n + 1)] }).map(async (t, i) => t.catch((e) => { throw new Error(`${two} ${i}: ${e.stack}`) })))
  assert.deepEqual([...new Set(wrong)], [])
  step("every page about paid plans, too")

  // Changing the language in the middle of something: what was typed stays, an order goes on, and what was sent is shown again.
  const buyer = await page(await context("de")), atChoice = () => until("the keyboard is where it was", () => buyer.evaluate(() => !!document.activeElement?.matches(".language select"))), choose = async (l: Lang) => { await buyer.locator(".language select").first().focus(); await Promise.all([buyer.waitForEvent("load"), buyer.locator(".language select").first().selectOption(l)]); await until(l, async () => (await buyer.locator("html").getAttribute("lang")) === l); await buyer.waitForLoadState("networkidle"); await atChoice() }
  await buyer.goto(`${shop}/cancel`); await buyer.locator("input[name=type][value=cause]").check(); await buyer.locator("[name=reason]").fill("Zu viele Drachen"); await buyer.locator("#contract").fill("GL-AAAAA-BBBBB"); await buyer.locator("#email").fill("eve@example.net")
  await choose("fr"); await buyer.locator("#contract").waitFor()
  assert.deepEqual(await buyer.evaluate(() => [...new FormData(document.querySelector("main form") as HTMLFormElement).values()]), ["cause", "Zu viele Drachen", "GL-AAAAA-BBBBB", "eve@example.net", "soon", ""])
  assert.equal(await buyer.evaluate(() => sessionStorage.getItem("gridlings.draft")), null, "it is not kept any longer than needed")
  await buyer.getByRole("button", { name: SHOP.fr["end.button"], exact: true }).click(); await buyer.getByRole("heading", { level: 1, name: SHOP.fr["end.done"] }).waitFor()
  // The server may be slow: until it answers there is another page, on which the choice has the focus already.
  await buyer.route("**/api/site", async (r) => { await new Promise((ok) => setTimeout(ok, 400)); await r.continue() })
  await choose("es"); await buyer.getByRole("heading", { level: 1, name: SHOP.es["end.done"] }).waitFor(); await atChoice(); await buyer.unroute("**/api/site"); assert.match(await buyer.locator("main").innerText(), /GL-AAAAA-BBBBB[\s\S]*eve@example\.net/)
  await buyer.goto(`${shop}/withdraw`); await buyer.locator("[name=name]").fill("Eve"); await buyer.locator("#contract").fill("GL-AAAAA-BBBBB"); await choose("fr"); await buyer.locator("#contract").waitFor()
  assert.deepEqual([await buyer.locator("[name=name]").inputValue(), await buyer.locator("#contract").inputValue()], ["Eve", "GL-AAAAA-BBBBB"]); await buyer.locator("#email").fill("eve@example.net")
  await buyer.getByRole("button", { name: SHOP.fr["back.button"], exact: true }).click(); await buyer.getByRole("heading", { level: 1, name: SHOP.fr["back.done"] }).waitFor(); await choose("es"); await buyer.getByRole("heading", { level: 1, name: SHOP.es["back.done"] }).waitFor()
  await until("Eve has a French mail", async () => smtp.mails.some((m) => m.to === "eve@example.net" && /Bonjour/.test(m.text)))
  await buyer.goto(`${shop}/checkout?plan=month`); await buyer.locator("main a[href*='/auth/github']").click(); await buyer.getByRole("link", { name: "Continue as user 109" }).click()
  await buyer.locator("#country").selectOption("AT"); await buyer.locator("#email").fill("buyer@example.org"); await choose("de"); await buyer.locator("#country").waitFor()
  assert.deepEqual([await buyer.locator("#country").inputValue(), await buyer.locator("#email").inputValue()], ["AT", "buyer@example.org"])
  await buyer.getByRole("button", { name: SHOP.de["order.button"], exact: true }).click(); await buyer.getByRole("heading", { level: 1, name: SHOP.de["pay.save"] }).waitFor()
  const same = buyer.url(); await choose("es"); assert.equal(buyer.url(), same); await buyer.getByRole("heading", { level: 1, name: SHOP.es["pay.save"] }).waitFor()
  // The card is not saved. Back at the form, the country is still there, also after a change of the language in between.
  await buyer.getByLabel("Save for future payments").uncheck(); await buyer.getByRole("button", { name: "Pay", exact: true }).click(); await buyer.getByRole("heading", { level: 1, name: SHOP.es["unsaved.title"] }).waitFor()
  await buyer.getByRole("button", { name: SHOP.es["shop.again"], exact: true }).click(); await buyer.locator("#country").waitFor(); assert.deepEqual([await buyer.locator("#country").inputValue(), await buyer.locator("#email").inputValue()], ["AT", "buyer@example.org"])
  await buyer.getByRole("button", { name: SHOP.es["order.button"], exact: true }).click(); await buyer.getByRole("heading", { level: 1, name: SHOP.es["pay.save"] }).waitFor(); await choose("de"); await buyer.getByRole("heading", { level: 1, name: SHOP.de["pay.save"] }).waitFor()
  await buyer.getByLabel("Save for future payments").check(); await buyer.getByRole("button", { name: "Pay", exact: true }).click(); await buyer.getByRole("heading", { level: 1, name: SHOP.de["paid.title"] }).waitFor(); await choose("es"); await buyer.getByRole("heading", { level: 1, name: SHOP.es["paid.title"] }).waitFor()
  await until("the confirmation is in the language of the order", async () => smtp.mails.some((m) => m.to === "buyer@example.org" && /¡Gracias!/.test(m.text) && /desistimiento/.test(m.text)))
  assert.deepEqual(await buyer.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname)))).flat().filter((x) => /pricing|checkout|terms|cancel|withdraw|account$|api|shop|GL-/.test(x))), [], "nothing of it is stored on the device")
  // The account: a form that is closed stays closed, and in an open one is what was typed.
  await buyer.goto(`${shop}/account`); const address = buyer.locator(".plan form"); await buyer.locator(".plan dl").waitFor(); await choose("fr"); await buyer.locator(".plan dl").waitFor(); assert.equal(await address.isVisible(), false, "nobody opened it")
  await buyer.getByRole("button", { name: SHOP.fr["plan.change"], exact: true }).click(); await address.locator("input").fill("other@example.org"); await choose("es"); await address.locator("input").waitFor(); assert.equal(await address.locator("input").inputValue(), "other@example.org")
  // Another card: the form stays in another language, and what came of it is not forgotten.
  await buyer.goto(`${shop}/checkout?card`); await buyer.getByRole("button", { name: SHOP.es["card.enter"], exact: true }).click(); await buyer.getByRole("heading", { level: 1, name: SHOP.es["pay.save"] }).waitFor()
  await choose("fr"); await buyer.getByRole("heading", { level: 1, name: SHOP.fr["pay.save"] }).waitFor(); await buyer.getByLabel("Save for future payments").check(); await buyer.getByRole("button", { name: "Pay", exact: true }).click(); await buyer.getByRole("heading", { level: 1, name: SHOP.fr["card.saved"] }).waitFor()
  await choose("es"); await buyer.getByRole("heading", { level: 1, name: SHOP.es["card.saved"] }).waitFor()
  // Also if the language is changed just when the page is built once more: the page that goes away keeps its hands off the note for the next one.
  await buyer.goto(`${shop}/account`); await buyer.locator(".danger").waitFor()
  await buyer.addInitScript(() => {
    const build = Element.prototype.replaceChildren
    Element.prototype.replaceChildren = function (...kids) {
      build.apply(this, kids)
      const select = this.id === "app" && this.querySelector(".danger") && this.querySelector<HTMLSelectElement>(".language select")
      if (!select || sessionStorage.getItem("changed")) return
      sessionStorage.setItem("changed", "1"); select.focus(); select.value = select.value === "de" ? "fr" : "de"; select.dispatchEvent(new Event("change"))
    }
  })
  for (const l of ["de", "fr"]) {
    await buyer.evaluate(() => sessionStorage.removeItem("changed")); await buyer.reload(); await until(l, async () => (await buyer.locator("html").getAttribute("lang")) === l); await buyer.locator(".danger").waitFor()
    await until("the keyboard is where it was", () => buyer.evaluate(() => !!document.activeElement?.matches(".language select")))
  }
  await buyer.context().close()
  step("changing the language in a form or while paying loses nothing, and a contract keeps its language")
  assert.deepEqual(wrong, [])
} finally {
  await browser.close()
  await s.stop()
  await Promise.all([github.close(), sumup.close(), smtp.close()])
}
process.exit(0)
