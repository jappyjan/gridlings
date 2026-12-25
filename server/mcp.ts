// The MCP endpoint: agents that have no browser tab join a drawing through here.
import type { IncomingMessage, ServerResponse } from "node:http"
import { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { BadEdit, because, blank, MAX_SIDE, MIN_SIDE } from "../shared/doc.ts"
import type { ToClient, ToViewer } from "../shared/protocol.ts"
import { gone } from "./accounts.ts"
import { STARTERS } from "../shared/starters.ts"
import { english } from "../shared/say.ts"
import { check, inputSchema, links, runTool, state, staying, TOOLS, type Workspace } from "../shared/tools.ts"
import type { Heavy } from "./heavy.ts"
import { complain, creations, LIMITS, lookups, mayUseName, tooMany, tooManyMinis, traffic, waiting, watching, work } from "./limits.ts"
import { codeIn, replaced, viewOnly, type Role } from "./links.ts"
import { agentPerson, tooManyNames, type Room, type Rooms } from "./rooms.ts"

const WHO = { agent_name: { type: "string", description: "Your name as the people in the drawing should see it, for example: Claude. Up to 24 characters are shown.", maxLength: 100 } }
const WHERE = { mini: { type: "string", description: "The link of the mini, or its code such as brave-owl-x7k2mp9q4rwtc3hn. With a view-only link (/v/…) you can look and export, but not draw.", maxLength: 300 }, ...WHO }
const ANNOTATE = (t: { readOnly?: boolean }) => ({ readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: false })

const LIST = [
  {
    name: "create_mini", title: "Start a new mini",
    description: "Start a new mini and get its links. Give link to the person you work with so they can watch and draw along live: whoever has it can change everything. For public posts, use view_link, which only shows the mini. If the answer has a keep_link, the mini is removed after a while unless a person keeps it: tell your own person when, and give keep_link to them alone. Whoever has it can put the mini into their own gallery, so never post it where others can see it.",
    inputSchema: {
      type: "object" as const, additionalProperties: false,
      properties: {
        name: { type: "string", description: "Name of the mini", maxLength: 200 },
        width: { type: "integer", minimum: MIN_SIDE, maximum: MAX_SIDE, default: 16 },
        height: { type: "integer", minimum: MIN_SIDE, maximum: MAX_SIDE, default: 24 },
        start_from: { type: "string", enum: Object.keys(STARTERS), description: "Start from a finished example instead of an empty canvas" },
        ...WHO,
      },
    },
    annotations: ANNOTATE({}),
  },
  {
    name: "see_picture", title: "See the mini as a picture",
    description: "Get a picture of the mini from the front, with raised colours shaded. Use it to judge how the drawing looks.",
    inputSchema: { type: "object" as const, additionalProperties: false, properties: WHERE, required: ["mini"] },
    annotations: ANNOTATE({ readOnly: true }),
  },
  ...TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: inputSchema(t, WHERE, ["mini"]), annotations: ANNOTATE(t) })),
]

/** What a message costs from the visitor's budget. Anything not listed costs 1. */
const COST: Record<string, number> = { create_mini: 2, see_picture: 2, get_mini: 2, draw_rows: 2, draw_shapes: 2, set_colors: 2, set_mini: 2, undo: 2, export_3mf: 2 }
const toolOf = (m: any): string | undefined => (m?.method === "tools/call" && typeof m.params?.name === "string" ? m.params.name : undefined)
const costOf = (m: unknown) => { const t = toolOf(m); return t && Object.hasOwn(COST, t) ? COST[t]! : 1 }

const json = (v: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(v, null, 1) }] })

type Asker = { rooms: Rooms; heavy: Heavy; who: string; origin: string }

/** Whoever only looks stays unseen: nobody is told their name. */
function workspace({ heavy, who, origin }: Asker, room: Room, role: Role, name: unknown): Workspace {
  const draws = role === "edit", me = draws ? room.letIn(who, agentPerson(name)) : null, mine = room.links[role]
  /** Only while the link counts with which it was asked for */
  const may = () => {
    if (!me) throw viewOnly()
    if (room.links.edit !== mine) throw replaced()
    return me
  }
  /** Everyone in the room gets the change, so it counts by how much is sent. */
  const change = <T>(f: () => T): T => {
    if (traffic.left(who) <= 0) throw because(tooMany(who))
    const before = room.sent
    try { return f() } finally { traffic.spend(who, room.sent - before) }
  }
  return {
    doc: () => room.doc, rev: () => room.rev, people: () => (draws ? room.people : []), entries: () => (draws ? room.entries : []),
    // Both only as they were when this was asked for: a new edit link is not for whoever had the old one.
    links: () => ({ ...(draws && { edit: `${origin}/m/${mine}` }), ...(room.links.view && (draws || room.links.view === mine) && { view: `${origin}/v/${room.links.view}` }) }),
    life: () => (draws ? room.life : null),
    fileLink: (orca) => `${origin}/api/minis/${mine}/mini.3mf${orca ? `?orca=${orca}` : ""}`,
    report: (d) => heavy.report(who, d),
    warning: () => (draws && room.unsaved ? "The server cannot store the drawing right now. Your work is kept in memory and stored as soon as possible. Tell the people you work with." : undefined),
    async edit(ops, label) { change(() => room.edit(may(), ops, label)) },
    async undo() {
      const me = may(), last = room.entries.findLast((e) => e.by.id === me.id && !e.undone)
      return last ? (change(() => room.setUndone(me, last.id, true))?.label ?? null) : null
    },
    waitForOthers(since, ms, signal) {
      // Something may have happened between the agent's last call and this one.
      if (room.rev > since) return Promise.resolve(true)
      const release = waiting.take(who)
      if (release === "visitor") throw because(`Your address (${who}) is already waiting for changes ${LIMITS.visitorWaiting} times. Finish one of those first.`)
      if (release === "total") throw because("Too many agents are waiting at the moment. Try again in a minute, or call get_mini instead.")
      const seat = draws ? () => {} : watching.take(who)
      if (typeof seat === "string") { release(); throw because("Too many agents are waiting at the moment. Try again in a minute, or call get_mini instead.") }
      return new Promise((done, fail) => {
        const stop = (r: boolean) => { release(); seat(); clearTimeout(timer); clearTimeout(quiet); room.off("message", heard); room.off("view", heard); room.off("replaced", moved); signal?.removeEventListener("abort", left); if (room.gone) fail(gone(room.gone)); else if (room.links[role] !== mine) fail(replaced()); else done(r) }
        const heard = (m: ToClient | ToViewer) => { if (m.t === "removed") stop(false); else if ((m.t === "change" || (m.t === "edit" && m.by.id !== me?.id)) && m.ops.length) settle() }
        const moved = () => { if (room.links[role] !== mine) stop(false) }
        // Let a brush stroke finish instead of answering on its first pixel.
        let quiet: NodeJS.Timeout | undefined
        const settle = () => { clearTimeout(quiet); quiet = setTimeout(() => stop(true), 1000) }
        const left = () => stop(false)
        const timer = setTimeout(() => stop(false), ms)
        if (draws) room.on("message", heard)
        else room.on("view", heard)
        room.on("replaced", moved)
        signal?.addEventListener("abort", left)
        if (signal?.aborted) left()
      })
    },
  }
}

let line: Promise<unknown> = Promise.resolve()
/** Tool calls line up and let other requests go first, so a batch never holds up the server. */
const turn = () => (line = line.then(() => new Promise((go) => setImmediate(go))))

async function call(asker: Asker, name: string, input: any, signal: AbortSignal): Promise<CallToolResult> {
  const { rooms, heavy, who } = asker, offered = LIST.find((t) => t.name === name)
  if (!offered) throw because(`There is no such tool. Use one of: ${LIST.map((t) => t.name).join(", ")}.`)
  check(offered.inputSchema, input)
  await turn()
  if (name === "create_mini") {
    await rooms.mayCreate()
    // Everything that can be refused comes first, or a mini would stay behind that nobody has the link of.
    if (!mayUseName(who, agentPerson(input.agent_name).id)) throw tooManyNames(who)
    if (traffic.left(who) <= 0) throw because(tooMany(who))
    if (!creations.take(who)) throw tooManyMinis(who)
    const { room, keep } = await rooms.createFor(input.start_from ? STARTERS[input.start_from]! : blank(input.width ?? 16, input.height ?? 24))
    const w = workspace(asker, room, "edit", input.agent_name)
    if (input.name) await w.edit([{ t: "name", name: input.name }], "Named the mini")
    return json({
      mini: room.links.edit, ...links(w),
      ...(keep && { keep_link: `${w.links().edit}#keep=${keep}`, keep_link_note: "Only for the person you work with. It lets them put this mini into their gallery. Never share it with anyone else; to invite people, use link, and to only show it, view_link." }),
      ...staying(w), ...(await state(w)),
    })
  }
  const code = codeIn(input.mini)
  const found = await lookups.find(who, async () => (code ? rooms.enter(code) : null))
  if (!found) throw because("No mini found under that link. Check it, or start one with create_mini.")
  const { room, role } = found
  if (role === "view" && !offered.annotations.readOnlyHint) throw viewOnly()
  const w = workspace(asker, room, role, input.agent_name)
  if (name === "see_picture") {
    const data = Buffer.from(await heavy.picture(who, room.doc)).toString("base64"), warning = w.warning?.()
    return { content: [{ type: "image", data, mimeType: "image/png" }, ...(warning ? [{ type: "text" as const, text: warning }] : [])] }
  }
  return json(await runTool(TOOLS.find((t) => t.name === name)!, w, input, signal))
}

/** Looks at the messages as a whole before any of them runs. Returns what is wrong. */
export function refuseMessages(who: string, body: unknown): { status: number; error: string } | null {
  const messages = Array.isArray(body) ? body : [body]
  if (messages.length > LIMITS.batch) return { status: 400, error: `At most ${LIMITS.batch} messages fit in one request.` }
  // The answers are matched by id. With an id used twice, one of them would never come.
  const ids = messages.map((m) => m?.id).filter((id) => id != null)
  if (new Set(ids).size < ids.length) return { status: 400, error: "Every message in a request needs its own id." }
  // One was taken before the request was read.
  const cost = messages.reduce<number>((n, m) => n + costOf(m), 0) - 1
  if (cost > 0 && !work.take(who, cost)) return { status: 429, error: english(tooMany(who)) }
  if (lookups.blocked(who) && messages.some((m) => { const t = toolOf(m); return t && t !== "create_mini" })) return { status: 429, error: english(lookups.tooMany(who)) }
  return null
}

export async function handleMcp(asker: Asker, req: IncomingMessage, res: ServerResponse, body: unknown) {
  const server = new Server({ name: "gridlings", title: "Gridlings", version: "0.1.0" }, {
    capabilities: { tools: {} },
    instructions: "Gridlings turns pixel art into small 2.5D figures for FDM printers. People and agents draw on the same mini live. Given a mini link, call get_mini with it; otherwise call create_mini and share the link with the people who should draw. For public posts use view_link: it only shows the mini. Draw with draw_rows, check with see_picture, fix every problem in 'check', then call export_3mf. A new mini may be removed after a while: tell your person what 'staying' says and give keep_link only to them. Pass your agent_name so people see who is drawing.",
  })
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: LIST }))
  server.setRequestHandler(CallToolRequestSchema, async (r, { signal }) => {
    try {
      return await call(asker, r.params.name, r.params.arguments ?? {}, signal)
    } catch (e) {
      if (!(e instanceof BadEdit)) complain("tool", `Tool ${r.params.name.slice(0, 40)} failed:`, e)
      return { isError: true, content: [{ type: "text", text: e instanceof BadEdit ? e.message : "The server has a problem. Try again in a few minutes." }] }
    }
  })
  // Stateless: every request stands alone, so a server restart never breaks an agent.
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on("close", () => { void transport.close(); void server.close() })
  await server.connect(transport)
  await transport.handleRequest(req, res, body)
}
