import "@fontsource-variable/archivo"
import "@fontsource/pixelify-sans/600.css"
import "./style.css"
import { addressOf, placeOf } from "../shared/places.ts"
import { LANGS, type Lang } from "../shared/say.ts"
import { isApp, watchInstall } from "./install.ts"
import { fetchShopTexts, greet, preferred, settle } from "./language.ts"
import { reachable } from "./reach.ts"
import { takeSecret } from "./site.ts"
import { startWorker } from "./worker.ts"

// The page never zooms by gesture, like an app. iOS ignores the viewport and touch-action here, so take the gestures:
// a double tap, a pinch in Safari, and a pinch on a trackpad (a wheel with ctrlKey). The browser's zoom keys and menu still work.
const take = (e: Event) => e.preventDefault()
document.addEventListener("dblclick", take)
document.addEventListener("gesturestart", take, { passive: false })
document.addEventListener("gesturechange", take, { passive: false })
document.addEventListener("wheel", (e) => { if (e.ctrlKey) take(e) }, { passive: false })

const app = document.getElementById("app")!, { page } = app.dataset, offline = "offline" in app.dataset, path = location.pathname
const [, way, id] = /^\/([mv])\/([\w-]+)$/.exec(path) ?? [], place = placeOf(path)
if (id && way === "m") takeSecret(id)
watchInstall()

/** The app always opens at "/", which is English. This is the only place where the address follows the person. */
async function goHome(): Promise<boolean> {
  if (path !== "/") return false
  const go = (lang: Lang) => { location.replace(addressOf({ lang }) + location.search); return true }
  const here = (lang: Lang) => caches.match(addressOf({ lang }), { ignoreVary: true }).catch(() => undefined)
  // Without a connection that page may not be on this device. This one is, and leads to the copies.
  if (isApp() && preferred() !== "en" && (!offline || (await here(preferred())))) return go(preferred())
  // Not even this one is here, only the empty page. A start page in another language leads to the copies as well.
  if (offline && !page && !(await reachable())) for (const lang of [preferred(), ...LANGS]) if (await here(lang)) return go(lang)
  return false
}
async function open() {
  await settle()
  startWorker()
  document.body.classList.add("settled") // see "installed app" in style.css
  // What the server has to say comes first: it is also the answer for a mini, after too many wrong links.
  if (id && !page && way === "v") return (await import("./view.ts")).openView(app, id)
  if (id && !page) return (await import("./studio.ts")).openStudio(app, id)
  if (page) greet()
  if (page === "start") return (await import("./home.ts")).openHome(app)
  if (page === "guide") return (await import("./guide.ts")).openGuide(app)
  if (page) return (await import("./guide.ts")).openMessage(app)
  // An address that the server answers with a page of its own, but this one comes from the device.
  if (offline || place) return (await import("./net.ts")).offlinePage(app)
  if (path === "/gallery") return (await import("./gallery.ts")).openGallery(app)
  if (path === "/account") return (await import("./account.ts")).openAccount(app)
  if (path === "/privacy") return (await import("./legal.ts")).openPrivacy(app)
  if (path === "/imprint") return (await import("./legal.ts")).openImprint(app)
  if (!["/terms", "/pricing", "/checkout", "/cancel", "/withdraw"].includes(path)) return
  // Without its texts such a page cannot even say what is wrong. It opens again as soon as the server answers.
  if (!(await fetchShopTexts().then(() => true, () => false))) return (await import("./net.ts")).offlinePage(app)
  if (path === "/terms") return (await import("./legal.ts")).openTerms(app)
  if (path === "/pricing") return (await import("./pricing.ts")).openPricing(app)
  if (path === "/checkout") return (await import("./checkout.ts")).openCheckout(app)
  const notices = await import("./notices.ts")
  return path === "/cancel" ? notices.openCancel(app) : notices.openWithdraw(app)
}
void goHome().then((gone) => { if (!gone) return open() })
