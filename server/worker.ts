// Works out reports, pictures and files away from the main thread, which must stay free for everyone else.
import { parentPort } from "node:worker_threads"
import type { Doc } from "../shared/doc.ts"
import { report } from "../shared/solid.ts"
import { to3mf } from "../shared/threemf.ts"
import { toPng } from "./png.ts"

export type Job = { kind: "report" | "picture" | "file"; doc: Doc; orca?: string }

parentPort!.on("message", ({ kind, doc, orca }: Job) => {
  if (kind === "report") {
    const r = report(doc)
    // Nobody is shown more than a few loose pixels, and reports are remembered.
    parentPort!.postMessage({ ...r, loose: r.loose.slice(0, 40) })
  } else {
    const made = kind === "picture" ? new Uint8Array(toPng(doc)) : to3mf(doc, orca)
    parentPort!.postMessage(made, made ? [made.buffer] : [])
  }
})
