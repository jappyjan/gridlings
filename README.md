# Gridlings

Draw pixel art with other people and AI agents, live, and get a coloured 3MF for an FDM printer.
Each colour has its own height, so the drawing becomes a relief figure that plugs into a base.

## Run

    pnpm install
    pnpm build
    pnpm start            # http://127.0.0.1:4747

WebMCP needs https or localhost.

## Host

The `Dockerfile` builds everything. Keep `/data` on a volume, set `PUBLIC_URL`, and run only one
copy at a time: open drawings live in memory, and two copies would overwrite each other's work. In
Coolify that means **leaving "Consistent container names" on**. `/healthz` answers when the server is up.

There are no accounts: whoever has the link of a mini can draw on it.

Give it 1 GB of memory. At worst it needs six times `MAX_STORAGE_MB` on disk: the data, two snapshots
while one replaces the other, and up to three archives (which are compressed, so usually far smaller).

### Settings

| Variable | Default | |
|---|---|---|
| `PORT`, `HOST` | `4747`, `127.0.0.1` | `3000` and `0.0.0.0` in the container |
| `DATA_DIR` | `./data` | `/data` in the container |
| `PUBLIC_URL` | from the request | address of the site, for links |
| `TRUST_PROXY` | off | who the visitor is, see below |
| `CLOUDFLARE_ONLY` | off | `1` refuses requests that did not come through Cloudflare. Needs `TRUST_PROXY=cloudflare`, or everyone behind a proxy may be refused |
| `CLOUDFLARE_IPS` | built in | Cloudflare's address ranges, separated by spaces or commas |
| `MAX_STORAGE_MB` | `2048` | everything in `DATA_DIR`, in 4 KB blocks. Above it nobody can start a new mini; existing ones keep working with less history |
| `MAX_CONNECTIONS` | `1000` | open pages |
| `MAX_ROOMS` | `500` | minis in memory |
| `MAX_WAITING` | `200` | agents waiting for a change |
| `MAX_HISTORY_MB` | `128` | history of all minis in memory. Above it, minis nobody has open leave the memory first; then the longest histories lose their oldest changes |
| `MAX_UNSENT_MB` | `128` | data that slow clients have not picked up yet |
| `BACKUP_DIR` | `/backup` | where `server/backup.ts` puts its snapshot |

The defaults fit into 1 GB together. The limits per mini and per visitor are in `server/limits.ts`.

`TRUST_PROXY` decides which address limits count by:

- **not set, or `0`:** the address that connects. Right without a proxy.
- **`1`:** the last entry of `X-Forwarded-For`. Right behind one proxy, such as Coolify's Traefik.
- **`cloudflare`:** the same, but if that entry is one of Cloudflare's addresses, the visitor is in
  `CF-Connecting-IP`. Right behind Traefik with and without Cloudflare in front. The proxy must drop
  an `X-Forwarded-For` sent by visitors, as Traefik does unless told otherwise.

Too many requests get an answer that names the address: check there that it is your own.

### What the server cannot do itself

It limits what one visitor can use up. Large floods of traffic from many addresses have to be stopped
before they arrive: see [Cloudflare's free plan in front of it](docs/cloudflare.md). The host has to
provide disk space and updates.

## Back up

`node server/backup.ts` copies `DATA_DIR` to `/backup/latest` while the server runs: minis, and SQLite
databases with SQLite's own backup. A new snapshot replaces the last one only when it is complete. If
anything goes wrong it keeps the last one, says why and exits with an error. Coolify then uploads the volume.

Set up once in Coolify, in the application:

1. **Configuration > Persistent Storage > Add > Volume Mount**, destination path `/backup`. Redeploy.
2. **Scheduled Tasks > Add:** command `node server/backup.ts`, frequency `0 2 * * *`, timeout `3600`. Run it
   once and look for "Snapshot complete".
3. **Backups > Storage backups > Add:** the volume at `/backup`, frequency `0 3 * * *`. Under **S3**, choose the
   storage and enable it. Under **Retention**, keep 2 backups locally and 14 on S3. Leave **Archive behavior** on
   "Keep containers running": the snapshot does not change meanwhile.
4. **Notifications:** turn on failed scheduled tasks and failed backups, and send a test. Without this nobody
   notices when backups stop. Coolify skips the task without a message while the application is not
   running, and [turns a task off](https://coolify.io/docs/core/notifications/events) that failed ten times in a row over more
   than a day. Turn it on again once the cause is gone.

Snapshots do not count towards `MAX_STORAGE_MB`.

### Restore

Coolify has no button for it. Try this once before you need it.

1. In Coolify, download the archive from the backup's list (or take it from the S3 storage) and stop the application.
2. Copy the archive to the server as `backup.tar.gz`, into an empty folder with enough space, and go there.
3. Find the name of the volume mounted at `/data` with `docker volume ls`, then run:

   ```sh
   VOLUME=name-of-the-data-volume
   docker run --rm -v "$VOLUME":/data -v "$PWD":/work alpine sh -euc '
     test ! -e /work/data-before-restore.tar.gz || { echo "data-before-restore.tar.gz is already here. Move it away first."; exit 1; }
     mkdir /tmp/r && tar -xzf /work/backup.tar.gz -C /tmp/r
     found=$(find /tmp/r -path "*/latest/snapshot.json")
     test -n "$found" || { echo "This archive holds no snapshot. Nothing was changed."; exit 1; }
     snapshot=$(dirname "$found")
     test -d "$snapshot/data"
     tar -czf /work/data-before-restore.tar.gz -C /data .
     find /data -mindepth 1 -delete
     cp -a "$snapshot/data/." /data/ && chown -R 1000:1000 /data
     cat "$snapshot/snapshot.json"'
   ```

   It keeps the present data in `data-before-restore.tar.gz`, puts the snapshot in its place and shows when it was made.
4. Start the application, open a mini you know and draw a pixel.

The tests run this script with an archive of a snapshot. Coolify's own upload and download are not part of them.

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
| `server/` | rooms, WebSocket sync, MCP endpoint, backup |
| `server/limits.ts`, `server/storage.ts` | every limit, and the space on disk |
| `web/` | the page |

    pnpm test             # drawing, geometry, limits and backup; run `pnpm build` first
    pnpm test:browser     # two people and two agents in real browsers, after `pnpm build`
