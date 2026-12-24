// The MCP endpoint: agents that have no browser tab join a drawing through here.
import type { IncomingMessage, ServerResponse } from "node:http"
import { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { BadEdit, blank, MAX_SIDE, MIN_SIDE } from "../shared/doc.ts"
import type { ToClient } from "../shared/protocol.ts"
import { STARTERS } from "../shared/starters.ts"
import { inputSchema, state, TOOLS, type Workspace } from "../shared/tools.ts"
import { toPng } from "./png.ts"
import { agentPerson, type Room, type Rooms } from "./rooms.ts"

const WHO = { agent_name: { type: "string", description: "Your name as the people in the drawing should see it, for example: Claude", maxLength: 24 } }
const WHERE = { mini: { type: "string", description: "The link of the mini, or its code such as brave-owl-x7k2mp" }, ...WHO }
const ANNOTATE = (t: { readOnly?: boolean }) => ({ readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: false })

const LIST = [
  {
    name: "create_mini", title: "Start a new mini",
    description: "Start a new mini and get its link. Give the link to the person you work with so they can watch and draw along live.",
    inputSchema: {
      type: "object" as const, additionalProperties: false,
      properties: {
        name: { type: "string", description: "Name of the mini" },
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

const json = (v: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(v, null, 1) }] })

function workspace(room: Room, name: unknown, origin: string): Workspace {
  const me = agentPerson(name)
  room.seeAgent(me)
  return {
    doc: () => room.doc, rev: () => room.rev, people: () => room.people, entries: () => room.entries,
    link: () => `${origin}/m/${room.id}`,
    fileLink: (orca) => `${origin}/api/minis/${room.id}/mini.3mf${orca ? `?orca=${orca}` : ""}`,
    async edit(ops, label) { room.edit(me, ops, label) },
    async undo() {
      const last = room.entries.findLast((e) => e.by.id === me.id && !e.undone)
      return last ? room.setUndone(me, last.id, true).label : null
    },
    waitForOthers(since, ms, signal) {
      // Something may have happened between the agent's last call and this one.
      if (room.rev > since) return Promise.resolve(true)
      return new Promise((done) => {
        const stop = (r: boolean) => { clearTimeout(timer); room.off("message", heard); signal?.removeEventListener("abort", gone); done(r) }
        const heard = (m: ToClient) => { if (m.t === "edit" && m.by.id !== me.id && m.ops.length) settle() }
        // Let a brush stroke finish instead of answering on its first pixel.
        let quiet: NodeJS.Timeout | undefined
        const settle = () => { clearTimeout(quiet); quiet = setTimeout(() => stop(true), 1000) }
        const gone = () => stop(false)
        const timer = setTimeout(() => stop(false), ms)
        room.on("message", heard)
        signal?.addEventListener("abort", gone)
      })
    },
  }
}

async function call(rooms: Rooms, origin: string, name: string, input: any, signal: AbortSignal, mayCreate: () => void): Promise<CallToolResult> {
  if (name === "create_mini") {
    const start = input.start_from ? STARTERS[input.start_from] : undefined
    if (input.start_from && !start) throw new BadEdit(`There is no example called "${input.start_from}".`)
    const side = (v: unknown, or: number) => (v == null ? or : Number.isInteger(v) && (v as number) >= MIN_SIDE && (v as number) <= MAX_SIDE ? (v as number) : (() => { throw new BadEdit(`Width and height must be ${MIN_SIDE} to ${MAX_SIDE}.`) })())
    mayCreate()
    const room = await rooms.create(start ?? blank(side(input.width, 16), side(input.height, 24)))
    const w = workspace(room, input.agent_name, origin)
    if (input.name) await w.edit([{ t: "name", name: input.name }], "Named the mini")
    return json({ mini: room.id, link: w.link(), ...state(w) })
  }
  const code = String(input.mini ?? "").match(/[a-z]+-[a-z]+-[a-z2-9]{6}/)?.[0]
  const room = code ? await rooms.get(code) : null
  if (!room) throw new BadEdit(`No mini found for "${String(input.mini ?? "").slice(0, 80)}". Check the link, or start one with create_mini.`)
  const w = workspace(room, input.agent_name, origin)
  if (name === "see_picture") return { content: [{ type: "image", data: toPng(room.doc).toString("base64"), mimeType: "image/png" }] }
  const tool = TOOLS.find((t) => t.name === name)
  if (!tool) throw new BadEdit(`There is no tool called "${name}".`)
  return json(await tool.run(w, input, signal))
}

export async function handleMcp(rooms: Rooms, origin: string, req: IncomingMessage, res: ServerResponse, body: unknown, mayCreate: () => void) {
  if (req.method !== "POST") { res.writeHead(405, { allow: "POST" }).end(); return }
  const server = new Server({ name: "gridlings", title: "Gridlings", version: "0.1.0" }, {
    capabilities: { tools: {} },
    instructions: "Gridlings turns pixel art into small 2.5D figures for FDM printers. People and agents draw on the same mini live. Given a mini link, call get_mini with it; otherwise call create_mini and share the link. Draw with draw_rows, check with see_picture, fix every problem in 'check', then call export_3mf. Pass your agent_name so people see who is drawing.",
  })
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: LIST }))
  server.setRequestHandler(CallToolRequestSchema, async (r, { signal }) => {
    try {
      return await call(rooms, origin, r.params.name, r.params.arguments ?? {}, signal, mayCreate)
    } catch (e) {
      if (!(e instanceof BadEdit)) console.error(`Tool ${r.params.name} failed:`, e)
      return { isError: true, content: [{ type: "text", text: e instanceof BadEdit ? e.message : "Something went wrong on the server." }] }
    }
  })
  // Stateless: every request stands alone, so a server restart never breaks an agent.
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on("close", () => { void transport.close(); void server.close() })
  await server.connect(transport)
  await transport.handleRequest(req, res, body)
}
