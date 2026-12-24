# Gridlings

Draw pixel art with other people and AI agents, live, and get a coloured 3MF for an FDM printer.
Each colour has its own height, so the drawing becomes a relief figure that plugs into a base.

## Run

    pnpm install
    pnpm build
    pnpm start            # http://127.0.0.1:4747

`PORT`, `HOST`, `DATA_DIR` (default `./data`) and `PUBLIC_URL` can be set in the environment.
WebMCP needs https or localhost.

## Host

The `Dockerfile` builds everything. Keep `/data` on a volume, set `PUBLIC_URL`, and run only one
copy at a time: open drawings live in memory. Behind a reverse proxy set `TRUST_PROXY=1`, so limits
count per visitor (`server/limits.ts`). `/healthz` answers when the server is up.

There are no accounts: whoever has the link of a mini can draw on it.

## Agents

- **In the browser (WebMCP):** the drawing page offers its tools to the browser's agent.
  Chrome: turn on `chrome://flags/#enable-webmcp-testing`.
- **Anywhere else (MCP):** `claude mcp add --transport http gridlings <address>/mcp`

Both use the same tools from `shared/tools.ts`.

## Printing

- Everything prints lying down, without supports.
- Back side: *two halves* (relief on both sides, joined with pegs), *flat drawing* or *one colour*.
- If pegs or base are too tight or loose, change *Fit gap*.
- Bambu Studio: Next, Complete All, Confirm. OrcaSlicer: pick your printer before downloading.

## Code

| | |
|---|---|
| `shared/doc.ts` | the drawing and every possible edit, with undo |
| `shared/solid.ts` | pixels to solids, pegs, base, printability check |
| `shared/threemf.ts` | the 3MF file |
| `shared/tools.ts` | what agents can do |
| `server/` | rooms, WebSocket sync, MCP endpoint |
| `web/` | the page |

    pnpm test             # drawing and geometry
    pnpm test:browser     # two people and two agents in real browsers
