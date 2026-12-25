// Starts sw.ts, which opens the app without a connection, and tells it which language to keep.
import { spoken } from "../shared/say.ts"

export function startWorker() {
  if (!("serviceWorker" in navigator)) return
  const start = async () => {
    const all = await navigator.serviceWorker.register("/sw.js").catch(() => null) // not over http, not in some private windows
    if (!all) return
    // A new version takes over at once if this page is the only one and already runs it. Otherwise it waits until all others are closed.
    const entry = new URL(document.querySelector<HTMLScriptElement>("script[type=module][src]")!.src).pathname
    const tell = () => {
      (all.installing ?? all.waiting ?? all.active)?.postMessage({ t: "keep", lang: spoken() })
      all.waiting?.postMessage({ t: "take", entry })
    }
    const follow = (w: ServiceWorker | null) => w?.addEventListener("statechange", () => { if (w.state === "installed") tell() })
    follow(all.installing)
    all.addEventListener("updatefound", () => follow(all.installing))
    tell()
  }
  // The page itself comes first.
  const soon = () => setTimeout(start, 500)
  if (document.readyState === "complete") soon(); else addEventListener("load", soon)
}
