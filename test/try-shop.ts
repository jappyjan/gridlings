// To click through paid plans without money, cards or real mail: node test/try-shop.ts
// It starts stand-ins for GitHub, SumUp, Invoice Ninja and the mail server, and shows every mail and every copied payment here.
import { settings, startGitHub } from "./github.ts"
import { startNinja, TOKEN } from "./ninja.ts"
import { selling } from "./shop.ts"
import { startSmtp } from "./smtp.ts"
import { startSumUp } from "./sumup.ts"

const [github, sumup, smtp, ninja] = await Promise.all([startGitHub(4801), startSumUp(4802), startSmtp(4803), startNinja(4804)])
const all = { ...settings(github, "http://localhost:4747"), ...selling(sumup.url, smtp.url), INVOICE_NINJA_URL: ninja.url, INVOICE_NINJA_TOKEN: TOKEN, DATA_DIR: "/tmp/gridlings-try" }
console.log(`In another terminal, then open http://localhost:4747/pricing :\n\n${Object.entries(all).map(([k, v]) => `${k}='${v}'`).join(" ")} pnpm start\n`)
let seen = 0, copied = 0
setInterval(() => {
  for (const m of smtp.mails.slice(seen)) { seen++; console.log(`---- To: ${m.to}\nSubject: ${m.subject}\n${m.files.map((f) => `Attached: ${f.name}\n`).join("")}\n${m.text}\n`) }
  for (const p of ninja.payments.slice(copied)) { copied++; console.log(`---- Invoice Ninja: ${p.number}, ${p.date}, €${p.amount}\n`) }
}, 500)
