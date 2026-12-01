# Update report — cbsg-v57 domain move (handoff switched off)

Purpose: Prepare the move from https://jiaenlin.github.io/cycling-buddy-sg/ to
**https://cyclingbuddysg.com/** (preview: https://preview.cyclingbuddysg.com/) so that no rider loses
saved places and search ranking carries over. Ships with the handoff **off**
(`handoff.json` = `{"accept":false}`); the infrastructure and the switch are owner steps in
[docs/operations/DOMAIN_MOVE.md](../../docs/operations/DOMAIN_MOVE.md). Built on `agent/v50-candidate`
(488d7f3) on local branch `agent/v56-domain-move`; numbered **cbsg-v57** because v51–v54 were used on
preview, v55 is multi-stop + MTB and v56 the shell-diet release. The rebase onto v55 + v56 is
coordinated separately; this report describes the tree on v50.

1. **Sender** `handoff.js` (new; async after app.js, not precached; the app never depends on it). On the
   old production address only, it carries `cbsg.saved`, `cbsg.recent`, `theme`, `cbsg.device`,
   `cbsg.handle`, `cbsg.voted` (newest 200) and `cbsg.active` in `#cbsg-handoff=v1.<base64url JSON>`
   (≤ 8,192 characters; votes shed first, then recent places, never saved places). It moves a rider
   only when: not a crawler or automated browser (`navigator.webdriver` or a crawler/link-preview user
   agent); online; no ride started in the last 24 h; and
   https://cyclingbuddysg.com/handoff.json answers `{"accept":true}` within 3 s. Installed apps, and
   riders who tapped something before the decision, get a "We've moved" sheet (Open / Copy transfer
   link / Not now). Queued feedback is sent first (2.5 s budget). Nothing on the old address is
   deleted. `?handoff=1` (round trip from the new site), `?handoff=force` and five taps on About's
   "version" line (go-live test in an installed app) are explicit triggers; force skips only the
   accept value, never the reachability check.
2. **Receiver** inline at the top of `index.html` (before app.js reads storage): whitelisted,
   merge-only (existing entries first, caps 12/6, settings only if absent, votes unioned), writes
   `cbsg.migrated`, removes the fragment with `history.replaceState`, and counts the load as
   `handoff-in` instead of a page view. Repeat imports change only `cbsg.migrated`.
3. **Channel by host as well as path:** `sw.js` `CHANNEL`, the index.html manifest swap,
   `metrics.js` `channelOf(pathname, hostname)` (app.js passes the host). `STORE_NS` stays path-based,
   so keys are bare on the new hosts (separate origins). GoatCounter page views keep one path per
   channel on every host (`/cycling-buddy-sg/`, `/cycling-buddy-sg-preview/`).
4. **Service worker** `cbsg-v57`: `handoff.json` is never answered by the worker (same- or
   cross-origin). Navigations: only the app's own pages (scope root, `index.html`, `feedback.html`,
   `what-we-collect.html`) come from the shell; any other page in scope (the coming ride guides,
   `ride/…`, `zh/ride/…`) is network-first with an offline copy and is never answered with the app
   shell; error responses are no longer cached (SEO plan §6.7).
5. **SEO:** canonical, `og:url`, Twitter image, JSON-LD, FAQ text, sitemap, robots.txt, llms.txt, README
   and LICENSE name the new domain; share button and ride/route card use it. Both addresses stay
   ordinary indexable 200 pages (no noindex, no meta refresh), verified by tests. From the SEO plan
   (`docs/growth/SEO_PLAN.md` on `agent/seo-pages`, §6.1–6.5): a shorter title; a 153-character
   description with the press spelling "CyclingBuddy"; JSON-LD `alternateName` and `sameAs` (GitHub,
   Telegram), `Person.jobTitle` dropped; a script-injected `noindex` on preview only; sitemap
   `lastmod`; "Also known as" in llms.txt; the CyclingBuddy spelling and a Chinese tagline in the
   README. Left out until confirmed or shipped (TODO in DOMAIN_MOVE.md): `subjectOf` news articles,
   `hasPart` and the "Ride guides" sections, and `sitemap-ride.xml` in robots.txt (it would 404 today).
6. **Release layout:** `release/channels.json` / `release/preview.json` (production =
   `JiaenLin/cyclingbuddysg-web` `main`, legacy production surface = old repository `production`,
   preview = preview repository at the new host); `.github/workflows/pages.yml` (new, Actions
   publishing of the committed tree minus tests/docs/.github, actions pinned by SHA, guarded to the two
   new-domain repositories); `production-health.mjs` checks both production surfaces;
   `release-manifest.mjs` / `verify-deployment.mjs` record and verify both URLs; scheduled health and
   governance run only in the development repository.
7. **Guards in `scripts/verify.mjs`:** no `CNAME` file anywhere; manifest `id`, `start_url`, `scope`
   frozen for both manifests; indexability and one new-domain canonical; handoff.js async after
   app.js; the SW bypass before any `respondWith`; handoff.js/json not precached; `handoff.json` shape;
   a description of 80–160 characters containing "CyclingBuddy".

Change-risk tier: Tier 3

Tier justification and highest-risk file/behaviour: `sw.js`, a new runtime script that navigates riders
between origins, a new on-device key and two analytics events (privacy), release infrastructure and a
deployment workflow. Highest risk: the receiver (untrusted input written to storage before app.js runs)
and the shell budget (131 bytes left).

Production baseline commit / service-worker version: `agent/v50-candidate` @ 488d7f3, `cbsg-v50`
(production itself is still `cbsg-v49` until v50 is promoted).

Files changed (`git diff --stat agent/v50-candidate`): 37 files, +1,873 / −165.
- Runtime: `handoff.js` (new), `handoff.json` (new), `index.html`, `sw.js`, `metrics.js`, `app.js`
  (4 lines: `ping`, `markActive`, card text, `SHARE_URL`), `feedback.js` (APP_VERSION),
  `what-we-collect.html`, `sitemap.xml`, `robots.txt`, `llms.txt`.
- Release and tooling: `release/{channels,preview,deployment-assets,health-privacy,ownership,risk-tiers}.json`,
  `.github/CODEOWNERS`, `.github/workflows/{pages,operations}.yml`,
  `scripts/{verify,production-health,release-manifest,verify-deployment}.mjs`, `playwright.config.mjs`.
- Tests: new `tests/node/handoff.test.mjs` (13) and `tests/browser/handoff.spec.mjs` (7, in all four
  browser projects); two new tests in `tests/browser/sw-recovery.spec.mjs` (the kill switch is never
  cached; navigations outside the app's own pages are never answered with the shell — both fail
  against the old worker);
  `channel-storage`, `metrics` and `privacy-page` unit tests extended for the new layout. No test was
  removed or weakened.
- Docs: `docs/operations/DOMAIN_MOVE.md` (new), `RELEASE_CHANNELS.md`, `docs/data/METRICS.md`,
  `docs/security/THREAT_MODEL.md`, `README.md`, `LICENSE`.

Design decisions where the plan was open:
- **`cbsg.active` is carried** (set only if absent). It is two ISO-week labels, no identifier. Without
  it a moved rider sends `first-active` again (a false new rider), restarts the `retained-w4` clock,
  and sends a second `active-week` in the move week (both sites report to the same GoatCounter site).
  Tested against `metrics.js` `decide()`.
- **Flush before handoff:** yes, the old address POSTs queued feedback to the Worker (which already
  allows both new origins) within 2.5 s, with feedback.js's rules (429 stops, 400/413/415 dropped,
  others kept); the queue itself is never carried.
- **Receiver lives inline in index.html**, not in handoff.js: it must run before app.js reads the
  theme, must not depend on a network fetch at arrival, and must work if handoff.js is missing. Cost:
  ~1.9 KB of shell.
- **handoff.js loads `<script async>` after app.js**: never precached (runtime-cached by the worker after
  the first online load, like any same-origin file), never blocks parsing, and everything it touches in
  app.js (`openModal`, `toast`, `recording`) is feature-checked.
- **No `window.stop()`** before the redirect (the plan had it): it fails the app's in-flight loads while
  the page is still alive (unhandled "Failed to fetch" errors). Under Playwright, Firefox also reports
  the fetches that `location.replace` cancels on the page being left (four app.js startup fetches have
  no `.catch`, a pre-existing gap no rider sees). The browser spec keeps exactly those messages apart
  from real page errors; an in-page `unhandledrejection` workaround was tried, did not help, and was
  removed.
- **Interaction guard:** a rider who taps or types before the 3 s decision gets the sheet, not a redirect.
- **Bot check:** `navigator.webdriver === true` OR a user-agent list (Googlebot, Google-InspectionTool,
  bingbot, DuckDuckBot, Applebot, GPTBot, ChatGPT-User, OAI-SearchBot, PerplexityBot, ClaudeBot,
  facebookexternalhit, WhatsApp, Telegram, Slack, Discord, Lighthouse, HeadlessChrome, any `…bot/`
  token); real phones such as "Cubot X30" are not matched.
- **Canonical switches in v57, not with `accept:true`:** the old address only receives it when the
  same commit is promoted to the legacy `production` branch, and the runbook allows that only after
  https://cyclingbuddysg.com/ verifiably serves the commit over HTTPS — so Google never sees a
  canonical to a 404. Tying it to the handoff would delay consolidation for no gain: crawlers never
  hand off, so the canonical, sitemap and Search Console are Google's only move signals.
- **Paste / round-trip UI** on the new address appears in About once `handoff.json` accepts (or after
  the five-tap test trigger), so riders see nothing about the move before it is live.
- **GoatCounter path** is set explicitly on every host: v50's same-host canonical had collapsed
  production views to `/cycling-buddy-sg/`, and without it a `?fbclid=…` would split the row. Side
  effect: old-sub-path preview views, previously counted under production, are now
  `/cycling-buddy-sg-preview/`.

User-visible changes: none while the switch is off, except the share link/card now showing
cyclingbuddysg.com, and What we collect (both languages) describing the move, the two new counts, the
`cbsg.migrated` record and both hosts.

Behaviours intentionally unchanged: manifest `id`/`start_url`/`scope`; production key names; the old
address keeps serving the full app with HTTP 200; the opt-in update prompt; routing and data.

Data / schema / cache / privacy impact:
- New GoatCounter events `handoff-out`, `handoff-in` (name only, empty referrer); `handoff-in`
  replaces that load's page view.
- New on-device key `cbsg.migrated` (new address only): time of the last import; never sent.
- The carried data travels only in the URL fragment; it never reaches a server, CDN log, Referer or
  GoatCounter, and is removed from the address bar on arrival.
- The old address contacts https://cyclingbuddysg.com/handoff.json (GitHub Pages) on each online
  launch, and the feedback Worker when queued reports exist.
- Cache: `cbsg-v57-<channel>-shell/tiles`; `handoff.json` never cached.

Required gates for this tier: `npm run verify:all` in protected-main CI; preview deployment of the exact
SHA at the new preview host; the go-live phone test (DOMAIN_MOVE.md) before `accept:true`.

Automated checks and exact results: local, 2026-12-01, Playwright 1.61.1. Chromium is
the installed chrome-headless-shell 1243 via `PLAYWRIGHT_CHROMIUM_EXECUTABLE` (as for v50);
`npx playwright install firefox webkit` worked, so Firefox 151.0 (build 1532) and WebKit 26.5
(build 2311) ran too. The machine was shared and heavily loaded (load average up to ~35).
- **Final tree, run A:** `npm run verify:deterministic` PASS (verify 12/12 including the new
  "Domain move contract"; unit 86/86, of which 14 new; data reproducibility and freshness PASS with
  the 2 known warnings, PCN 426 d and CPN 518 d; security, governance and performance PASS).
  `npm run verify:browser` (desktop-chromium, mobile-chromium, desktop-firefox, mobile-webkit)
  **216/216**; `verify:accessibility` 12/12; `verify:performance:browser` 1/1; `verify:recovery` 4/4.
- **Final tree, run B:** deterministic PASS (same counts); Chromium projects **108/108**;
  accessibility 12/12; performance 1/1; recovery 3/4. The failure is the pre-existing
  forward-recovery drill ("rejects a broken candidate…"), which timed out waiting for
  `controllerchange`. With `--repeat-each=4` it failed 1 of 4 both with this branch's `sw.js` and with
  v50's own `sw.js` swapped in, so it is an existing flake, not caused by this change. Worth a look.
- **Earlier runs on intermediate trees** (kept for the record): run 1, full matrix 215/216 (the Firefox
  handoff test saw cancelled-load page errors; fixed in the spec, then Firefox handoff spec 21/21 over
  three repeats); run 2, Chromium 108/108, accessibility 12/12, performance 1/1, recovery 3/3; run 3,
  full matrix 214/216 (the same Firefox issue, and the WebKit "route bridge/underpass markers" timing
  test, which passed in runs 1 and A).
- The new service-worker tests fail against the old worker: with the handoff.json bypass removed the
  kill-switch test fails (4 requests expected, 3 reached the network); with v50's `sw.js` the
  navigation test gets the app shell for `/ride/northern-explorer-loop/`.
- Per browser project: 54 tests (47 regression and channel-storage + 7 handoff).

Manual environments and exact results: none (no devices here). The go-live phone test in
DOMAIN_MOVE.md covers Android and iPhone, browser and installed.

Generated asset count / size changes:
- Offline shell (33 assets, unchanged count) 3,197,967 → **3,199,952** / 3,200,000 bytes (+1,985:
  index.html +2,064, metrics.js +54, app.js +9, sw.js −142). Headroom **48 bytes**; no budget change.
  The v56 shell diet (cpn.lines.geojson out of the eager shell, ~1.3 MB) restores headroom on rebase.
- First-party JS (`app.js` + `router.js` + `metrics.js` + `sw.js`) 145,058 → 144,979 / 150,000.
  `handoff.js` (16,858 bytes) is outside that formula — like feedback.js and what-we-collect.js it is
  not shell JS — but it does load on the map page (async, after app.js); counted, the total would be
  161,800.
- All approved runtime 11,392,172 → 11,414,239 / 11,450,000 (+handoff.js, +handoff.json, page edits).
- Release manifest 43 → 45 assets (`handoff.js`, `handoff.json`).

Preview URL, candidate commit, and preview verification (Tier 3): not deployed. Candidate is the tip
of local branch `agent/v56-domain-move` (after its rebase onto v55 + v56); it is meant for
https://preview.cyclingbuddysg.com/ once the
preview repository publishes there (DOMAIN_MOVE.md, step 3).

New service-worker version: `cbsg-v57` (feedback.js `APP_VERSION` matches).

Deployment HTTP verification: pending. `npm run release:verify-deployment` now verifies the new and the
legacy production URLs; `npm run health:production` checks both surfaces.

Known limitations or unverified areas:
- Real-device behaviour of an installed iPhone app's "Open" (which storage the out-of-scope view uses)
  is unknown; the copy/paste transfer link is the fallback, and the phone test checks both.
- Anyone can craft a transfer link. The receiver bounds the effect (whitelisted shapes, no markup in
  names, merge-only), but a crafted link can fill a rider's free saved/recent slots and settings they never set.
- Preview testers' `preview:` data on the old origin is not moved (the old preview path will redirect).
- Shell headroom on this base is 48 bytes; the rebase onto the v56 shell diet is what frees room.
- Firefox and WebKit ran locally with Playwright's own builds; real Safari/Chrome on phones did not.
- `handoff.js` (16,858 bytes) loads on every map-page visit but sits outside the first-party JS
  budget formula (app/router/metrics/sw); counted, first-party JS would be 161,837 bytes.
- The forward-recovery drill is flaky on this machine with either service worker (above).
- From the moment v57 is on `main` until `cyclingbuddysg-web` serves it, the scheduled health check
  fails (it now checks https://cyclingbuddysg.com/); the runbook does those steps in one sitting.
- Not in this change (other owners): the SEO plan's H1 and About-sheet links (index.html body, v55),
  `noindex` on feedback.html, app.js deep links.

Rollback commit, forward version, and procedure: while `accept` is false nothing moves, so v57 rolls
back like any release: a forward commit restoring the previous release's runtime with a new `VERSION`, promoted to
all surfaces (DNS and repositories can stay). After go-live, the kill switch is `accept:false` on
`cyclingbuddysg-web` (revert the flip commit; push to that repository first). Old data is never
deleted, so a fixed release re-merges. If the old address ever 301s, remove the custom domain that
caused it. Full table in DOMAIN_MOVE.md.

Founder actions, in order (details in DOMAIN_MOVE.md):
1. Vercel DNS: remove wildcard/default records; add the GitHub verification TXT and verify the domain at
   github.com/settings/pages; apex A ×4 and AAAA ×4, `www` and `preview` CNAME `jiaenlin.github.io`,
   CAA for letsencrypt.org if any CAA exists, Search Console TXT.
2. Create `JiaenLin/cyclingbuddysg-web` (empty). In it and in the preview repository: Pages source →
   GitHub Actions; custom domain `cyclingbuddysg.com` / `preview.cyclingbuddysg.com`; wait for the
   certificate; Enforce HTTPS. Never set a custom domain on `JiaenLin/cycling-buddy-sg` or
   `JiaenLin/jiaenlin.github.io`.
3. Merge `agent/v56-domain-move` through the protected PR flow (after v55 and v56 land); generate the
   `cbsg-v57` baseline. Do steps 3–6 in one sitting (health checks expect the new domain from here).
4. Push the SHA to the preview repository's `main`; verify deployment at the preview host.
5. Push the same SHA to `cyclingbuddysg-web` `main`; verify the new domain serves it (deployment
   verification, `curl` 200, `handoff.json` `{"accept":false}`, `www` 301 to the apex).
6. Only then fast-forward the old repository's `production` to the same SHA; confirm the old URL is
   still 200 and verify both surfaces; run the health workflow by hand.
7. Search Console: Domain property (DNS TXT) and the old URL-prefix property; submit the new sitemap;
   request indexing; Bing import; update the GitHub repository Website field, Reddit and TikTok.
8. Go-live phone test on Android and iPhone, browser and installed.
9. Flip: `handoff.json` → `{"accept":true}` plus its test pin, promoted the usual way.
