# Gridlings

Draw pixel art with other people and AI agents, live, and get a coloured 3MF for an FDM printer.
Each colour has its own height, so the drawing becomes a relief figure that plugs into a base. *Best look* lets the
colours of the outline go all the way through; behind all others, where nobody sees it, is the main outline colour. *Save filament* puts a solid plate behind them, which needs far fewer filament changes.

## Run

    pnpm install
    pnpm build
    pnpm start            # http://127.0.0.1:4747

WebMCP needs https or localhost.

## Host

The `Dockerfile` builds everything. Keep `/data` on a volume, set `PUBLIC_URL`, and run only one
copy at a time: open drawings live in memory, and two copies would overwrite each other's work. In
Coolify that means **leaving "Consistent container names" on**. `/healthz` answers when the server is up.

Every mini has [two links](#two-links): one for looking and one for drawing. Nobody needs an account. Accounts exist only
to keep minis for longer than a day and to replace a link, and only if you [set them up](#accounts-and-how-long-minis-stay).

Give it 1 GB of memory. At worst it needs six times `MAX_STORAGE_MB` on disk: the data, two snapshots
while one replaces the other, and up to three archives (which are compressed, so usually far smaller).

### Settings

| Variable | Default | |
|---|---|---|
| `PORT`, `HOST` | `4747`, `127.0.0.1` | `3000` and `0.0.0.0` in the container |
| `DATA_DIR` | `./data` | `/data` in the container |
| `PUBLIC_URL` | from the request | address of the site, for links, search engines and link previews |
| `TRUST_PROXY` | off | who the visitor is, see below |
| `CLOUDFLARE_ONLY` | off | `1` refuses requests that did not come through Cloudflare. Needs `TRUST_PROXY=cloudflare`, or everyone behind a proxy may be refused |
| `CLOUDFLARE_IPS` | built in | Cloudflare's address ranges, separated by spaces or commas |
| `MAX_STORAGE_MB` | `2048` | everything in `DATA_DIR`, in 4 KB blocks. Above it nobody can start a new mini; existing ones keep working with less history |
| `MAX_CONNECTIONS` | `1000` | open pages |
| `MAX_ROOMS` | `500` | minis in memory |
| `MAX_WAITING` | `200` | agents waiting for a change |
| `MAX_HISTORY_MB` | `128` | history of all minis in memory. Above it, minis nobody has open leave the memory first; then the longest histories lose their oldest changes |
| `MAX_UNSENT_MB` | `128` | data that slow clients have not picked up yet |
| `SERVICE_WORKER` | on | `off` takes the [service worker](#service-worker) out of all browsers |
| `BACKUP_DIR` | `/backup` | where `server/backup.ts` puts its snapshot |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | | sign-in with GitHub, see [accounts](#accounts-and-how-long-minis-stay) |
| `OPERATOR_NAME`, `OPERATOR_ADDRESS`, `OPERATOR_CONTACT` | | who runs the site, for `/privacy` and `/imprint`. `\n` starts a new line in the address |
| `ANONYMOUS_HOURS` | `24` | a mini nobody keeps is removed so long after its last change |
| `FREE_MINIS` | `20` | minis per account |
| `FREE_DAYS` | `90` | a kept mini can be changed for so long, |
| `LOCKED_DAYS` | `30` | then only be looked at and saved for so long. After that it is deleted |
| `BACKUP_DAYS` | `14` | how long your backups are kept. The privacy page says so |
| `PAYMENTS` | off | `1` puts paid plans on sale, once everything they need is set, see [paid plans](#paid-plans) |
| `SUBSCRIPTIONS` | off | `1` also sells the monthly and the yearly one. Without it only lifetime is on sale |
| `PRICE_MONTH`, `PRICE_YEAR`, `PRICE_LIFETIME` | `1`, `10`, `25` | total prices in euros, for new contracts. Set to nothing, a plan is not on sale |
| `SUMUP_API_KEY`, `SUMUP_MERCHANT_CODE` | | who gets the money. The key can do a lot in your SumUp account: keep it only here |
| `SMTP_URL`, `MAIL_FROM` | | the mailbox that sends confirmations and receipts, such as `smtps://user:password@mail.example.com` and `Gridlings <shop@example.com>` |
| `OPERATOR_EMAIL` | `MAIL_FROM` | where mail for you goes: what needs a decision, and what does not work |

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

## Two links

*Share* on the drawing page shows both:

| | | |
|---|---|---|
| **Can only look** | `/v/view-…` | For public posts. People enter a name, then see the drawing live, in 3D and how many are there, and download the file. They get no names of others, no history and no earlier versions, and nothing leads from this link to the other one |
| **Can draw** | `/m/…` | For people you trust. **Whoever has it can change everything**, also undo what others did and restore earlier versions |

- **Names:** everybody who opens a shared link enters a name first, once per browser. The server turns pages without one away.
  Whoever only looks is shown by name to the **author** alone, under the people at the top of the drawing page. Everybody else
  sees how many there are. The names are self-chosen and not checked, so they prove nothing.
- **The author** is the signed-in owner, or for a mini nobody owns the browser that started it (or has the keep link of an agent).
  The author is never asked for a name, and is called "Author" without one. Nobody else can choose that name. The server
  decides who it is, with a secret given out when the mini is started. If an agent starts a mini on a server without accounts,
  or the mini is from before there were such secrets, it has no author until somebody owns it.
- MCP agents are not asked. They go by `agent_name`, so two agents with the same name count as one.
- **Replace a link** that got into the wrong hands: only the signed-in owner of a mini can do it, in *Share*. The old link
  stops working at once, and everybody who came through it has to leave. The drawing, its history, its earlier versions
  and the other link stay. A mini nobody owns has to be put into a gallery first.
- Links of new minis end in 16 random characters. Those from before, with 6, keep working. Replace them if they were posted.
- Of the 50 pages that can have a mini open, at most 40 may be ones that only look, so those who draw always get in.
- Somebody only looking does not keep a mini that nobody owns.

## Earlier versions

The server keeps the drawing as it was right before a change, at most every 15 minutes. Of the last 24 hours all of them stay
(up to 96), then one per day for 30 days, then one per 30 days (12). So nobody can push a good version out by making
many changes. *Changes > Earlier versions* shows them. Everybody who can draw can restore one, up to 6 times in
10 minutes per mini. The drawing from before is kept as well (the last 10 of these), and restoring can be undone like any change.

They take at most 1 MB per mini, count towards `MAX_STORAGE_MB`, are in the backups, and go when the mini goes. While the
storage is full, those that exist stay, and new ones are kept only if the mini needs no more space for them.

## Accounts, and how long minis stay

**Off until you set all of these:** `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `PUBLIC_URL` (with https), `OPERATOR_NAME`,
`OPERATOR_ADDRESS` and `OPERATOR_CONTACT`. If one is missing, nobody can sign in, no mini is ever removed,
and the log says at the start which one it is.

### Set up

1. Make a backup and check that it is complete.
2. On GitHub: **Settings > Developer settings > OAuth Apps > New OAuth app**. Homepage is `PUBLIC_URL`, the
   **authorization callback URL** is `<PUBLIC_URL>/auth/github/callback`. Create a client secret.
3. Read the privacy notice and the imprint in `shared/lang/*/legal.ts`, in all four languages. The texts are drafts, not legal advice. Make them fit your site.
   `/imprint` shows your details as soon as the three `OPERATOR_` variables are set. `/privacy` leaves out everything about
   accounts until they are on. To read it as a whole before that, start the app on your computer with `node test/github.ts`, see
   the end of this page.
4. Set all six variables and start again. **From this moment removal is on:** minis from before
   stay for 24 hours, unless somebody changes them or puts them into their gallery. Whoever has the edit link of such a
   mini can do that. The log says how many there are.

### Rules

- **Nobody keeps it:** removed 24 hours after the last change. Looking at it does not count, but while somebody who can
  draw has it open, it stays. Only the browser that started it can put it into a gallery. An agent gets a separate
  `keep_link` for this from `create_mini`, to hand to its person and nobody else.
- **In a gallery:** everybody with the edit link can draw on it for 90 days, then it is read-only for 30 days, then deleted.
  An account holds 20 minis. The owner can rename, save and delete them there, and delete the account.
- **After any start, and after the database was away, nothing is removed for one hour.**
- A mini made while the database does not work gets its 24 hours once it works again. If the server is restarted before that, nothing is known about the mini, and it stays.

Of a person, the server stores a random account ID, the number of the GitHub account, when it was created,
its plan and its sign-ins. No name, email address or GitHub token, unless somebody [buys a plan](#paid-plans): then also the
email address and country they enter for it.

### Lift the limits for an account

People find their account ID on `/account`. In a terminal of the container:

    node server/plan.ts u-abcdefghjk             # show
    node server/plan.ts u-abcdefghjk unlimited   # any number of minis, for as long as they like
    node server/plan.ts u-abcdefghjk free        # back to the limits, with 30 days to save what is over

It works while the server runs. `free` takes away only what you granted: a plan somebody paid for goes on, and is shown here, too.
If a bank took a payment back, `node server/plan.ts u-abcdefghjk charged-back` ends the plan that was bought.

### Files

*Save as file* gives a `.gridlings.png`: a normal picture of the drawing that also carries the drawing itself, its colours and print
settings, without its history. *Open a file* on the start page makes a new mini from it. Neither needs an account. The gallery can
save everything as one ZIP.

The drawing is JSON in a `tEXt` chunk with the keyword `gridlings`. Programs that save the picture again, such as messengers, may
drop it, so pass on the original file. The older `.gridlings.json` files hold the same JSON and still open.

### The database

In `DATA_DIR`, next to the drawings:

| | |
|---|---|
| `gridlings.db` (and `-wal`, `-shm`) | accounts, sign-ins, who owns what, contracts, payments, and mails that were not sent yet |
| `gridlings.db.expected` | says that there must be a database. Delete it only to start over without any accounts |
| `gridlings.db.before-upgrade` | a copy made before an update changed the database |
| `<mini>.owned` | this mini belongs to somebody. It is never removed as one nobody keeps |

And for each mini. `<mini>` is the code of its first edit link, for good, also after that link was replaced:

| | |
|---|---|
| `<mini>.json` | the drawing and its history |
| `<mini>.links` | which links count, and a hash that shows who started the mini. If it is damaged, or missing after the edit link was replaced, the mini does not open until you restore this file, because an old link could work again otherwise. Never just delete it |
| `<code>.link` | leads from a link to its mini, or says that this first link was replaced. The server makes a missing one again when the mini is opened with its other link or shown in the gallery |
| `<mini>.snaps` | the earlier versions. If it cannot be read, the mini opens without them, and the log says so |
| `<mini>.snaps.damaged` | an unreadable one that was put aside. Move it away once you have looked at it |

If the database is missing, damaged or from a newer version, the server does not replace it. Drawing goes on, but nobody can
sign in, and nothing is removed or locked. The log gives the reason. Restore a backup, or start the newer version again.

## Paid plans

People in the EU can buy what [`unlimited`](#lift-the-limits-for-an-account) gives: any number of minis, for as long as the plan runs.
Everything else stays free. **Off until you set** `PAYMENTS=1`, `SUMUP_API_KEY`, `SUMUP_MERCHANT_CODE`, `SMTP_URL` and `MAIL_FROM`,
with accounts on. If one is missing, nothing is on sale and the log says at the start which one it is.

### Set up

1. Make a backup and check that it is complete. The first start with this version changes the database, and keeps a copy of how it was.
2. Read `terms.ts` and the parts about plans in `legal.ts` and `letters.ts` in each folder of `shared/lang/`, and have them checked in every language.
   They are drafts, not legal advice.
3. Create a new API key in the developer settings of your SumUp account, and a mailbox for sending. With `smtp://` the mail server must offer
   encryption, unless it runs on the same computer. For one that cannot, add `?requireTLS=false` to `SMTP_URL`.
4. Set the variables with `PAYMENTS=1` alone. Buy lifetime yourself, look at the mails, and withdraw on `/account`: SumUp must show the refund.
5. Then set `SUBSCRIPTIONS=1`.

SumUp's **sandbox** works the same with the key and merchant code of a sandbox account: no money moves, and its documentation lists cards
that are declined or ask the bank. Use a `DATA_DIR` of its own for it.

There is **no webhook to set up**. Each payment tells SumUp to report to `<PUBLIC_URL>/api/sumup`, if that is https. A report only says where to
look: the server then asks SumUp itself, and looks once a minute without any report, too.

### What the server does by itself

- **Buying:** a subscription first saves the card at SumUp and then charges it. Plans start once SumUp confirms the right amount.
- **Renewing:** on the same day of the month as the first time, at the price that was agreed. If the card is declined: again after 3, 7 and 14 days, with
  a mail each time, then the subscription ends. If SumUp cannot be reached or refuses the key, the plan goes on, and you get a mail after 3 days.
  After a long outage one period is charged, not all of them.
- **Never twice:** each charge has a fixed reference that is written down before it is sent. After a crash the server asks what became of it.
  While two servers run, only the one that started last charges.
- **Refunds:** withdrawing within 14 days gives everything back. Ending a renewed year at once gives back the days that are left. Refunds that
  do not work are tried again, and you get a mail.
  A refund that you make by hand at SumUp is seen before the server refunds anything itself.
- **Public forms:** `/cancel` and `/withdraw` work without signing in, and are linked on every page. They act if number and email address
  match. If not, or if it cannot be done by itself (a late withdrawal, lifetime, a good cause), you get a mail with what was typed: **look at it, and answer the person.**
- **Languages:** a contract is concluded in the language of the page it was ordered on. Its mails, receipts and terms stay in that language, whatever its owner
  reads the site in later. Whoever sends a public form that belongs to no contract is answered in the language of the form. You always get English.
- **Mail** waits in the database until the mail server takes it. After 30 days it is given up, and the log says how many.
- **Afterwards:** when a subscription ends, all minis start over with `FREE_DAYS`. After a withdrawal or a charge that the bank took back they do not, but nothing is
  deleted before `LOCKED_DAYS`.

Setting `PAYMENTS=0` stops sales only. Running subscriptions renew, and people can cancel, as long as the key and the mailbox stay set.
Without the key nobody is charged and their plans just go on.

The pages about plans are not for search engines, and nothing of them is stored on a device: they need a connection.

What the law makes you keep about a purchase stays in the database after an account is deleted, without the email address. The server
deletes it 8 years after the end of the year in which the contract ended.

### Going back to an earlier version

This version adds one column to the table of contracts, for their language. The version before leaves a newer database alone: it runs,
but without accounts. It does not mind the column, though. So stop the server, set the number back, and start the earlier version. Nothing is lost:

    node -e 'const { DatabaseSync } = require("node:sqlite"); new DatabaseSync(process.env.DATA_DIR + "/gridlings.db").exec("PRAGMA user_version = 2")'

Do this only if the version before had paid plans already, and only with this version's database. To go back further, restore a backup.
Starting this version again later brings the database up to date again.

### After restoring a backup

Compare the payments at SumUp since the backup with those in the database:

    node -e 'const { DatabaseSync } = require("node:sqlite"); for (const p of new DatabaseSync(process.env.DATA_DIR + "/gridlings.db", { readOnly: true }).prepare("SELECT reference, state, amount, paid_at FROM payments").iterate()) console.log(p.reference, p.state, p.amount / 100, p.paid_at && new Date(p.paid_at).toISOString())'

- A **renewal** since then is not charged again: the server finds the payment by its reference.
- A **purchase** since then is missing. SumUp shows its contract number, but not whose it is. Refund it there, or wait until
  the person writes to you, and grant `unlimited` by hand.
- A **cancellation or withdrawal** since then is forgotten. Repeat it on `/cancel` or `/withdraw` with number and address from the mails,
  before the next renewal. A refund that was made already is not made again.

### Try it

Without money, cards or real mail: `node test/try-shop.ts` starts stand-ins for GitHub, SumUp and the mail server, prints the command to start the app with,
and shows every mail. Its payment form also has a button for a card that is declined.

**With SumUp's sandbox:** `SANDBOX_SUMUP_KEY=<key> pnpm test:sandbox`, after `pnpm build`. It buys, renews, cancels and withdraws in a real browser,
with SumUp's own form and its simulated bank: also with a bank that says no, and with a declined renewal. It refuses the key of a real account.
GitHub runs it (`.github/workflows/sumup-sandbox.yml`) for changes that could matter to it, and every Monday, because SumUp can change its form
at any time. The key is the repository secret `SANDBOX_SUMUP_KEY`. Create it at SumUp > Developer settings > Sandboxes.

## Back up

`node server/backup.ts` copies `DATA_DIR` to `/backup/latest` while the server runs: minis, and SQLite
databases with SQLite's own backup. A new snapshot replaces the last one only when it is complete. If
anything goes wrong, also if the database of the accounts is missing or damaged, it keeps the last one, says why and
exits with an error. Coolify then uploads the volume.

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

What was deleted since the backup is back, too:

- **An edit or view-only link that was replaced since then works again**, and the new one does not. The owners have to replace theirs again.
- **Delete again the accounts that people deleted since then.** Keep a note of requests to delete that reach you.
- Minis nobody keeps have mostly run out by now. They are removed one hour after the start. To
  save one, change it or put it into a gallery within that hour.
- A backup from before accounts were set up holds no database. Minis then get their 24 hours again.

The tests run this script with an archive of a snapshot. Coolify's own upload and download are not part of them.

## As an app, and without a connection

Browsers offer to install Gridlings. The start page has a button for it where the browser allows that. On an iPhone or iPad:
*Share > Add to Home Screen*.

- After one visit the start page, the guides and the pages of minis open without a connection, in the language used last.
- The 12 minis opened last can be looked at and saved as files. Each has a copy in the browser: the drawing, its link, the time and
  when it will be removed. No names, no history, and nothing that leads from a view-only link to the edit link.
- Starting, changing and downloading a 3MF need a connection. A page that was open when the connection dropped goes on drawing and sends it later.
- A copy goes when the mini is no longer among the 12, or when the browser hears from the server that the mini or its link is gone.
  Until it is online again it cannot know that. The privacy notice says so.

### Service worker

`web/sw.ts` does this. It never touches `/api`, `/auth`, `/mcp`, `/live`, `/print` or 3MF files, and stores no address of a mini. Pages come
from the network first. The stored ones are for when nobody answers within 3 seconds.
A new version is stored beside the old one and takes over when no page uses the old one any more. It never reloads a page.

**If it ever does harm, set `SERVICE_WORKER=off` and start again.** Browsers then get one that deletes what was stored and removes
itself, at the next visit. Take the setting away to have it back.

**Before going back to a version from before there was a service worker,** run this one with `SERVICE_WORKER=off` for some weeks.
Those versions have no `/sw.js`, and browsers then keep the worker they have: it opens the newer app whenever the server is slow or away.

## Languages

English, German, French and Spanish. The start page and the guides have an address for each: `/`, `/de`, `/fr`, `/es`. On all
other pages the language is what somebody chose, else that of the page they came from, else what the browser prefers, else English.
Links to minis hold no language. What people write is never translated, and agents always read English.

All texts are in `shared/lang/<language>/`:

| | |
|---|---|
| `app.ts` | the app, messages of the server, lines of the history |
| `public.ts` | the start page and the guides |
| `legal.ts` | the privacy notice and the imprint |
| `shop.ts`, `terms.ts` | the pages about paid plans, and the terms |
| `letters.ts` | mails and receipts |

- **Change a text:** change it in all four. If an entry is missing or too much, `pnpm typecheck` fails. If a placeholder such as `{n}` differs, `pnpm test` fails.
- **Add a text:** put it into `en/app.ts` first, then into the others, and show it with `t("its.key")`. The server sends keys, never
  finished sentences, so everybody reads their own language.
- **Never rename a `did.` key,** nor change its English text. They are stored in the histories of minis. English lines, from agents or from
  before there were keys, are recognised by their text.
- **Words** that come back are in [the glossary](shared/lang/GLOSSARY.md).
- **Add a language:** put it into `LANGS`, `LANGUAGES` and the formats in `shared/say.ts`. `pnpm typecheck` and `pnpm test` then name
  the other places. Then run `pnpm pictures`.

## Pictures

The starters, the pictures in the guides and those for link previews are files in `web/public/pictures`, so that no page needs 3D to show
them. Make them again after you changed a starter, how a mini looks, or the drawing page:

    pnpm pictures         # about half a minute, needs the browser of Playwright

A test fails if a starter no longer looks like its picture, or the download menu no longer reads as in the guides. The app icons in `web/public` come from `icon.svg`.
`web/fonts/archivo-wide.woff2` is one cut of the variable font Archivo, width 122 and weight 830, with Latin letters only.

## Agents

- **In the browser (WebMCP):** the drawing page offers its tools to the browser's agent.
  Chrome: turn on `chrome://flags/#enable-webmcp-testing`.
- **Anywhere else (MCP):** `claude mcp add --transport http gridlings <address>/mcp`

Both use the same tools from `shared/tools.ts`. With an edit link an agent can draw. With a view-only link it can look, wait
for changes and get the file, and nobody sees it. `create_mini` and `get_mini` give `link` and `view_link`: the second one is for public posts.

**An MCP agent is known only by the name it gives.** Two that both call themselves "Claude" count as one: they are shown as one,
and `undo` of one can take back what the other did. Give them different names. People, and agents in a browser, are told apart
by a secret in their browser. Those with the same name are shown as "Anna" and "Anna (2)".

## Printing

- Everything prints lying down, without supports.
- Back side: *two halves* (relief on both sides, snapped together with spring clips), *flat drawing* or *one colour*.
- The clips bend, so they need no tuning for a printer: press them into one half until they snap in, then push the
  other half on. To take the halves apart, pry them open at the edge.
- Two spring fingers in the base grip the figure, so it stands without play.
  If the base is still too tight or loose, change *Fit gap*. It also makes the clips softer (larger) or firmer (smaller).
  The halves stay the same, so only clips and base have to be printed again.
- Bambu Studio: Next, Complete All, Confirm. OrcaSlicer: pick your printer before downloading.

### Open in a slicer

On a computer, the *Download* menu can also open the print file directly in Bambu Studio, OrcaSlicer, Creality Print, ElegooSlicer,
Snapmaker Orca, QIDI Studio and Cura. OrcaSlicer gets the file for the printer chosen in the menu, the others get the standard file.
This also works with a view-only link.
The addresses come from the slicers' source. Checked in the program itself: OrcaSlicer 2.5 on macOS opens the file. Bambu Studio 2.9 is
started by the link; the steps after that and the other slicers are not checked yet.
Whether a slicer is installed is something a browser does not tell. If nothing happens, use the normal download.

- The slicer fetches the file from a temporary link, `/print/<code>/<name>.3mf`. It works for 10 minutes, as often as needed and
  without signing in, and gives out only this file, with the drawing as it is by then. It does not contain the link of the mini,
  because slicers log such addresses, and it ends early if the owner replaces the link it was made with.
  The links are kept in memory, so a restart ends them. Their limits are in `server/limits.ts`.
- The slicer must be able to reach the site: `127.0.0.1` works only on the same computer.
- PrusaSlicer is missing because it only opens files from printables.com and thingiverse.com. Download the file for it.

## Code

| | |
|---|---|
| `shared/doc.ts` | the drawing and every possible edit, with undo |
| `shared/solid.ts` | pixels to solids, base, printability check |
| `shared/clip.ts` | the spring clips between two halves, and their sockets |
| `shared/grip.ts` | the spring fingers in the base that hold the figure |
| `shared/threemf.ts` | the 3MF file |
| `shared/picture.ts` | a mini as a PNG that can be opened again |
| `shared/tools.ts` | what agents can do |
| `shared/say.ts`, `shared/lang/` | every text in four languages, and how numbers and dates are written |
| `shared/places.ts` | the addresses of the public pages |
| `server/` | rooms, WebSocket sync, MCP endpoint, backup |
| `server/pages.ts`, `server/files.ts` | the pages as search engines and browsers get them, and sending files compressed |
| `server/words.ts` | which language a visitor reads, and old lines of the history |
| `server/links.ts` | which link opens which mini, and what it allows |
| `server/snapshots.ts` | earlier versions, and which of them stay |
| `server/limits.ts`, `server/storage.ts` | every limit, and the space on disk |
| `server/accounts.ts`, `server/database.ts` | who owns what and how long it stays, and the file it is in |
| `server/removal.ts`, `server/rooms.ts` | removing minis, and never one in use |
| `server/print-links.ts`, `web/slicers.ts` | temporary links to a print file, and the slicers that open them |
| `server/signin.ts`, `server/api.ts` | GitHub sign-in, and what the pages ask for |
| `server/settings.ts`, `server/plan.ts` | the settings for accounts, and the plan of one account |
| `server/contracts.ts`, `server/billing.ts` | what is agreed and paid, and doing it at the provider |
| `server/till.ts`, `server/sumup.ts` | what a payment provider has to do, and SumUp |
| `server/shop.ts`, `server/letters.ts`, `server/post.ts` | requests about plans, the texts of the mails, and sending them |
| `shared/plans.ts`, `shared/terms.ts` | plans, prices and days, and putting the terms together |
| `web/pricing.ts`, `web/checkout.ts`, `web/plan.ts`, `web/notices.ts` | choosing, ordering, the plan in the account, cancelling and withdrawing |
| `web/home.ts`, `web/film.ts`, `web/together.ts` | the start page, the film of how a mini is made, and the drawing in company |
| `web/sw.ts`, `web/worker.ts`, `web/net.ts`, `web/reach.ts`, `web/copies.ts` | opening without a connection, and the copies of recent minis |
| `web/install.ts`, `web/language.ts` | installing, and choosing the language |
| `web/legal.ts` | the privacy notice and the imprint |
| `scripts/pictures.ts` | makes the pictures |
| `web/studio.ts`, `web/view.ts` | the page for drawing and the one for looking |
| `web/` | everything else in the browser |

    pnpm test             # drawing, geometry, limits, print links and backup; run `pnpm build` first
    pnpm test:browser     # people, agents, accounts, languages and no connection in real browsers, after `pnpm build`
    pnpm test:sandbox     # paid plans against SumUp's sandbox, see "Try it"

`node test/try-shop.ts` lets you click through paid plans, see [above](#try-it). To try only signing in without GitHub, run the stand-in for it from the tests with `node test/github.ts 4801`. It prints the settings to use.

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md). You may run Gridlings yourself, use it, change it and pass it on, for anything that is not commercial.
Nobody else may make money with it. For a commercial use, ask the owner.
