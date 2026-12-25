// Drafts, for the owner of the site to review. They describe what the program does: change them together with it,
// and in every language, because all of them have to say the same. Who runs the site comes from the settings, never from here.
// The names `without…` are for a site without accounts.
export const en = {
  noOperator: "The owner of this site has not entered their details yet.",
  notLoaded: "The details could not be loaded. Check your connection and reload the page.",
  noPage: "This page could not be loaded. Check your connection and reload it.",
  runs: "Who runs this site",

  first: "Gridlings needs very little about you. You can draw, share and export without an account. There is no advertising, no tracking and no analysis of visitors.",
  responsible: "Who is responsible",

  visit: "When you visit",
  visitAddress: "Your browser sends its internet address with every request. The server uses it to answer you and to limit how much one address can do, so that nobody can overload the site. It is kept only in the server's memory, not written to a file, and is gone at the latest when the server restarts.",
  visitCloudflare: "Requests pass through Cloudflare, Inc., which protects the site against attacks. It sees your address and what you send and receive, possibly also in the USA.",
  visitBasis: "Legal basis: our legitimate interest in a site that works and is safe (Art. 6(1)(f) GDPR).",

  draw: "What you draw",
  drawStored: "The server stores each mini: the drawing, its name, colours and print settings, and a history of the latest changes. Each change comes with its time, the name you chose for yourself (“{author}” if you started the mini and chose none; “{guest}” in older ones) and a code that stands for you in this one mini, so that you can undo your own changes. The code is worked out from a secret in your browser, which the server does not store. The same goes for the names agents give themselves.",
  drawVersions: "While people draw, the server also keeps earlier versions of the drawing, without names: at most one every 15 minutes, and fewer the older they are, for up to about a year. They go when the mini goes.",
  drawLinks: "Everyone who has the edit link of a mini can see all of this, and can draw on it. Whoever has only the view-only link sees the drawing, its name, colours and print settings and how many people are there, but no names and no history. If you open a mini in a slicer from here, the slicer fetches the print file through a temporary link. Whoever has that link can get the print file, with the drawing as it is by then, for 10 minutes. The slicer may keep the link in its log on your computer. Do not write anything private in a mini or in your name.",
  drawNames: "Whoever opens a mini through a link somebody shared has to enter a name first. You choose it yourself, it does not have to be your real one, and nobody checks it. If you can draw, everyone with the edit link sees it, and it is stored with your changes. If you only look, only the author of the mini sees it, and only while you have the page open: the server keeps it in its memory and does not store it. The author is whoever started the mini, or whoever has it in their gallery.",
  drawBasis: "Legal basis: we need this to provide what you ask for (Art. 6(1)(b) GDPR). That the author sees the names of those who look: our and the author's legitimate interest in knowing who a mini is shared with (Art. 6(1)(f) GDPR).",

  browser: "In your browser",
  browserKeeps: "Your browser keeps on your device:",
  browserList: [
    "the name you chose, and the secret that makes you recognisable in a mini",
    "the language and the printer you chose",
    "a list of the minis you opened lately, with their links",
    "a copy of each of these minis, so that you can look at it without a connection",
    "the app itself: its pages, pictures and programs, so that it opens without a connection",
  ],
  browserSecret: "for minis you started, a secret that shows this and lets you keep them",
  withoutSecret: "for minis you started, a secret that shows this",
  browserCopies: "A copy holds the drawing with its name, colours and print settings, the link you opened it with, the time it was made, and when the mini will be removed, if that is known. It holds no names of people and no history. It goes as soon as the mini is no longer among the 12 you opened last, or your browser learns from the server that the mini was removed or its link replaced. Your browser can learn this only while it is connected. Until then, a copy can still be there although the mini has been removed.",
  browserAuthor: "For a mini you started, the server stores a scrambled form of that secret, to know you as its author. The secret cannot be worked out from it.",
  browserDelete: "Everything else in this list stays on your device until you delete the site's data in your browser. It is there because the functions you use need it.",
  browserSession: "While the tab is open, it also remembers which mini you want to keep while you sign in, what the next page has to tell you, and in which language you came to the site. This is gone when you close the tab.",
  browserDraft: "If you change the language in the middle of a form about a plan, the browser remembers what you typed there until the page has opened again. Card details are never among it.",
  withoutSession: "While the tab is open, it also remembers what the next page has to tell you and in which language you came to the site. This is gone when you close the tab.",
  browserCookies: "Cookies are set only for three things: if you choose a language or install the app, one that holds nothing but this language, for a year; if you sign in, one for the way to GitHub and back, for ten minutes, and one that keeps you signed in for up to 30 days. None of them is used for anything else.",
  withoutCookies: "A cookie is set only if you choose a language or install the app. It holds nothing but this language, stays for a year, and is not used for anything else.",

  account: "If you sign in",
  accountGitHub: "You sign in with GitHub. GitHub (GitHub, Inc., USA) learns that you sign in here; its own privacy statement applies there. It tells us who you are, and we keep only the number of your GitHub account. We do not store your name, user name, email address, picture or GitHub's access token.",
  accountGitHubShop: "Only if you order a plan do we store an email address: the one you enter there.",
  accountStores: "We store:",
  accountList: ["a random account ID and the number of your GitHub account", "when the account was created, and which limits apply to it", "which minis are yours and since when", "for each sign-in, a scrambled form of the cookie and when it runs out"],
  accountOthers: "Nobody else is shown which minis are yours. People in a drawing only see that somebody keeps it.",
  accountBasis: "Legal basis: we need this to provide your account (Art. 6(1)(b) GDPR).",

  // Only where paid plans are or were sold
  plan: "If you buy a plan",
  planList: [
    "the country and the email address you enter",
    "your contract: its number, the plan, the price, the language, when it began and ends, and what you were sent to confirm it",
    "your payments and refunds: amount, time, how they went, and the numbers SumUp gave them",
    "for a subscription, a code with which SumUp can charge your saved card again. It is of no use to anybody else",
  ],
  planPays: "The payment is handled by SumUp, a payment company in the EU. Its form is loaded only on the page where you pay, and your card details go from there straight to SumUp, never to our server. SumUp then learns your internet address and card details, and from us the amount, the contract number and, for a subscription, a random customer number. It may set cookies in its form, and is responsible for this itself: its own privacy statement applies. When a subscription ends or is cancelled, we have SumUp remove the saved card.",
  planMails: "We write to you only about your plan: confirmations, receipts, reminders and answers. A mail service delivers these mails for us and sees your address and their content. Until it has taken a mail, the mail waits on our server, for up to 30 days. There is no advertising in them.",
  planCopies: "For our bookkeeping, a copy of each payment and refund is also kept in a bookkeeping program that we run ourselves: the date, amount, plan and period, the country, the contract number and the number SumUp gave the payment. Your email address and your account are not part of it.",
  planForms: "If you use the forms to cancel or withdraw, we use what you enter to answer you. We confirm it to the address you give. If it cannot be carried out by itself, or you gave a reason, it is also sent to the owner of this site by mail.",
  planBasis: "Legal basis: the contract with you (Art. 6(1)(b) GDPR), and our duties to keep accounts and to take back a contract within {withdraw} days (Art. 6(1)(c) GDPR).",

  time: "How long things stay",
  timeList: [
    "A mini nobody keeps is removed {hours} after its last change, with its history and earlier versions.",
    "A mini in an account can be changed for {free}, is then read-only for {locked}, and is then deleted with its history and earlier versions. An account may have other limits.",
    "We remember for 90 days that a mini was removed: only the codes in its links, the reason and the time, so that its links can say so.",
    "Your account stays until you delete it. You can do that yourself on the account page. It deletes the account, the number of your GitHub account, all sign-ins and all your minis at once.",
    "Backups are made against loss of data. What was deleted stays in them for up to {backup}.",
  ],
  timePlan: [
    "An order that is never paid is deleted 30 days after it was closed, with the country and the email address.",
    "What the law makes us keep about a purchase stays for {keep} years after the end of the year in which the contract ended, also if you delete your account: the contract number, plan, country, language, prices, payments and refunds with their dates and numbers. Your email address, the confirmation and the link to your account are deleted with the account.",
  ],
  timeCopies: "The copies of payments and refunds in our bookkeeping stay for as long as what we have to keep about the purchase.",
  withoutTime: "Minis stay until the owner of this site removes them. Backups are made against loss of data and are kept for up to {backup}.",

  others: "Who else handles the data",
  othersWho: "The companies that provide the server and the storage for backups process the data for us. We do not sell it or pass it on to anyone else.",
  othersWhoShop: "The companies that provide the server and the storage for backups and deliver our mails process the data for us. SumUp gets what it needs for a payment, as described above. Apart from that, we do not sell it or pass it on to anyone else.",

  rights: "Your rights",
  rightsList: "You can ask for a copy of your data, have it corrected or deleted, have its use restricted, receive it in a common format, and object to its use where it is based on our legitimate interest. Write to the contact above, and name your account ID, because we cannot find you by name. You can save every mini as a file yourself at any time.",
  withoutRights: "You can ask for a copy of your data, have it corrected or deleted, have its use restricted, receive it in a common format, and object to its use where it is based on our legitimate interest. Write to the contact above. You can save every mini as a file yourself at any time.",
  rightsComplain: "You can also complain to a data protection authority, for example the one where you live.",
}
export type LegalTexts = typeof en
