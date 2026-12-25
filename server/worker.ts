// Works out reports, pictures, files and PDFs away from the main thread, which must stay free for everyone else.
import { parentPort } from "node:worker_threads"
import type { Doc } from "../shared/doc.ts"
import { report } from "../shared/solid.ts"
import { to3mf } from "../shared/threemf.ts"
import { asPdf, type Paper } from "./papers.ts"
import { toPng } from "./png.ts"

export type Drawing = { kind: "report" | "picture" | "file"; doc: Doc; orca?: string }
export type Job = Drawing | { kind: "paper"; paper: Paper }

parentPort!.on("message", async (job: Job) => {
  // If it fails, the worker stops, and heavy.ts passes the error on.
  if (job.kind === "paper") return parentPort!.postMessage(new Uint8Array(await asPdf(job.paper)))
  const { kind, doc, orca } = job
  if (kind === "report") {
    const r = report(doc)
    // Nobody is shown more than a few loose pixels, and reports are remembered.
    parentPort!.postMessage({ ...r, loose: r.loose.slice(0, 40) })
  } else {
    const made = kind === "picture" ? toPng(doc) : to3mf(doc, orca)
    parentPort!.postMessage(made, made ? [made.buffer] : [])
  }
})
