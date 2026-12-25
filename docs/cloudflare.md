# Cloudflare's free plan in front of Gridlings

It absorbs floods of traffic that would never fit through the server's own line. Checked against
Cloudflare's documentation on 2026-12-24. Buttons move; the names of the features usually stay.

## Choose the address first

- The free plan takes over the DNS of a **whole domain**: its nameservers move to Cloudflare, with
  [every other record](https://developers.cloudflare.com/dns/zone-setups/) of that domain.
- The free certificate covers the domain and
  [one level below it](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/limitations/):
  `gridlings.example.com` works, `gridlings.apps.example.com` does not.

So use a domain of its own for Gridlings, or a name one level below a domain you are ready to move.
A new address changes this:

- Set `PUBLIC_URL` to it, and the domain in Coolify.
- Keep the old address and redirect it, path included, so that shared links go on working. Agents that
  were connected to the old `/mcp` should be connected again under the new address.
- "Your recent minis" and the name people chose are stored in the browser for the old address. They start empty.
  With them go the secrets for keeping minis: whoever started one should put it into a gallery before.
- If sign-in is set up, change the callback URL of the OAuth app on GitHub to the new address. Everybody has to sign in again.

## Order of steps

Nothing breaks on the way if you keep to it.

1. In Coolify, set `TRUST_PROXY=cloudflare` and redeploy. It is right without Cloudflare too.
2. Add the domain to Cloudflare. Check that all records were copied. Keep the record for Gridlings on "DNS only".
3. Change the nameservers. Once the domain is active, open the site: it works as before, still without Cloudflare.
4. Set up everything under *Settings* below.
5. Wait until Cloudflare's own certificate for the name is active, under *SSL/TLS > Edge Certificates*. It
   [takes from 15 minutes to 24 hours](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/enable-universal-ssl/).
   Before that, visitors would get a certificate error.
6. Turn the record for Gridlings to "Proxied".
7. Check, as under *Check* below.
8. Only then set `CLOUDFLARE_ONLY=1` and redeploy. From now on, requests that go around Cloudflare get a 403.
   The container's own health check still works.

To go back: remove `CLOUDFLARE_ONLY` first, then set the record to "DNS only".

## Settings

- **SSL/TLS: Full (strict).** The server needs a valid certificate for the name, which Coolify gets from Let's
  Encrypt. Cloudflare's documentation does not say whether every way of renewing it works through the proxy, so look
  at its expiry date once after two to three months. If it was not renewed, install a
  [Cloudflare Origin CA certificate](https://developers.cloudflare.com/ssl/origin-configuration/origin-ca/) instead.
- **Network: WebSockets on.** Drawing live needs them. Cloudflare
  [cuts connections](https://developers.cloudflare.com/network/websockets/) now and then when it updates its
  servers. The page reconnects by itself and sends what was drawn meanwhile.
- **Network: Pseudo IPv4 off** (the default). "Overwrite Headers" would hide visitors' IPv6 addresses.
- **Caching: leave it as it is.** Scripts and styles are cached,
  [pages and JSON are not](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/). Do not add a
  "cache everything" rule: minis would get stuck in an old state.
- **Rate limiting:** the free plan has [one rule](https://developers.cloudflare.com/waf/rate-limiting-rules/), counted by
  address over 10 seconds and blocking for 10 seconds. Match URI path starts with `/`, 200 requests, block. It is only for
  floods; the server has the finer limits. It counts the opening of a WebSocket, not the messages in it.
- **Turn off, because they change the page or stop agents:**
  - *Bot Fight Mode*. It may challenge agents on `/mcp` and slicers on `/print/`, and the free plan
    [cannot make exceptions](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/).
  - blocking of AI bots (now "AI Crawler and Agent access policies"): set *Agent* to allow, they are guests here.
  - *Rocket Loader*, and the automatic setup of *Web Analytics*: the page's security policy does not allow their scripts.
- **Keep agents on `/mcp` and slicers on `/print/` working:** *Browser Integrity Check* is on by default and may refuse
  clients that are not browsers. Add a custom rule: URI path equals `/mcp` or starts with `/print/`, action "Skip", Browser
  Integrity Check. Do not use "Under Attack" mode for longer than an attack lasts: it stops all agents, and slicers cannot
  fetch files.

An agent waits at most 50 seconds for a change, well within Cloudflare's 125 seconds for an answer.

## Check

- Open a mini on two devices and draw. Both see it at once.
- Connect an agent to `https://<address>/mcp` and let it read a mini.
- Open a mini in a slicer from the *Download* menu. The slicer loads it.
- See which address the server counts by. This asks for more new minis than it allows and prints the refusal; up
  to 30 empty minis stay behind, and you cannot start another one for a few minutes:

  ```sh
  for i in $(seq 31); do curl -s -X POST -d '{}' https://<address>/api/minis; echo; done | tail -1
  ```

  It must name your own address (compare with `curl https://cloudflare.com/cdn-cgi/trace`), for IPv6 its first half. If it names one of
  [Cloudflare's](https://www.cloudflare.com/ips), `TRUST_PROXY` is not `cloudflare` or the ranges are out of date.
- After `CLOUDFLARE_ONLY=1`: `curl -k --resolve <address>:443:<server's own address> https://<address>/` answers 403.

## What remains

- Cloudflare's ranges come with Gridlings and change rarely. If they do, new ones are refused with `CLOUDFLARE_ONLY` and
  share one limit without it. Put the full list into `CLOUDFLARE_IPS` until an update has them.
- `CLOUDFLARE_ONLY` refuses requests, but they still reach the server. It is shared with other sites, so there is no
  firewall for the whole machine here.
- Another Cloudflare customer can send traffic to the server through Cloudflare. That skips your rules at
  Cloudflare, not the server's own limits.
- Links in old messages and DNS history still show the server's own address.
