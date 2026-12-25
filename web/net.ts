// Whether there is a connection. The browser only knows about its own network, so the server is asked as well.
import { t, type Said } from "../shared/say.ts"
import { el } from "./dom.ts"
import { page } from "./site.ts"

/** The service worker says so when it had to open a page from this device. */
export const openedOffline = () => "offline" in document.getElementById("app")!.dataset

/** False if nobody answers, or only something in between that does not reach the server either */
export async function reachable(): Promise<boolean> {
  if (!navigator.onLine) return false
  const r = await fetch("/healthz", { cache: "no-store", signal: AbortSignal.timeout(5000) }).catch(() => null)
  return !!r && ![502, 503, 504].includes(r.status)
}

/** Calls `show` when the connection is lost and when it is back, and at first only if there is none. */
export function watchNet(show: (offline: boolean) => void) {
  let offline = false, timer = 0
  const look = async () => {
    clearTimeout(timer)
    const now = !(await reachable())
    if (now !== offline) show((offline = now))
    clearTimeout(timer)
    // The browser says nothing when only the server was away.
    if (offline) timer = window.setTimeout(look, 5000)
  }
  addEventListener("offline", look)
  addEventListener("online", look)
  if (openedOffline()) { show((offline = true)); timer = window.setTimeout(look, 2000) } else if (!navigator.onLine) void look()
}

/** At the top of a page, as long as there is no connection */
export function offlineBar(app: HTMLElement) {
  const bar = el("p", { role: "status", className: "offline-bar" })
  app.prepend(bar)
  return (...text: Said | []) => { bar.textContent = text.length ? t(...text) : "" }
}

/** Instead of a page that this device cannot show. It opens as soon as it can. */
export function offlinePage(app: HTMLElement) {
  page(app, t("offline.title"), el("p", { role: "status" }, t("offline.page")))
  watchNet((offline) => { if (!offline) location.reload() })
}
