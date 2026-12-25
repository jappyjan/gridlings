import "@fontsource-variable/archivo"
import "@fontsource/pixelify-sans/600.css"
import "./style.css"
import { takeSecret } from "./site.ts"

// The page never zooms by gesture, like an app. iOS ignores the viewport and touch-action here, so take the gestures:
// a double tap, a pinch in Safari, and a pinch on a trackpad (a wheel with ctrlKey). The browser's zoom keys and menu still work.
const take = (e: Event) => e.preventDefault()
document.addEventListener("dblclick", take)
document.addEventListener("gesturestart", take, { passive: false })
document.addEventListener("gesturechange", take, { passive: false })
document.addEventListener("wheel", (e) => { if (e.ctrlKey) take(e) }, { passive: false })

const app = document.getElementById("app")!
const [, way, id] = /^\/([mv])\/([\w-]+)$/.exec(location.pathname) ?? []
if (id && way === "m") takeSecret(id)
if (id && way === "v") void import("./view.ts").then((m) => m.openView(app, id))
else if (id) void import("./studio.ts").then((m) => m.openStudio(app, id))
else if (location.pathname === "/gallery") void import("./gallery.ts").then((m) => m.openGallery(app))
else if (location.pathname === "/account") void import("./account.ts").then((m) => m.openAccount(app))
else if (location.pathname === "/privacy") void import("./legal.ts").then((m) => m.openPrivacy(app))
else if (location.pathname === "/imprint") void import("./legal.ts").then((m) => m.openImprint(app))
else if (location.pathname === "/terms") void import("./legal.ts").then((m) => m.openTerms(app))
else if (location.pathname === "/pricing") void import("./pricing.ts").then((m) => m.openPricing(app))
else if (location.pathname === "/checkout") void import("./checkout.ts").then((m) => m.openCheckout(app))
else if (location.pathname === "/cancel") void import("./notices.ts").then((m) => m.openCancel(app))
else if (location.pathname === "/withdraw") void import("./notices.ts").then((m) => m.openWithdraw(app))
else void import("./home.ts").then((m) => m.openHome(app))
