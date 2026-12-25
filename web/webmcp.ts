// Offers the drawing tools to an agent in the browser through WebMCP.
//
// The API is still moving. Chrome's origin trial has document.modelContext (earlier builds:
// navigator.modelContext); the W3C draft of December 2026 has window.toolManager.
import { BadEdit } from "../shared/doc.ts"
import { english } from "../shared/say.ts"
import { inputSchema, runTool, TOOLS, type Tool, type Workspace } from "../shared/tools.ts"
import { fetchTexts } from "./language.ts"
import type { Live } from "./live.ts"

export const BROWSER_AGENT = "Browser agent"

function workspace(live: Live, id: string): Workspace {
  const origin = location.origin
  return {
    doc: () => live.doc, rev: () => live.rev, people: () => live.people, entries: () => live.entries,
    links: () => (live.looks ? { view: `${origin}/v/${id}` } : { edit: `${origin}/m/${id}`, ...(live.viewLink && { view: `${origin}/v/${live.viewLink}` }) }),
    fileLink: (orca) => `${origin}/api/minis/${id}/mini.3mf${orca ? `?orca=${orca}` : ""}`,
    life: () => live.life,
    edit(ops, label) {
      const sent = live.edit(ops, label, { agent: BROWSER_AGENT })
      if (live.online) return sent
      sent.catch(() => {}) // the page shows it, should the server refuse it later
      return Promise.resolve()
    },
    warning: () => (live.looks ? undefined : !live.online ? "This page is offline. What you draw is sent when it is connected again. Tell the person you work with to keep the page open."
      : live.unsaved ? "The server cannot store the drawing right now. Your work is kept in memory and stored as soon as possible. Tell the person you work with to keep the page open." : undefined),
    async undo() {
      const last = live.entries.findLast((e) => e.by.id === live.agentId && !e.undone)
      if (!last) return null
      await live.setUndone(last, true, BROWSER_AGENT)
      return last.label
    },
    waitForOthers(since, ms, signal) {
      if (live.rev > since) return Promise.resolve(true)
      return new Promise((done) => {
        let quiet = 0
        const stop = (r: boolean) => { clearTimeout(timer); clearTimeout(quiet); off(); offRemoved(); signal?.removeEventListener("abort", gone); done(r) }
        const gone = () => stop(false)
        const timer = window.setTimeout(() => stop(false), ms)
        const off = live.on("entries", () => {
          if (live.rev <= since) return
          clearTimeout(quiet)
          quiet = window.setTimeout(() => stop(true), 1000)
        })
        const offRemoved = live.on("removed", gone)
        signal?.addEventListener("abort", gone)
      })
    },
  }
}

/** Returns how many tools an agent can now use; 0 where the browser has no WebMCP. */
export async function offerTools(live: Live, id: string): Promise<number> {
  const w = workspace(live, id), any = globalThis as any
  const run = (t: Tool) => async (input: unknown, options?: { signal?: AbortSignal }) => {
    // Agents are answered in English in every language, and most pages never need these texts.
    try { await fetchTexts("en") } catch { return { error: "This page cannot answer without a connection. Try again once it is connected." } }
    if (!live.looks) live.agentHere(BROWSER_AGENT)
    // Some builds still hand the arguments over as a JSON string.
    const args = typeof input === "string" ? JSON.parse(input || "{}") : (input ?? {})
    try {
      const result = live.removed ? null : await runTool(t, w, args, options?.signal)
      return live.removed ? { error: english(live.removed) } : result
    } catch (e) {
      if (e instanceof BadEdit) return { error: e.message }
      throw e
    }
  }
  const context = any.document.modelContext ?? any.navigator.modelContext
  const register: ((t: Tool) => unknown) | null =
    typeof context?.registerTool === "function"
      ? (t) => context.registerTool({
          name: t.name, title: t.title, description: t.description, inputSchema: inputSchema(t), execute: run(t),
          annotations: { readOnlyHint: !!t.readOnly, untrustedContentHint: true },
        })
      : typeof any.toolManager?.registerTool === "function"
        ? (t) => any.toolManager.registerTool({
            name: t.name, execute: run(t),
            naturalLanguageProperties: {
              title: t.title, description: t.description, inputSchema: inputSchema(t), outputSchema: { type: "object" },
              annotations: { effectHint: t.readOnly ? "none" : "modifies", outputTrustHint: "untrusted" },
            },
          })
        : null
  if (!register) return 0
  let ok = 0
  for (const t of TOOLS.filter((t) => t.readOnly || !live.looks)) {
    try { await register(t); ok++ } catch (e) { console.warn(`WebMCP: could not offer ${t.name}`, e) }
  }
  return ok
}
