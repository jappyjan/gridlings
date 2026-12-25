// To click through paid plans without money, cards or real mail: node test/try-shop.ts
// It starts stand-ins for GitHub, SumUp and the mail server, and shows every mail here.
import { settings, startGitHub } from "./github.ts"
import { selling } from "./shop.ts"
import { startSmtp } from "./smtp.ts"
import { startSumUp } from "./sumup.ts"

const [github, sumup, smtp] = await Promise.all([startGitHub(4801), startSumUp(4802), startSmtp(4803)])
const all = { ...settings(github, "http://localhost:4747"), ...selling(sumup.url, smtp.url), DATA_DIR: "/tmp/gridlings-try" }
console.log(`In another terminal, then open http://localhost:4747/pricing :\n\n${Object.entries(all).map(([k, v]) => `${k}='${v}'`).join(" ")} pnpm start\n`)
let seen = 0
setInterval(() => { for (const m of smtp.mails.slice(seen)) { seen++; console.log(`---- To: ${m.to}\nSubject: ${m.subject}\n\n${m.text}\n`) } }, 500)
