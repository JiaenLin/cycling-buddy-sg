# Cycling Buddy SG — feedback Worker

A small [Cloudflare Worker](https://developers.cloudflare.com/workers/) + [D1](https://developers.cloudflare.com/d1/)
backend for Phase 1 community feedback. It receives drawn paths / dropped pins / comments, serves the
**moderation-approved** ones as a public feed, and records per-device thumbs-up whose counts only you see.
What it stores, for how long, and why is in
[docs/security/THREAT_MODEL.md](../docs/security/THREAT_MODEL.md#community-feedback-worker).

The PWA works without this deployed — submissions queue on the device and send once the endpoint is
live and set. Nothing appears in the public feed until you approve it.

The Worker is deployed **by hand** (`wrangler deploy`); CI only runs its offline tests
(`tests/node/feedback-worker.test.mjs`, part of `npm run verify:unit`).

## Deploy checklist — upgrading the live Worker

For the hardening release (rate limits, bearer-token admin). Run from `worker/` with Wrangler logged in.

1. **Database id.** The committed `wrangler.toml` has a placeholder. Put the real id in your local copy
   (`wrangler d1 list` shows it; it is an identifier, not a secret) or `wrangler deploy` fails.
2. **Migration** (adds the `rate_limit` table; idempotent, safe to re-run):
   ```sh
   wrangler d1 execute cbsg-feedback --remote --file=migrations/0001_rate_limit.sql
   wrangler d1 execute cbsg-feedback --remote --command="SELECT name FROM sqlite_master WHERE type='table'"
   ```
   Expect `feedback`, `vote` and `rate_limit`.
3. **Secrets.** `ADMIN_KEY` keeps its name, so the Worker keeps working without changes. **Rotate it anyway**:
   the old key was sent in URLs (`?key=`), so it may be in shell history, terminal logs or Cloudflare
   request logs.
   ```sh
   openssl rand -base64 32                                        # save this new key in your password manager
   wrangler secret put ADMIN_KEY                                  # paste it at the prompt
   openssl rand -base64 32 | wrangler secret put RATE_LIMIT_SALT  # optional; nobody needs to know this value
   ```
   Without `RATE_LIMIT_SALT`, the IP hash is keyed with `ADMIN_KEY`; rotating either just resets the counters.
4. **CORS allowlist.** Browsers may call the Worker only from these exact origins (no wildcards):
   `https://jiaenlin.github.io`, `https://cyclingbuddysg.com`, `https://preview.cyclingbuddysg.com`.
   The list is `ALLOWED_ORIGINS` in `index.mjs`, pinned by the tests. The old `ALLOW_ORIGIN` var is
   gone from `wrangler.toml` and is no longer read, so delete it from the dashboard if it still
   shows there. Any other browser origin, including `localhost`, gets `403 origin_not_allowed`.
   Requests without an `Origin` header (curl) are unaffected.
5. **Deploy:** `wrangler deploy`. Confirm the output lists the cron trigger `17 * * * *`.
6. **Smoke test** (no key in the URL or in shell history):
   ```sh
   W=https://cbsg-feedback.jiaenlin999.workers.dev
   read -rs CBSG_ADMIN_KEY                                   # paste the key; nothing is echoed
   curl -sS "$W/api/feedback" | head -c 200; echo            # 200 {"items":[...]}
   curl -sS "$W/api/admin/feedback?key=x"; echo              # 400 key_in_url
   for o in https://jiaenlin.github.io https://cyclingbuddysg.com https://preview.cyclingbuddysg.com; do
     curl -sS -o /dev/null -D - -X OPTIONS "$W/api/feedback" -H "Origin: $o" \
       -H 'Access-Control-Request-Method: POST' | grep -i '^access-control-allow-origin'
   done                                                      # each prints its own origin
   curl -sS -o /dev/null -w '%{http_code}\n' -X OPTIONS "$W/api/feedback" -H 'Origin: https://evil.example'   # 403
   curl -sS -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $CBSG_ADMIN_KEY" "$W/api/admin/feedback"   # 200
   curl -sS -X POST "$W/api/feedback" -H 'content-type: application/json' \
     -d '{"kind":"pin","note":"smoke","geometry":{"type":"Point","coordinates":[0,0]}}'; echo   # 400 outside_singapore
   ID=$(curl -sS -X POST "$W/api/feedback" -H 'content-type: application/json' \
     -d '{"kind":"comment","note":"deploy smoke test, delete me"}' | sed -E 's/.*"id":"([^"]+)".*/\1/')
   curl -sS -X POST "$W/api/admin/feedback/$ID" -H "Authorization: Bearer $CBSG_ADMIN_KEY" \
     -H 'content-type: application/json' -d '{"action":"delete"}'; echo                       # {"ok":true}
   wrangler d1 execute cbsg-feedback --remote --command="SELECT bucket, expires_at, count FROM rate_limit"
   unset CBSG_ADMIN_KEY
   ```
   The last query must show only `submit:<16 hex>`, `submit-all:all` (and later `vote:<16 hex>`) rows,
   never an IP address.
   Then submit one piece of feedback from the feedback page on each live origin, and delete it again.
7. **Rollback:** `wrangler rollback` restores the previous Worker version. The `rate_limit` table is
   additive and is ignored by older code, so it can stay. The previous version only allows
   `https://jiaenlin.github.io`, so feedback from the new domains stops working until you redeploy.

The Worker and the PWA can be released in either order: the updated `feedback.js` (shows the 429 message,
keeps invalid drafts instead of queueing them forever) also works against the old Worker.

## First-time setup (new account)

```sh
cd worker
npm i -g wrangler            # or: npx wrangler ...
wrangler login
wrangler d1 create cbsg-feedback          # copy the printed database_id into wrangler.toml
wrangler d1 execute cbsg-feedback --remote --file=schema.sql      # includes the rate_limit table
wrangler secret put ADMIN_KEY             # paste a long random value (openssl rand -base64 32); keep a copy
wrangler deploy                           # prints your Worker URL, e.g. https://cbsg-feedback.<you>.workers.dev
```

Then point the app at it: set `FEEDBACK_API` in `feedback.js` to your Worker URL and redeploy the PWA.
Also confirm `ALLOWED_ORIGINS` in `index.mjs` lists every site origin (preview and production), exactly.
Later schema changes ship as numbered files in `migrations/`, applied with `wrangler d1 execute --file`.

## Moderate

Nothing is public until approved. The admin API takes the key **only** in an `Authorization: Bearer`
header; a `?key=` URL is refused with `400 key_in_url`. It is meant for curl/scripts — CORS does not
allow the header, so no web page can call it from a browser.

```sh
W=https://cbsg-feedback.<you>.workers.dev
read -rs CBSG_ADMIN_KEY

# list everything (pending + approved + rejected) with vote counts
curl -sS -H "Authorization: Bearer $CBSG_ADMIN_KEY" "$W/api/admin/feedback"

# approve / reject / delete one
curl -sS -X POST "$W/api/admin/feedback/<id>" -H "Authorization: Bearer $CBSG_ADMIN_KEY" \
  -H 'content-type: application/json' -d '{"action":"approve"}'
```

Good submissions are best relayed to **OpenStreetMap** (the app's routing source), so the fix flows
back into routing on the next graph rebuild.

## Abuse controls

| Control | Limit |
|---|---|
| Submissions per network (IPv4 address or IPv6 /64) | 10 per hour |
| Submissions, all networks combined | 300 per UTC day |
| Votes per network | 60 per hour |
| Request body | 32 KiB (votes 1 KiB), `content-type: application/json` only |
| Note / name to credit | 1–2000 characters / 40 characters, control characters stripped |
| Geometry | `Point` for a pin, `LineString` of 2–400 points for a path, every point inside Singapore (lng 103.5–104.2, lat 1.1–1.6); only `{type, coordinates}` is stored |

Over a limit the Worker answers `429` with `Retry-After` and a rider-friendly `message`, which the
feedback page shows (and keeps the submission queued on the device). Limits live in `RATE_LIMITS` in
`index.mjs`.

**Why D1 and not Cloudflare's rate-limiting binding.** The Workers rate-limiting binding only supports
10- or 60-second periods and counts per Cloudflare location, so it cannot express "10 per hour" or a
global daily cap, and it cannot be exercised by the offline tests. A D1 fixed-window counter is global,
supports any window, runs on the D1 we already use, and costs one row write per *accepted* request: the
counter is a single `INSERT … ON CONFLICT DO UPDATE … WHERE count < limit RETURNING` statement, so a
client hammering a closed window costs no writes. Workers Free includes 100,000 D1 row writes per day.

**IP privacy.** The counter key is the first 64 bits of `HMAC-SHA256(secret, scope | UTC day | network)`
where the secret is `RATE_LIMIT_SALT` (or `ADMIN_KEY`). The raw IP is never stored or logged, the key
changes every UTC day so a network cannot be linked across days, and an hourly Cron Trigger deletes
counters whose window has ended. If neither secret is set, submissions fail closed with `503`.

## Privacy

No accounts, no email. `contributor` is a self-chosen handle (or anonymous). `device` on a vote is an
opaque client token used only to dedupe. Submissions and votes are kept until you delete them — there
is no automatic expiry yet (see the retention schedule in the threat model). Under PDPA, keep
submissions purpose-limited (improving the map), delete on request (`{"action":"delete"}` removes the
item and its votes), and don't publish anything you haven't reviewed.
