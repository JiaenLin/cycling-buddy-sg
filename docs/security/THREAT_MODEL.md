# Threat model and data-flow review

Last reviewed: 2026-07-18. Added 2026-12-01 for cbsg-v50, pending owner sign-off: the community
feedback Worker section, the shared-origin storage row, and the weekly-active GoatCounter events.
Review this document for every Tier 3 change and after any new app, account, sync, cloud,
wearable, sensor, or outdoor-platform capability is proposed.

## Assets and privacy promises

- Availability and integrity of the application shell, routing graph and public geospatial data.
- Correct avoidance of expressways and honest warnings when a route uses roads or closures.
- Browser geolocation, current ride trace and exported GPX. These remain on the device and are not
  sent to Cycling Buddy SG, its feedback Worker, or GoatCounter.
- Community feedback that a rider deliberately submits on `feedback.html`: a drawn path or dropped
  pin, a free-text note, an optional rating and display name, and per-device votes. This is the only
  user content that leaves the device, and it is held by the feedback Worker described below.
- The moderation key (`ADMIN_KEY`), which can read, publish and delete every submission.
- Service-worker update integrity: an installed cyclist must not receive a mixed-version shell or
  be reloaded unexpectedly during a ride.
- Source, licence and attribution integrity for public datasets and vendored code.

## Data flow and trust boundaries

```text
GitHub repository --reviewed immutable commit--> GitHub Pages / production branch
        |                                             |
        |                                             v
        +--> GitHub Actions checks              Browser + service worker
                                                      |
        +-------------------+--------------------+----+-----------------------------+
        |                   |                    |                                  |
        v                   v                    v                                  v
 OpenFreeMap tiles   data.gov.sg forecast   GoatCounter page count     Feedback Worker (Cloudflare)
 viewed tile area    generic islandwide API + fixed event names;       feedback.html only: drawn
                                            no ride trace, location    path/pin, note, handle,
                                            or identifier              rating, vote device token
                                                                                 |
                                                                                 v
                                     owner: curl + Authorization: Bearer --> D1 database (cbsg-feedback)

Browser geolocation --> in-memory map/route/recording --> local GPX download
                        (never sent to the Worker or any other server)
                        (ride in progress also kept in on-device localStorage
                         for crash-resume, removed when the ride stops)
```

On the legacy address, production and preview are served from one shared origin,
`https://jiaenlin.github.io`, along with every other GitHub Pages site of the account. localStorage,
CacheStorage and permissions such as geolocation are origin-wide. Channels avoid collisions by naming
only: per-channel cache names and a `preview:` key prefix. From cbsg-v57 production is
`https://cyclingbuddysg.com` and preview `https://preview.cyclingbuddysg.com`: separate origins, so
real isolation. See `docs/operations/RELEASE_CHANNELS.md`.

Domain move handoff (`handoff.js`, the receiver in `index.html`; `docs/operations/DOMAIN_MOVE.md`).
Saved places and a few settings travel from the old origin to the new one in the URL fragment, which
is never sent to a server, a Referer or GoatCounter, and is removed from the address bar on arrival.
Anyone can craft such a link, so the receiver treats it as untrusted input: a strict whitelist of keys
and value shapes (no markup characters in names; theme, vote code, week labels by pattern), a size
limit, merge-only writes (existing entries win; settings only when absent; nothing deleted), and no
code path that renders the values as HTML. The worst a crafted link can do is add up to the free
saved/recent slots with odd names and fill settings a rider never set. The kill switch is
`handoff.json` on the new origin, fetched live (never from a service-worker cache) with a 3 s
timeout; crawlers and automated browsers never hand off.

Map tile requests necessarily reveal the viewed tile area to OpenFreeMap. The live forecast request
is the same generic islandwide request for every user; the nearest zone is selected locally. A GPX
is generated as a local download. The app has no login, advertising SDK, or background location
upload, and browser geolocation is never transmitted. Its one ingestion API and database is the
community feedback Worker, which receives only what a rider deliberately draws and types on the
feedback page and publishes nothing until the owner approves it.

GoatCounter receives page views plus a fixed list of event names, enumerated in
`release/health-privacy.json` (`productAnalytics.events`) and defined in
[docs/data/METRICS.md](../data/METRICS.md). The weekly-active and retention events (`active-week`,
`first-active`, `retained-w4`) are decided on the device from two ISO-week strings kept in
localStorage; no device identifier is created, and the stored weeks are never transmitted. Preview
shares production's origin, so its events carry a `preview/` prefix and use a separate storage key.

## Primary threats and controls

| Threat | Impact | Existing control | Required delta for future platform work |
|---|---|---|---|
| Compromised commit or workflow | Malicious app/data release | PR-only main, required checks, no bypass, exact-SHA preview/production, pinned actions | Signed mobile artifacts, protected app-store credentials and two-person production approval |
| Compromised dependency/vendor file | Script execution in browser | No runtime package manager, local vendor hashes, dependency review, CodeQL, Dependabot | SBOM and signature/provenance verification for native packages |
| Malicious/unescaped dataset text | Stored XSS in popups | Curated schemas, `esc()` before HTML interpolation, deterministic validation | Treat remote platform content as hostile and require schema plus output encoding at every surface |
| Mixed/stale service-worker shell | Broken/offline client or update loop | Versioned complete precache revalidated with the server (`no-cache`), optional map data warmed best-effort into the same versioned cache, no automatic waiting-worker activation, exact asset manifest, recovery drill | Versioned API/data migrations and backward compatibility across supported app releases |
| Route safety regression | Cyclist directed onto unsafe/inaccessible route | Expressway exclusion, fixed route fixtures, road warning, closure layers, Tier 3 gate | Independent routing-core package, route-contract corpus and field validation |
| Location/ride disclosure | Physical privacy and safety harm | Local-only processing and export, synthetic monitoring, no identifiers; the feedback Worker receives only deliberately drawn geometry, never device location | Explicit opt-in, minimisation, encryption, deletion/export controls and DPIA before any sync feature |
| Analytics drift into tracking | An identifier, location or free text leaks to GoatCounter | Event name only, no referrer; fixed list in `release/health-privacy.json` pinned to the code by a unit test; `metrics.js` is Tier 3 | Any new event or payload field needs a privacy review and a contract update first |
| Third-party outage | Map/weather degradation | Offline shell/data, synthetic monitoring, weather fail-closed behaviour | Provider abstraction, documented degraded modes and multi-provider strategy where justified |
| Shared GitHub Pages origin | Preview, or any other Pages site of the account, can read and overwrite production localStorage (including a ride in progress) and CacheStorage, and inherits the geolocation grant | Both channels run the same reviewed SHA. Per-channel cache names and the `preview:` key prefix prevent accidental collisions but are not a security boundary. Nothing secret is stored client-side | Move preview (or production) to its own origin before storing any account, token, synced data or other secret in the browser |
| Denial of storage through tile cache | Offline failure/device pressure | 800-entry tile cap and versioned cache cleanup | Quotas per platform adapter and storage-pressure telemetry that contains no user content |
| Feedback spam or flooding | Moderation queue flooded; D1 free-tier quota exhausted | Per-network and global rate limits, 32 KiB body cap, strict schema, moderation before publish (see below) | Challenge (e.g. Turnstile) if the global cap is reached repeatedly |
| Abusive or personal content in feedback | Harassment or a third party's personal data published | Nothing public until approved; feed rendered with `textContent`; consent copy asks for no personal information; owner can delete | Written takedown/deletion turnaround in `SECURITY.md` |
| Moderation key disclosure | Attacker reads every submission, publishes or deletes them | Bearer header only, `?key=` refused, constant-time compare, CORS never allows `Authorization`, Wrangler secret | Per-moderator credentials or Cloudflare Access once there is a second moderator |
| Another website drives the API from visitors' browsers | Spam submitted or votes cast through third-party pages | Exact-match origin allowlist; other origins get `403` before D1 | Keep the allowlist in step with every domain change |
| Pseudonymous IP tracking through the rate limiter | Linking a rider's requests over time | Truncated HMAC of the network, re-keyed daily, hourly purge, never the raw IP | Re-assess if limits need longer windows |

## Community feedback Worker

Source: [`worker/index.mjs`](../../worker/index.mjs) (Cloudflare Workers + D1, Workers Free plan),
schema [`worker/schema.sql`](../../worker/schema.sql), deploy checklist
[`worker/README.md`](../../worker/README.md), offline tests `tests/node/feedback-worker.test.mjs`.
The owner deploys it by hand; CI runs the tests but never deploys. Incident owner: `@JiaenLin`
(see `release/ownership.json`).

**Trust boundary.** Everything a browser sends is untrusted. Public endpoints: `POST /api/feedback`,
`GET /api/feedback` (approved items only) and `POST /api/feedback/:id/vote`. Owner endpoints under
`/api/admin/` require `Authorization: Bearer <ADMIN_KEY>`.

**What it stores (D1).**

| Table | Fields | Personal-data note |
|---|---|---|
| `feedback` | server-generated id, created time, kind, geometry, note, rating, contributor, app version, moderation status | `geometry` is a rider-drawn GeoJSON `Point` or `LineString` (≤400 points, rounded to 6 decimals ≈ 0.1 m, inside Singapore). It is **location data**: a pin or path can reveal a home, workplace or regular route. It is drawn by hand, not taken from GPS. `note` and `contributor` are free text and may contain personal data despite the consent copy. |
| `vote` | feedback id, device token, created time | The device token is a random per-browser id from `localStorage`; it links all votes from one browser and nothing else. |
| `rate_limit` | bucket, window expiry, count | Bucket is a scope plus the first 64 bits of `HMAC-SHA256(secret, scope, UTC day, network)`, where network is the IPv4 address or IPv6 /64. Never the raw IP. |

**Not stored:** IP addresses, user agents, email, accounts, device location, ride traces. Cloudflare,
as the platform operator, necessarily processes request IPs and metadata. The committed
`wrangler.toml` does not enable Workers Logs, and the Worker logs only unexpected exceptions (no
request bodies, keys or IPs).

**Public exposure.** `GET /api/feedback` returns the 100 most recent approved items: id, created
time, kind, geometry, note, rating and contributor. Status, app version, vote counts and device
tokens are owner-only.

**Retention schedule.**

| Data | Retention |
|---|---|
| `rate_limit` rows | Deleted by the hourly Cron Trigger once their window ends (at most about 25 hours for the daily global counter, about 2 hours for per-network counters). |
| `feedback` rows (pending, approved, rejected) | Kept until the owner deletes them. No automatic expiry yet; deleting rejected items after review is recommended. |
| `vote` rows | Kept until the parent item is deleted (`delete` removes its votes). |
| Deleted rows | Recoverable through D1 Time Travel for its point-in-time-restore window (7 days on Workers Free at the time of writing), then gone. |

**Abuse controls.** Requests over 32 KiB (votes 1 KiB) or without `content-type: application/json`
are refused. Submissions are schema-validated: kind, note length 1–2000 after trimming and control-
character stripping, a 40-character display name, geometry of the right type with every point inside
the Singapore guard box. Only `{type, coordinates}` is re-serialised, never client-supplied extras.
Rate limits: 10 submissions per network per hour, 300 submissions per UTC day across all networks,
and 60 votes per network per hour. Over a limit, the response is `429` with `Retry-After` and a friendly
message that the page shows. Repeated requests against a closed window cost no D1 writes, and invalid
requests are rejected before any D1 access. Votes are deduplicated per device and accepted only for approved items. If
no secret is configured for the IP hash, the Worker fails closed (`503`).

**Authentication and secrets.** `ADMIN_KEY` (Wrangler secret) is compared in constant time against the
bearer token. A `?key=` query parameter is refused with `400` even when correct, because URLs end up
in shell history, logs and referrers. The previous design passed the key in the URL, so the key in
use before this change must be rotated. `RATE_LIMIT_SALT` (optional secret) keys the IP hash;
without it, `ADMIN_KEY` does.

**Origins (CORS).** Browsers are served only for an exact-match allowlist (`ALLOWED_ORIGINS`, no
wildcards): `https://jiaenlin.github.io`, `https://cyclingbuddysg.com` and
`https://preview.cyclingbuddysg.com`. A request whose `Origin` is anything else, including
`localhost` and `null`, gets `403` before any D1 access. The only allowed request header is
`content-type`, so no web page can make admin calls from a browser. CORS limits which websites can use
the API from a visitor's browser. It is not authentication: non-browser clients can omit or forge
`Origin`. Rate limits and moderation remain the controls against abuse.

**Residual risks (accepted for Phase 1).**

- Shared addresses: riders behind one carrier-grade NAT share the per-network limit.
- A distributed flood can exhaust the global daily cap and block genuine submissions until the next
  UTC day. The cap protects the moderation queue and the D1 free-tier quota at that cost.
- `GET /api/feedback` is not rate-limited: each call reads at most 100 rows against D1's free daily
  read quota, and a sustained flood could degrade the feed until the quota resets.
- `ADMIN_KEY` is a single shared secret with no second factor. Its strength is its length (generate
  it with `openssl rand -base64 32`), and failed attempts are not throttled.
- Pending and rejected submissions are retained indefinitely until the owner deletes them.

## Tier 3 review questions

The update report must state: changed trust boundary; new data collected/transmitted/stored; new
permission; new dependency/provider; authentication/secret requirement; retention/deletion; abuse
case; rollback/migration path; and the exact automated/manual checks added. Any unexplained answer is
stop-ship.

## Future native app and outdoor platform boundary

No account, cloud sync, emergency feature, health sensor, or background tracking may reuse the PWA's
current low-risk privacy claim. The community feed is reviewed in the section above. Extending it
with accounts, public vote counts, photos, or device location needs a new review. Each such
capability requires a separate approved threat-model section, data-flow diagram, retention schedule,
platform permission review and incident owner before implementation. See
`docs/architecture/PLATFORM_EVOLUTION.md`.
