import "@fontsource-variable/archivo"
import "@fontsource/pixelify-sans/600.css"
import "./style.css"
import { takeSecret } from "./site.ts"

const app = document.getElementById("app")!
const [, way, id] = /^\/([mv])\/([\w-]+)$/.exec(location.pathname) ?? []
if (id && way === "m") takeSecret(id)
if (id && way === "v") void import("./view.ts").then((m) => m.openView(app, id))
else if (id) void import("./studio.ts").then((m) => m.openStudio(app, id))
else if (location.pathname === "/gallery") void import("./gallery.ts").then((m) => m.openGallery(app))
else if (location.pathname === "/account") void import("./account.ts").then((m) => m.openAccount(app))
else if (location.pathname === "/privacy") void import("./legal.ts").then((m) => m.openPrivacy(app))
else if (location.pathname === "/imprint") void import("./legal.ts").then((m) => m.openImprint(app))
else void import("./home.ts").then((m) => m.openHome(app))
