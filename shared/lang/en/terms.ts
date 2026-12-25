// The terms of paid plans in English. Drafts, for the owner of the site to have checked. They describe what the program
// does: change them together with it, and in every language. The same text is on /terms and in the mail that confirms an
// order, so it is plain text here. A contract is concluded in the language of the page it was ordered on.
export const en = {
  title: "Terms for paid plans",
  intro: "These terms apply if you buy a plan. For private use, drawing, sharing and exporting are free and need no contract.",
  /** Instead of who sells, if the site does not say */
  noSeller: "The details are on /imprint.",
  /** `id`: links lead to it. It is the same in every language. */
  sections: [
    { title: "Who sells", body: ["{seller}"] },
    { title: "What you buy", body: [
      "With a paid plan you can keep any number of minis in your gallery and change them for as long as the plan runs. Without one, you can keep {minis} minis, change each for {free}, and look at and export it for {locked} more; then it is deleted. Drawing, sharing, 3D files and saving minis as files are free for everybody. What you may do with what you make is under “Commercial use”. You need an account here, a browser and an internet connection.",
    ] },
    { title: "Commercial use", id: "commercial", body: [
      "Without a plan, and with the monthly and the yearly subscription and lifetime, Gridlings is for private use. For yourself, as a gift, or for a school, club or makerspace. Giving your models away for free on sites such as Printables is private use, too, also if you get points for it.",
      "The yearly subscription for commercial use also allows you to make money with what you make here: to sell prints and files, to print for customers, and to use them in your business. It is for you, or for one business.",
      "What you made for sale while it ran, you may still sell after it has ended. To make more for sale, you need it again.",
      "It gives you no rights that belong to others, such as to a drawing by somebody else, or to known characters and brands.",
    ] },
    { title: "Who can buy", body: [
      "Paid plans are for private people of 18 years or older who live in a member state of the European Union. The subscription for commercial use is also for businesses there.",
      "These terms are the same for everybody who buys, with the right of withdrawal and everything else in them.",
    ] },
    { title: "How the contract comes about", body: [
      "You choose a plan and enter your country and email address. A summary shows everything again before you order, and you can correct it there. With “Order with obligation to pay” you make a binding offer. The contract is concluded when your payment has arrived and your plan starts, which is usually within seconds. We confirm it by email, with these terms and the details of your order. You can also download them on your account page. The contract is in English.",
    ] },
    { title: "Prices and payment", body: [
      "The prices shown are total prices. {noVat} You pay in advance, in the payment form; a subscription needs a card. The payment is handled by SumUp, whose form takes your card details; they never reach our server. For a subscription, your card is saved at SumUp and charged for each new period.",
      "The price of your subscription stays as agreed for as long as it runs.",
    ] },
    { title: "Renewal", body: [
      "A subscription runs for a month or a year, depending on the plan you chose, and renews for the same time until it is cancelled. The price is charged on the day of the renewal.",
      "Before a year renews, we remind you by email {remind} ahead. After every charge we send a receipt.",
      "If a charge fails, we tell you by email and try again {retry} and {last} days after the due date. Your plan goes on meanwhile. If the last try fails too, the subscription ends. You owe nothing for that time, and there is no fee.",
    ] },
    { title: "Cancelling a subscription", body: [
      "You can cancel at any time, on your account page or with “Cancel contracts here” at the bottom of every page. The subscription then ends when the paid period is over. Nothing is charged after that, and we have SumUp remove your card at once.",
      "From the second year of a yearly subscription on, you can also end it at once. We then give back the price of the days that are left.",
      "The right to end the contract for good cause is not affected.",
    ] },
    { title: "Lifetime", body: [
      "{lifetime} You pay once, and nothing renews.",
    ] },
    { title: "Changing to another plan", body: [
      "If you have a monthly or yearly subscription and buy lifetime or the subscription for commercial use, the price of the days left in the paid period is taken off the first payment, and the subscription so far ends. If you withdraw from that purchase, you get back what you paid for it, and your subscription goes on for the days that were left. It does not renew.",
      "If you have lifetime, you can add the subscription for commercial use once the {withdraw} days to withdraw from lifetime are over. Lifetime then waits, and goes on by itself when that subscription ends, for whatever reason.",
    ] },
    { title: "After your plan ends", body: [
      "When a subscription ends, all your minis can be changed for another {free}. They are then read-only for {locked}, and after that they are deleted. You can save all of them as files at any time.",
      "After a withdrawal or a payment that was charged back, the usual free limits apply at once. What is over them is read-only for at least {locked} before it is deleted.",
    ] },
    { title: "If you delete your account", body: ["Your plan ends at once. Within {withdraw} days after buying it you get back everything you paid for it. In a renewed year you get back the price of the days that are left. Otherwise nothing is paid back."] },
    { title: "If Gridlings is shut down", body: ["We tell you by email at least 30 days ahead, so that you can save your minis. We give back the price of the days of a subscription that were paid but can no longer be used."] },
    { title: "Your rights if something does not work", body: ["The rights the law gives you when a digital service has defects apply in full."] },
    { title: "Law and disputes", body: ["German law applies. If the law of the country where you live protects you better as a consumer, you keep that protection. We are neither obliged nor willing to take part in dispute resolution before a consumer arbitration board."] },
  ],
  /** Links lead to the first one. */
  withdrawal: [
    { title: "Right of withdrawal", body: [
      "You have the right to withdraw from this contract within {withdraw} days without giving any reason. The withdrawal period ends {withdraw} days after the day on which the contract was concluded.",
      "To use this right, you must tell us of your decision to withdraw from this contract in a clear statement, for example by email or letter:\n{seller}",
      "You can also use “Withdraw from contract here” at the bottom of every page, or your account page. We then confirm by email at once that we received it. You may use the form below, but you do not have to.",
      "To meet the deadline, it is enough to send your statement before the withdrawal period is over.",
    ] },
    { title: "What happens when you withdraw", body: [
      "We give back everything you paid for this contract, at once and at the latest {withdraw} days after the day on which we received your statement. We use the same means of payment that you used, and it costs you nothing. We do not deduct anything for the time you used the plan.",
    ] },
    { title: "Form for withdrawal", body: [
      "If you want to withdraw from the contract, you can fill in this form and send it back.",
      "To:\n{seller}",
      "I hereby withdraw from the contract I concluded for the following service: paid plan for Gridlings\nContract number:\nOrdered on:\nName:\nEmail address:\nDate:\nSignature (only on paper):",
    ] },
  ],
} as const

type Same<T> = T extends string ? string : { readonly [K in keyof T]: Same<T[K]> }
/** The other languages have the same parts. */
export type TermsTexts = Same<typeof en>
