// The guides and the pages for what is not there: the server has written them, and little is left to do.
import { spoken } from "../shared/say.ts"
import { fetchTexts, languageChoice } from "./language.ts"
import { offlineBar, watchNet } from "./net.ts"

export function openGuide(app: HTMLElement) {
  watchNet(async (offline) => {
    if (offline) await fetchTexts(spoken())
    const bar = app.querySelector(".offline-bar")
    if (!offline) return bar?.remove()
    if (!bar) offlineBar(app)("offline.reading")
  })
}
export const openMessage = (app: HTMLElement) => app.querySelector(".language")!.replaceWith(languageChoice())
