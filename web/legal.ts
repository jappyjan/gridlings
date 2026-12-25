// Drafts, for the owner of the site to review. They describe what the program does: change
// them together with it. Who runs the site comes from the settings, never from here.
import { KEEP_YEARS, WITHDRAW_DAYS } from "../shared/plans.ts"
import type { Site } from "../shared/protocol.ts"
import { asText, terms, type Section } from "../shared/terms.ts"
import { el } from "./dom.ts"
import { download, page, site } from "./site.ts"

const operator = (s: Site | null) => s?.operator
  ? el("address", {}, s.operator.name, "\n", s.operator.address, "\n\n", s.operator.contact)
  : el("p", {}, s ? "The owner of this site has not entered their details yet." : "The details could not be loaded. Check your connection and reload the page.")
const part = (title: string, ...kids: (Node | string)[]) => el("section", {}, el("h2", {}, title), ...kids)
const p = (text: string) => el("p", {}, text)
const list = (...items: string[]) => el("ul", { className: "points" }, ...items.map((t) => el("li", {}, t)))

export async function openImprint(app: HTMLElement) {
  const s = await site()
  page(app, "Imprint", el("div", { className: "text" }, part("Who runs this site", operator(s))))
}

const section = (s: Section) => { const e = part(s.title, ...s.body.map(p)); if (s.id) e.id = s.id; return e }

export async function openTerms(app: HTMLElement) {
  const s = await site()
  if (!s?.shop) return page(app, "Terms", el("p", { role: "alert" }, s ? "Nothing is sold on this site." : "This page could not be loaded. Check your connection and reload it."))
  const all = terms({ operator: s.operator, terms: s.terms }), parts = all.map(section)
  page(app, "Terms for paid plans", el("div", { className: "text terms-text" },
    p("These terms apply if you buy a plan. For private use, drawing, sharing and exporting are free and need no contract."), ...parts,
    el("p", {}, el("button", { type: "button", className: "secondary", onclick: () => download(asText(all), "gridlings-terms.txt", "text/plain") }, "Save as text"))))
  const wanted = all.find((x) => x.id && location.hash === `#${x.id}`)?.id
  if (!wanted) return
  const there = () => document.getElementById(wanted)!.scrollIntoView()
  there()
  // The text moves once its fonts have arrived.
  void document.fonts.ready.then(there)
}

export async function openPrivacy(app: HTMLElement) {
  const s = await site(), t = s?.terms, accounts = !!s && s.accounts !== "off", shop = !!s?.shop
  if (!s || !t) return page(app, "Privacy", el("p", { role: "alert" }, "This page could not be loaded. Check your connection and reload it."))
  page(app, "Privacy", el("div", { className: "text" },
    p("Gridlings needs very little about you. You can draw, share and export without an account. There is no advertising, no tracking and no analysis of visitors."),
    part("Who is responsible", operator(s)),
    part("When you visit",
      p("Your browser sends its internet address with every request. The server uses it to answer you and to limit how much one address can do, so that nobody can overload the site. It is kept only in the server's memory, not written to a file, and is gone at the latest when the server restarts."),
      ...(s.cloudflare ? [p("Requests pass through Cloudflare, Inc., which protects the site against attacks. It sees your address and what you send and receive, possibly also in the USA.")] : []),
      p("Legal basis: our legitimate interest in a site that works and is safe (Art. 6(1)(f) GDPR).")),
    part("What you draw",
      p("The server stores each mini: the drawing, its name, colours and print settings, and a history of the latest changes. Each change comes with its time, the name you chose for yourself (“Author” if you started the mini and chose none; “Guest” in older ones) and a code that stands for you in this one mini, so that you can undo your own changes. The code is worked out from a secret in your browser, which the server does not store. The same goes for the names agents give themselves."),
      p("While people draw, the server also keeps earlier versions of the drawing, without names: at most one every 15 minutes, and fewer the older they are, for up to about a year. They go when the mini goes."),
      p("Everyone who has the edit link of a mini can see all of this, and can draw on it. Whoever has only the view-only link sees the drawing, its name, colours and print settings and how many people are there, but no names and no history. If you open a mini in a slicer from here, the slicer fetches the print file through a temporary link. Whoever has that link can get the print file, with the drawing as it is by then, for 10 minutes. The slicer may keep the link in its log on your computer. Do not write anything private in a mini or in your name."),
      p("Whoever opens a mini through a link somebody shared has to enter a name first. You choose it yourself, it does not have to be your real one, and nobody checks it. If you can draw, everyone with the edit link sees it, and it is stored with your changes. If you only look, only the author of the mini sees it, and only while you have the page open: the server keeps it in its memory and does not store it. The author is whoever started the mini, or whoever has it in their gallery."),
      p("Legal basis: we need this to provide what you ask for (Art. 6(1)(b) GDPR). That the author sees the names of those who look: our and the author's legitimate interest in knowing who a mini is shared with (Art. 6(1)(f) GDPR).")),
    part("In your browser",
      p("Your browser keeps the name you chose, the secret that makes you recognisable in a mini, a list of minis you opened lately" + (accounts ? ", the printer you chose, and for minis you started a secret that shows this and lets you keep them" : ", the printer you chose, and for minis you started a secret that shows this") + ". For a mini you started, the server stores a scrambled form of that secret, from which the secret cannot be worked out, to know you as its author. Everything else in this list stays on your device until you delete the site's data in your browser. It is there because the functions you use need it."),
      ...(accounts ? [p("While you sign in or start a mini, it also remembers which mini you want to keep and what the next page has to tell you. This is gone once it was used, or when you close the tab.")] : []),
      ...(accounts ? [p("Cookies are set only when you sign in: one for the way to GitHub and back, for ten minutes, and one that keeps you signed in for up to 30 days. Neither is used for anything else.")] : [])),
    ...(accounts ? [
      part("If you sign in",
        p("You sign in with GitHub. GitHub (GitHub, Inc., USA) learns that you sign in here; its own privacy statement applies there. It tells us who you are, and we keep only the number of your GitHub account. We do not store your name, user name, email address, picture or GitHub's access token." + (shop ? " Only if you order a plan do we store an email address: the one you enter there." : "")),
        p("We store:"),
        list("a random account ID and the number of your GitHub account", "when the account was created, and which limits apply to it", "which minis are yours and since when", "for each sign-in, a scrambled form of the cookie and when it runs out"),
        p("Nobody else is shown which minis are yours. People in a drawing only see that somebody keeps it."),
        p("Legal basis: we need this to provide your account (Art. 6(1)(b) GDPR).")),
      ...(shop ? [part("If you buy a plan",
        p("We store:"),
        list("the country and the email address you enter", "your contract: its number, the plan, the price, when it began and ends, and what you were sent to confirm it", "your payments and refunds: amount, time, how they went, and the numbers SumUp gave them",
          "for a subscription, a code with which SumUp can charge your saved card again. It is of no use to anybody else"),
        p("The payment is handled by SumUp, a payment company in the EU. Its form is loaded only on the page where you pay, and your card details go from there straight to SumUp, never to our server. SumUp then learns your internet address and card details, and from us the amount, the contract number and, for a subscription, a random customer number. It may set cookies in its form, and is responsible for this itself: its own privacy statement applies. When a subscription ends or is cancelled, we have SumUp remove the saved card."),
        p("We write to you only about your plan: confirmations, receipts, reminders and answers. A mail service delivers these mails for us and sees your address and their content. There is no advertising in them."),
        ...(s.shop?.copied ? [p("For our bookkeeping, a copy of each payment and refund is also kept in a bookkeeping program that we run ourselves: the date, amount, plan and period, the country, the contract number and the number SumUp gave the payment. Your email address and your account are not part of it.")] : []),
        p("If you use the forms to cancel or withdraw, we use what you enter to answer you. We confirm it to the address you give. If it cannot be carried out by itself, or you gave a reason, it is also sent to the owner of this site by mail."),
        p(`Legal basis: the contract with you (Art. 6(1)(b) GDPR), and our duties to keep accounts and to take back a contract within ${WITHDRAW_DAYS} days (Art. 6(1)(c) GDPR).`))] : []),
      part("How long things stay",
        list(`A mini nobody keeps is removed ${t.anonymousHours} hours after its last change, with its history and earlier versions.`,
          `A mini in an account can be changed for ${t.freeDays} days, is then read-only for ${t.lockedDays} days, and is then deleted with its history and earlier versions. An account may have other limits.`,
          "We remember for 90 days that a mini was removed: only the codes in its links, the reason and the time, so that its links can say so.",
          "Your account stays until you delete it. You can do that yourself on the account page. It deletes the account, the number of your GitHub account, all sign-ins and all your minis at once.",
          ...(shop ? ["An order that is never paid is deleted 30 days after it was closed, with the country and the email address.", `What the law makes us keep about a purchase stays for ${KEEP_YEARS} years after the end of the year in which the contract ended, also if you delete your account: the contract number, plan, country, prices, payments and refunds with their dates and numbers. Your email address, the confirmation and the link to your account are deleted with the account.${s.shop?.copied ? " The copies in our bookkeeping stay for as long." : ""}`] : []),
          `Backups are made against loss of data. What was deleted stays in them for up to ${t.backupDays} days.`)),
    ] : [
      part("How long things stay", p(`Minis stay until the owner of this site removes them. Backups are made against loss of data and are kept for up to ${t.backupDays} days.`)),
    ]),
    part("Who else handles the data", p("The companies that provide the server and the storage for backups" + (shop ? " and deliver our mails" : "") + " process the data for us. " + (shop ? "SumUp gets what it needs for a payment, as described above. Apart from that, we do not" : "We do not") + " sell it or pass it on to anyone else.")),
    part("Your rights",
      p("You can ask for a copy of your data, have it corrected or deleted, have its use restricted, receive it in a common format, and object to its use where it is based on our legitimate interest. Write to the contact above" + (accounts ? ", and name your account ID, because we cannot find you by name" : "") + ". You can save every mini as a file yourself at any time."),
      p("You can also complain to a data protection authority, for example the one where you live."))))
}
