# Domain move: jiaenlin.github.io/cycling-buddy-sg → cyclingbuddysg.com

Runbook for moving Cycling Buddy SG to **https://cyclingbuddysg.com/** without a single rider losing
saved places, and without losing search ranking. The code shipped in **cbsg-v57** with the handoff
switched **off** (`handoff.json` = `{"accept":false}`). Everything below that touches DNS, GitHub
settings or a push is a manual owner step.

## How it works

| Surface | Repository and branch | Address | Publishing |
|---|---|---|---|
| Production | `JiaenLin/cyclingbuddysg-web` `main` | https://cyclingbuddysg.com/ | GitHub Actions (`.github/workflows/pages.yml`) |
| Production, legacy | `JiaenLin/cycling-buddy-sg` `production` | https://jiaenlin.github.io/cycling-buddy-sg/ | Branch publishing (unchanged) |
| Preview | `JiaenLin/cycling-buddy-sg-preview` `main` | https://preview.cyclingbuddysg.com/ | GitHub Actions |

- **One tree, three places.** The same commit is served everywhere. The custom domains live in each
  repository's Pages settings, never in a `CNAME` file (`scripts/verify.mjs` fails if one appears): a
  CNAME in the shared tree would give the old repository a domain too.
- **The old address must keep answering 200.** GitHub's own redirect would 301 it, and a page that
  only redirects never runs script again, so riders' `localStorage` there would be stranded. Never set
  a custom domain on `JiaenLin/cycling-buddy-sg` or on `JiaenLin/jiaenlin.github.io`.
- **The sender** is `handoff.js` (loaded async after app.js, not precached; the app never depends on
  it). On the old production address it moves a rider when ALL hold: not a crawler or automated
  browser; online; no ride started in the last 24 h; and https://cyclingbuddysg.com/handoff.json
  answers `{"accept":true}` within 3 s. Installed apps, and riders who already tapped something, get a
  "We've moved" sheet (Open / Copy transfer link / Not now) instead of an automatic redirect. Queued
  feedback is sent first (2.5 s budget). Nothing on the old address is ever deleted.
- **The payload** travels in the URL fragment, which never reaches a server, a CDN log, a Referer or
  GoatCounter: `#cbsg-handoff=v1.<base64url(JSON)>`, at most 8,192 characters.
  `{"s": saved (≤12), "r": recent (≤6), "t": theme, "d": vote code, "h": name to credit,
  "v": liked report ids (newest ≤200), "a": {"last","first"} weekly-count weeks}`. Over the cap,
  votes are shed oldest first, then recent places; saved places never (if they alone cannot fit,
  there is no handoff). Not carried: `wx`, `env` (caches), `rec` (a ride in progress), `cbsg.fbqueue`
  (sent first instead).
- **The receiver** is the inline script at the top of `index.html`, so it runs before app.js reads
  storage. It is whitelisted and merge-only: saved and recent places are merged by name with the new
  site's own entries first (caps 12 and 6); theme, vote code, name and the weekly record are set only
  if absent; liked ids are unioned. It writes `cbsg.migrated`, removes the fragment from the address
  bar, and counts the load as the `handoff-in` event instead of a page view. A repeat import changes
  nothing but `cbsg.migrated`.
- **Why the weekly record moves:** without it, a moved rider would send `first-active` again (a false
  new rider) and restart their four-week retention clock; with it, the move week does not send a second
  `active-week` either. It is two ISO-week labels, no identifier.
- **Analytics** keep continuous page paths on every host: production `/cycling-buddy-sg/`, preview
  `/cycling-buddy-sg-preview/`. New event names: `handoff-out`, `handoff-in` (docs/data/METRICS.md).

## SEO: keeping search ranking

Google sends ~42 % of referred visits, so the old address must stay an ordinary indexable page:

- **No redirect for crawlers.** `handoff.js` never hands off when `navigator.webdriver` is true or the
  user agent is a known crawler or link-preview fetcher (Googlebot, Google-InspectionTool, bingbot,
  DuckDuckBot, Applebot, GPTBot, ChatGPT-User, OAI-SearchBot, PerplexityBot, ClaudeBot, facebookexternalhit,
  WhatsApp, Telegram, Slack, Discord, Lighthouse, HeadlessChrome, or any `…bot/` token). The old
  address answers 200 with no `noindex` and no meta refresh. Both are tested (`tests/node/handoff.test.mjs`,
  `tests/browser/handoff.spec.mjs`, `scripts/verify.mjs`).
- **Cross-domain canonical, shipped in v57 — only once the new domain serves.** `index.html` and
  `what-we-collect.html` carry `<link rel="canonical">` to https://cyclingbuddysg.com/. The canonical
  reaches the OLD address only when the same commit is promoted to the legacy `production` branch,
  and step 6 below allows that only after https://cyclingbuddysg.com/ serves the exact commit over
  HTTPS (deployment verification plus `curl`). So Google never sees a canonical pointing at a 404 or a
  certificate error. It is deliberately not tied to `accept:true`: crawlers never hand off, so the
  canonical, the sitemap and Search Console are the move signal for Google, and starting them while
  both addresses serve identical 200 pages gives Google the longest consolidation window before
  riders are moved. If the new domain ever stops serving, revert the canonical in a release.
- `sitemap.xml`, `robots.txt` (which only takes effect at a domain root, so it starts working on the
  new domain), JSON-LD, `og:url`, `llms.txt` and the README point at the new domain.
- From the SEO plan (`docs/growth/SEO_PLAN.md` on `agent/seo-pages`, §6.1–6.7), v57 also carries: a
  ≤160-character description with the press spelling "CyclingBuddy", a shorter title, JSON-LD
  `alternateName` and `sameAs`, a script-injected `noindex` on preview only (identical files, so it
  cannot be in the HTML; preview is not Disallowed in robots.txt, or Google would never see it), the
  service-worker navigation fix the ride guides need, `lastmod` in the sitemap, "Also known as" in
  llms.txt and the CyclingBuddy spelling in the README.
- **TODO when the ride guides ship** (not before: these URLs would 404 today): add
  `Sitemap: https://cyclingbuddysg.com/sitemap-ride.xml` to `robots.txt` (and update its pin in
  `tests/node/handoff.test.mjs`), the "Ride guides" sections of `llms.txt` and the README, the
  `中文骑行指南` link under the README's first line, and JSON-LD `hasPart`. JSON-LD `subjectOf` (the CNA
  and 8world articles) and the "In the news" lines wait for the founder to confirm the article URLs.

## DNS (Vercel DNS for cyclingbuddysg.com)

The domain must use Vercel's nameservers and must **not** be assigned to a Vercel project (a project
domain adds its own apex/wildcard records).

1. List and clean up: `vercel dns ls cyclingbuddysg.com`, then `vercel dns rm <record-id>` for any
   wildcard (`*`) record and any default ALIAS/A/CNAME record on the apex or `www` that points at Vercel.
2. GitHub domain verification (account level, prevents domain takeover): github.com/settings/pages →
   Add a domain → `cyclingbuddysg.com`; add the TXT record it shows:
   `vercel dns add cyclingbuddysg.com _github-pages-challenge-JiaenLin TXT <code>`; then Verify.
3. Records (an empty name is the apex; confirm with `vercel dns add --help`, or use the Vercel
   dashboard, Domains → cyclingbuddysg.com → DNS Records):

   | Name | Type | Value |
   |---|---|---|
   | (apex) | A | 185.199.108.153 |
   | (apex) | A | 185.199.109.153 |
   | (apex) | A | 185.199.110.153 |
   | (apex) | A | 185.199.111.153 |
   | (apex) | AAAA | 2606:50c0:8000::153 |
   | (apex) | AAAA | 2606:50c0:8001::153 |
   | (apex) | AAAA | 2606:50c0:8002::153 |
   | (apex) | AAAA | 2606:50c0:8003::153 |
   | www | CNAME | jiaenlin.github.io |
   | preview | CNAME | jiaenlin.github.io |
   | (apex) | TXT | `google-site-verification=<token>` (Search Console, below) |

   For example `vercel dns add cyclingbuddysg.com '' A 185.199.108.153` and
   `vercel dns add cyclingbuddysg.com www CNAME jiaenlin.github.io`.
   If any CAA record exists, add `0 issue "letsencrypt.org"` (GitHub's certificates come from Let's Encrypt).
4. Check: `dig +short cyclingbuddysg.com A`, `dig +short cyclingbuddysg.com AAAA`,
   `dig +short www.cyclingbuddysg.com CNAME`, `dig +short preview.cyclingbuddysg.com CNAME`.

## GitHub

- **Old repository `JiaenLin/cycling-buddy-sg`:** nothing changes. Pages stays "Deploy from a branch:
  `production`", Custom domain stays **empty**. `pages.yml` is guarded and does nothing here.
- **New repository `JiaenLin/cyclingbuddysg-web`:** create it public and empty. Settings → Pages →
  Build and deployment → Source: **GitHub Actions**; custom domain in step 2 below.
- **Preview repository `JiaenLin/cycling-buddy-sg-preview`:** Settings → Pages → Source: **GitHub
  Actions** (instead of branch publishing).
- In both Actions repositories the workflow deploys to the `github-pages` environment; its default
  branch rule (deploy from `main`) is what we want. The other workflows in the copied tree (verify,
  CodeQL) may run there too; scheduled health and governance run only in the development repository.

## Order of operations

Steps 1–2 need no code and can be done days ahead. Do steps 3–6 in one sitting: once v57 is on `main`,
the scheduled health check (`release/channels.json` on `main`) expects `cyclingbuddysg-web` `main` to
exist and https://cyclingbuddysg.com/ to serve it, and reports a failure until step 5 is done. Run the
"Production health and governance" workflow by hand after step 6.

1. **DNS** (section above), including the GitHub verification TXT. Wait until `dig` shows the records.
2. **Repositories and certificates, before any code:** create `JiaenLin/cyclingbuddysg-web` (public,
   empty). In it and in `JiaenLin/cycling-buddy-sg-preview`: Settings → Pages → Source **GitHub
   Actions**, then Custom domain `cyclingbuddysg.com` / `preview.cyclingbuddysg.com`. With the GitHub
   Actions source, GitHub does not run its DNS check or issue the certificate until the repository has
   its first Pages deployment (observed 1 Dec 2026: `pages` and `pages/health` stay null on an empty
   repository for hours), so the certificate and **Enforce HTTPS** wait for steps 4 and 5. The new apex
   serves nothing until step 5, and nothing points at it yet. The old preview path starts redirecting to the preview host (preview testers
   reinstall; their `preview:` data on the old origin is not moved).
3. **Merge v57** into `main` of the development repository through the protected PR flow; note the
   candidate SHA. Generate the baseline:
   `npm run release:manifest -- --tier 3 --justification "domain move, handoff off" --rollback a6b918cbd262540775d1a72887a1f8c062fb063c --preview-url https://preview.cyclingbuddysg.com/`.
4. **Preview:** `git push https://github.com/JiaenLin/cycling-buddy-sg-preview.git <SHA>:refs/heads/main`;
   watch its "Publish GitHub Pages" run; then
   `npm run release:verify-deployment -- release/baselines/cbsg-v57.json --url https://preview.cyclingbuddysg.com/`
   and a quick phone check.
5. **New production:** push the same SHA to `cyclingbuddysg-web` `main`; watch the publish run. Wait
   for the certificate (`gh api repos/JiaenLin/cyclingbuddysg-web/pages --jq .https_certificate.state`
   → `approved`, usually within an hour of the first deployment), then tick **Enforce HTTPS**
   (`gh api -X PUT repos/JiaenLin/cyclingbuddysg-web/pages -F https_enforced=true`). Do the same for
   the preview repository after step 4. Check it serves before anything points at it:
   `npm run release:verify-deployment -- release/baselines/cbsg-v57.json --url https://cyclingbuddysg.com/`
   (all assets match), `curl -sI https://cyclingbuddysg.com/` → `200`,
   `curl -s https://cyclingbuddysg.com/handoff.json` → `{"accept":false}`,
   `curl -sI https://www.cyclingbuddysg.com/` → `301` to the apex.
6. **Legacy production:** only now fast-forward the old repository's `production` branch to the same
   SHA (this is what puts the cross-domain canonical on the old address). Then
   `curl -sI https://jiaenlin.github.io/cycling-buddy-sg/` must be `200` (never 301), and
   `npm run release:verify-deployment -- release/baselines/cbsg-v57.json` verifies both production
   surfaces; `npm run health:production` checks both too.
7. **Search Console and listings** (below).
8. **Go-live phone test** (below), with the switch still off.
9. **Flip the switch** (below). Watch GoatCounter `handoff-out` / `handoff-in` for a day.
10. Later: until Feb 2027 the old address serves the full app plus the handoff; then a frozen
    handoff-only build. Keep it serving until at least the end of 2027, ideally forever.

## Search Console and listings

- **Domain property** `cyclingbuddysg.com` (covers https, www and preview): Search Console → Add
  property → Domain → add the `google-site-verification=…` TXT at the apex (Vercel DNS) → Verify.
- **URL-prefix property** `https://jiaenlin.github.io/cycling-buddy-sg/`: keep it, or add it now
  (HTML-file verification: commit the `google<token>.html` file Google gives you to the tree root; it
  is then served at the old path). Keep both properties under the same Google account.
- **Sitemap:** submit `https://cyclingbuddysg.com/sitemap.xml` in the Domain property. The old
  address's sitemap now lists the new URLs; that cross-site sitemap is accepted because both
  properties are verified by the same account.
- **URL Inspection** → `https://cyclingbuddysg.com/` → Request indexing. Over the following weeks,
  inspect the old URL: "Google-selected canonical" should become the new address. Compare both
  properties' Performance reports weekly; impressions should shift to the new property within ~2–8
  weeks.
- The **Change of Address** tool does not apply (it needs a 301 and a domain-level old property; the
  old address is a path on github.io).
- **Bing Webmaster Tools:** import both properties from Search Console; submit the new sitemap.
- **Listings that send traffic:** the GitHub repository's About → Website field (the README already
  links the new domain); Reddit posts you can edit; the TikTok bio, and TikTok domain verification for
  the new domain by DNS TXT (keep the old verification file in the tree).

## Go-live phone test (switch still off)

Prepare each phone on the old address with two saved places, a recent destination, a non-default
theme and a feedback name. `?handoff=force` ignores `accept` (the new site must still answer).

| Where | How to trigger | Expect |
|---|---|---|
| Android, Chrome | open `https://jiaenlin.github.io/cycling-buddy-sg/?handoff=force` | lands on `https://cyclingbuddysg.com/` (no `#…` in the bar) with the places in the route panel, the theme and the name on the feedback page |
| Android, installed old app | tap a `…/cycling-buddy-sg/?handoff=force` link from another app (e.g. Telegram Saved Messages; Android opens it in the installed app), or in the app: About → tap "version 1.0" five times | the "We've moved" sheet; Open lands on the new address in Chrome with the places; Chrome menu → Install app; the new icon has the places |
| iPhone, Safari | open the `?handoff=force` URL | as Android Chrome |
| iPhone, installed old app | About → tap "version 1.0" five times (an installed iPhone app cannot open a typed URL) | the sheet. Try **Open** and note where it opens and whether the places are there. Then **Copy transfer link**; paste it in Safari's address bar (places arrive in Safari); Add to Home Screen from cyclingbuddysg.com; in the new icon: About → tap "version 1.0" five times → "paste a transfer link" (before go-live this row only appears after the taps) |

Also check: a ride being recorded on the old address is not interrupted (no handoff until it is
stopped and the app reopened); the old address still has all its data afterwards; on the GoatCounter
dashboard, `handoff-out` and `handoff-in` appear (forced tests count too).

## Flip the switch (go live)

A release containing only: `handoff.json` → `{"accept":true}` and the pin in
`tests/node/handoff.test.mjs` (`assert.deepEqual(JSON.parse(read('handoff.json')), { accept: true })`).
No service-worker version bump is needed: `handoff.json` is never cached and nothing in the shell
changes. Promote it the usual way (preview → `cyclingbuddysg-web` main → legacy `production`). Only
the new domain's copy is read, so riders start moving as soon as `cyclingbuddysg-web` deploys. Then on
both phones open the old address without `?handoff`: browsers move automatically, installed apps show
the sheet, and About on the new address offers "Bring your saved places over".

## Rollback

| Problem | Action | Effect |
|---|---|---|
| New site down or broken | nothing needed for riders; fix forward | the probe fails, riders stay on the old address with everything |
| Handoff or receiver bug | `git revert` the flip (`accept:false`, pin restored); push that SHA to `cyclingbuddysg-web` `main` first (fastest), then preview and legacy to re-align | moves stop within ~1 minute of the deploy; old data was never deleted, so a fixed release re-merges |
| Canonical harming search | revert the canonical/`og:url` lines in a release | Google re-reads the old address as canonical |
| Old address 301s (a domain was set on the old repo or on `jiaenlin.github.io`) | remove that custom domain immediately | the old path serves again; riders' storage was never touched. As a last resort a rescue page can be published from `JiaenLin/jiaenlin.github.io`, which shares the old origin and can read its storage |
| Whole v57 | forward-version: a new commit restoring the cbsg-v56 runtime (`a6b918c`) with a new `VERSION` (`cbsg-v58` or later), promoted to all three | DNS and repositories can stay as they are |
