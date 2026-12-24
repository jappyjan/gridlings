import "@fontsource-variable/archivo"
import "@fontsource/pixelify-sans/600.css"
import "./style.css"

const app = document.getElementById("app")!
const id = /^\/m\/([\w-]+)$/.exec(location.pathname)?.[1]
if (id) void import("./studio.ts").then((m) => m.openStudio(app, id))
else void import("./home.ts").then((m) => m.openHome(app))
