// Installing as an app, only where the browser offers it and only when somebody asks for it.
import { spoken, t } from "../shared/say.ts"
import { choose, hasChosen } from "./language.ts"

type Offer = Event & { prompt(): Promise<{ outcome: "accepted" | "dismissed" }> }
export const isApp = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true

let offer: Offer | null = null, changed = () => {}
/** The browser may ask before the page is ready, so main.ts calls this first. */
export function watchInstall() {
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); offer = e as Offer; changed() })
  addEventListener("appinstalled", () => {
    offer = null
    // The app opens at "/", which has no language of its own. It shall be this one.
    if (!hasChosen()) choose(spoken())
    changed()
  })
}
export function offerInstall(button: HTMLElement, status: HTMLElement) {
  changed = () => {
    const hide = !offer || isApp()
    // Whoever pressed it would have to start again at the top of the page.
    if (hide && document.activeElement === button) (button.nextElementSibling as HTMLElement).focus()
    button.hidden = hide
  }
  changed()
  button.addEventListener("click", async () => {
    // It can be used only once. The browser makes a new one if somebody changes their mind.
    const now = offer
    offer = null
    changed()
    if ((await now?.prompt())?.outcome === "accepted") status.textContent = t("home.installed")
  })
}
