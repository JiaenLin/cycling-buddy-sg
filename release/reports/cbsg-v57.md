# Update report — cbsg-v57 domain move (handoff switched off)

Purpose: Prepare the move from https://jiaenlin.github.io/cycling-buddy-sg/ to
**https://cyclingbuddysg.com/** (preview: https://preview.cyclingbuddysg.com/) so that no rider loses
saved places and search ranking carries over. Ships with the handoff **off**
(`handoff.json` = `{"accept":false}`); the infrastructure and the switch are owner steps in
[docs/operations/DOMAIN_MOVE.md](../../docs/operations/DOMAIN_MOVE.md). Built on production
(`main` @ `a6b918c`, `cbsg-v56`) on branch `release/v57`: the ten domain-move commits from
`agent/v56-domain-move` (`488d7f3..1d101f6`, written on the old v50 candidate) replayed onto v55
(multi-stop, MTB) and v56 (shell diet), then the follow-ups listed below. Numbered **cbsg-v57**
because v51–v54 were used on preview, v55 is multi-stop + MTB and v56 the shell diet.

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
4. **Service worker** `cbsg-v57`, merged with v56's shell diet (details under "Merge onto v55 and
   v56"): `handoff.json` is never answered by the worker (same- or cross-origin). Navigations: only
   the app's own pages (scope root, `index.html`, `feedback.html`, `what-we-collect.html`) come from
   the shell; any other page in scope (the coming ride guides, `ride/…`, `zh/ride/…`) is network-first
   with an offline copy and is never answered with the app shell; an error page is never kept (SEO
   plan §6.7). v56's install (revalidating `no-cache` precache, best-effort `WARM` of CPN and
   rideable), shell list and `res.ok`-only same-origin caching are unchanged.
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
8. **Budget accounting:** `handoff.js` now counts as first-party JavaScript
   (`scripts/performance-budget.mjs`, `docs/operations/PERFORMANCE.md`). This exceeds the 150,000-byte
   limit; see "Budgets" below. No budget is raised in this change.

Change-risk tier: Tier 3

Tier justification and highest-risk file/behaviour: `sw.js` (navigation handling and a new bypass,
merged with v56's install and caching changes), a new runtime script that navigates riders between
origins, a new on-device key and two analytics events (privacy), release infrastructure and a
deployment workflow. Highest risk: the receiver (untrusted input written to storage before app.js
runs).

Production baseline commit / service-worker version: `main` @
`a6b918cbd262540775d1a72887a1f8c062fb063c`, `cbsg-v56`.

Commits on `release/v57` (oldest first; the first ten are the replayed domain-move commits, whose
subjects keep their original numbering):
1. `cbsg-v56: domain-move handoff to cyclingbuddysg.com, shipped switched off`
2. `cbsg-v56: release layout for the new domain; Pages workflow; verify checks` (conflicts:
   `deployment-assets.json`, `health-privacy.json`)
3. `cbsg-v56: tests for the domain-move handoff and its service-worker bypass` (conflict:
   `privacy-page.test.mjs`)
4. `cbsg-v56: domain-move runbook; channel, metrics and threat-model docs`
5. `cbsg-v56: one GoatCounter page path per channel on every host`
6. `cbsg-v56: runbook order — certificates before code, steps 3-6 in one sitting`
7. `cbsg-v56: do not report the old page's aborted loads when the handoff leaves`
8. `cbsg-v56: keep cancelled-load reports out of the handoff spec, not out of the app`
9. `cbsg-v57: renumber the domain move; SEO plan additions and SW navigation fix` (conflict: `sw.js`)
10. `cbsg-v57: update report for the domain move` (the source branch's report, replaced by this one)
11. `cbsg-v57: handoff spec fetches pages from the tree under test (baseURL)`
12. `cbsg-v57: count handoff.js as first-party JavaScript`
13. `cbsg-v57: runbook and metrics wording after the rebase onto cbsg-v56`
14. `cbsg-v57: update report on top of cbsg-v56` (this report)

Files changed (`git diff --stat a6b918c`): 40 files, +2,193 / −166.
- Runtime: `handoff.js` (new), `handoff.json` (new), `index.html`, `sw.js`, `metrics.js`, `app.js`
  (4 lines: `ping`, `markActive`, card text, `SHARE_URL`), `feedback.js` (APP_VERSION),
  `what-we-collect.html`, `sitemap.xml`, `robots.txt`, `llms.txt`.
- Release and tooling: `release/{channels,preview,deployment-assets,health-privacy,ownership,risk-tiers}.json`,
  `.github/CODEOWNERS`, `.github/workflows/{pages,operations}.yml`,
  `scripts/{verify,production-health,release-manifest,verify-deployment,performance-budget}.mjs`,
  `playwright.config.mjs`.
- Tests: new `tests/node/handoff.test.mjs` (13) and `tests/browser/handoff.spec.mjs` (7, in all four
  browser projects); two new tests in `tests/browser/sw-recovery.spec.mjs` (the kill switch is never
  cached; navigations outside the app's own pages are never answered with the shell); `channel-storage`,
  `metrics` and `privacy-page` unit tests extended for the new layout. No test was removed or weakened.
- Docs: `docs/operations/DOMAIN_MOVE.md` (new), `RELEASE_CHANNELS.md`, `PERFORMANCE.md`,
  `docs/data/METRICS.md`, `docs/security/THREAT_MODEL.md`, `README.md`, `LICENSE`.

Merge onto v55 and v56 (conflicts and how they were resolved; everything else applied cleanly and
line-for-line as on the source branch):
- `sw.js`: v56's install (`fresh()` = `{cache:'no-cache'}` precache, best-effort `WARM` of
  `data/cpn.lines.geojson` and `data/rideable.lines.geojson`), its `SHELL_ASSETS` (CPN lines out, MTB
  meta in, 33 assets) and its `if(res.ok) cache.put` in the same-origin branch are kept as they are.
  The domain move adds, in the fetch handler, the `handoff.json` bypass as the first rule after the
  method check, the host-aware `CHANNEL`, and the §6.7 navigation rule (which replaces the old "every
  other navigation gets index.html" fallback, and still caches `what-we-collect.html` on its first
  online view). The only textual conflict was the same `res.ok` line, added by both sides; one copy
  kept. `VERSION` = `cbsg-v57`.
- `release/deployment-assets.json`: both supplemental-asset notes kept (v56: CPN left the shell, MTB
  meta joined it; v57: `handoff.js` and `handoff.json` are online-only).
- `release/health-privacy.json`: v56's `goatcounterSettings` and `serverDerived` kept; the domain
  move's `handoff-out` / `handoff-in` payload note, `cbsg.migrated` and `pagePaths` added.
- `tests/node/privacy-page.test.mjs`: v55's `www.nparks.gov.sg` (MTB link, never contacted) kept;
  `handoff.js` added to the scanned files.
- `feedback.js` `APP_VERSION` `cbsg-v56` → `cbsg-v57`.

Follow-ups made on this branch (not on the source branch):
- `tests/browser/handoff.spec.mjs` fetched the pages it serves as both origins from a hard-coded
  `http://127.0.0.1:4173`. Run with another port, or with another checkout's server left on 4173, it
  silently tested that other tree. It now uses the run's `baseURL` (still 4173 by default). No
  assertion changed.
- `handoff.js` counted as first-party JavaScript (above).
- `DOMAIN_MOVE.md`: the release-manifest step names the real rollback commit (v56) instead of a
  `<v50 SHA>` placeholder; the whole-release rollback row names the v56 runtime and a `cbsg-v58`+
  forward version. `METRICS.md`: preview views on the old sub-path were counted under production
  "through cbsg-v56" (was "until v50").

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
- **handoff.js loads `<script async>` after app.js**: never precached (cached by the worker on first
  use after the first online load, like any same-origin file; with v56 only an ok response is kept),
  never blocks parsing, and everything it touches in app.js (`openModal`, `closeModal`, `toast`,
  `recording`) is feature-checked. All four still exist after v55's app.js refactor.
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
- **GoatCounter path** is set explicitly on every host: the same-host canonical had collapsed
  production views to `/cycling-buddy-sg/`, and without it a `?fbclid=…` would split the row. Side
  effect: old-sub-path preview views, previously counted under production, are now
  `/cycling-buddy-sg-preview/`.
- **handoff.js is first-party JavaScript for the budget.** The source branch left it outside the
  formula (like feedback.js and what-we-collect.js, which load on other pages). It loads on every
  map-page visit, so it is counted with the map page's scripts.

User-visible changes: none while the switch is off, except the share link/card now showing
cyclingbuddysg.com, and What we collect (both languages) describing the move, the two new counts, the
`cbsg.migrated` record and both hosts. A navigation inside the app's scope to a path that is not one
of the app's pages (for example a mistyped link) now gets the server's answer (GitHub Pages' 404)
instead of the cached app; online that was already the case for a first visit.

Behaviours intentionally unchanged: manifest `id`/`start_url`/`scope`; production key names; the old
address keeps serving the full app with HTTP 200; the opt-in update prompt; routing and data; v56's
shell contents, warm step and revalidating precache.

Data / schema / cache / privacy impact:
- New GoatCounter events `handoff-out`, `handoff-in` (name only, empty referrer); `handoff-in`
  replaces that load's page view.
- New on-device key `cbsg.migrated` (new address only): time of the last import; never sent.
- The carried data travels only in the URL fragment; it never reaches a server, CDN log, Referer or
  GoatCounter, and is removed from the address bar on arrival.
- The old address contacts https://cyclingbuddysg.com/handoff.json (GitHub Pages) on each online
  launch, and the feedback Worker when queued reports exist.
- Cache: `cbsg-v57-<channel>-shell/tiles`; `handoff.json` never cached; other in-scope pages (ride
  guides) kept in the shell cache after an ok online view.

Required gates for this tier: `npm run verify:all` in protected-main CI; preview deployment of the exact
SHA at the new preview host; the go-live phone test (DOMAIN_MOVE.md) before `accept:true`.

Automated checks and exact results: local, 2026-12-01, on `release/v57`, Playwright 1.61.1
with its pinned browsers (Chromium headless shell 1228, Firefox 1532, WebKit 2311). Browser projects
ran against this tree on a private port (127.0.0.1:4391, `reuseExistingServer: false`; `sw.js` on that
port checked to be `cbsg-v57` before each run), never against a server another checkout left on 4173.
- `npm run verify:deterministic`: verify **12/12** (`cbsg-v57`, 33 shell assets, the new "Domain move
  contract"); unit **96/96** (82 from v56 + 14 new); data reproducibility and freshness PASS (the 2
  known warnings, PCN 426 d and CPN 518 d); security PASS; governance PASS; performance **FAIL on
  `firstPartyJavaScript` only** (165,965 / 150,000; every other budget PASS; see "Budgets"). Before
  `handoff.js` was added to the count the whole gate passed (first-party JS 149,107 / 150,000).
- `verify:browser` (desktop-chromium, mobile-chromium, desktop-firefox, mobile-webkit; 58 tests each:
  51 from v56 + 7 handoff): run A **232/232**, run B **232/232**. No retries, no flakes.
- `verify:accessibility`: **16/16** and **16/16**.
- `verify:performance:browser`: **1/1** and **1/1**. Run A: appReady 1,666 ms, FCP 448 ms, LCP 448 ms,
  CLS 0.060, theme 15.6 ms, cold route 8,081 ms, warm route 536 ms. Run B: 1,625 / 440 / 440 / 0.060 /
  15.1 / 8,541 / 467 ms. All within budget (12,000 / 3,500 / 5,000 / 0.1 / 750 / 20,000 / 2,500).
- `verify:recovery`: **10/10** and **10/10** (v56's 8 plus the 2 domain-move tests). Then the whole
  recovery suite with `--repeat-each=12`: **120/120**.
- The forward-recovery drill flake the source branch reported (1 in 4 at load average ~35, drill
  without a tap delay) did not reproduce on this tree: 14/14 with v56's 750 ms "human-speed tap", and
  16/16 even with that delay set to 0 (load average 4–12). v56's de-flake is in place; with no
  failure to inspect, the cause is not confirmed beyond v56's analysis (a `SKIP_WAITING` posted the
  instant the page sees `installed` can be missed under load). No retry was added.
- The two domain-move worker tests guard the merged worker: with the `handoff.json` bypass removed
  the kill-switch test fails (4 requests expected, 3 reached the network: v56's same-origin branch
  cached the file); with v56's navigation rule put back the navigation test fails (the app shell is
  served for `/ride/northern-explorer-loop/`). Both pass on the final `sw.js`.

Manual environments and exact results: none (no devices here). The go-live phone test in
DOMAIN_MOVE.md covers Android and iPhone, browser and installed.

Budgets (`npm run verify:performance`, uncompressed bytes):

| Budget | v56 (`a6b918c`) | v57 | Limit | |
|---|---|---|---|---|
| offlineShell (33 assets) | 1,890,962 | 1,892,963 | 1,990,000 | PASS (97,037 free) |
| firstPartyJavaScript | 149,170 | **165,965** (149,107 without handoff.js) | 150,000 | **FAIL** (+15,965) |
| allApprovedRuntime | 11,420,710 | 11,442,793 | 11,450,000 | PASS (7,207 free) |
| installedCore | 11,362,609 | 11,384,699 | 12,000,000 | PASS |
| routingGraph | 7,632,088 | 7,632,088 | 8,000,000 | PASS |
| vendoredRuntime | 877,833 | 877,833 | 900,000 | PASS |

- Shell +2,001 bytes: index.html +2,064 (receiver, head), metrics.js +54, app.js +9, sw.js −126.
- First-party JS: handoff.js 16,858 bytes (6,725 gzip -9) is new; the rest of the JS is −63 bytes.
- All approved runtime +22,083 (handoff.js, handoff.json, page edits). Release manifest 45 → 47
  assets (`handoff.js`, `handoff.json`).
- **Raise needed before this lands:** `assetBytes.firstPartyJavaScriptMax` 150,000 → proposed
  **168,000** (+18,000, +12 %; 2,035 bytes free after v57), as its own Tier 2 change with an update
  report, merged before `release/v57` (`docs/operations/PERFORMANCE.md`: a budget may not be raised
  in the same change that exceeds it). Until then `npm run verify:performance`, and so
  `verify:deterministic` and `verify:all`, fail on this branch on that one line only. Not done to
  avoid it: moving `handoff.js` out of the count (it runs on every map-page visit), stripping
  comments or minifying (repo policy, as for v55), or loading the sender only on the old host (it
  also serves the new host's paste / round-trip UI).
- User impact of the raise: the sender is not in the shell; it is fetched once per version on the
  first online map load (~6.7 KB gzip over the wire, then from the worker's cache), parsed after
  app.js without blocking it. Timing budgets are measured below with it loaded.

Preview URL, candidate commit, and preview verification (Tier 3): not deployed. Candidate is the tip
of `release/v57` (after the budget raise lands and the branch is rebased onto it); it is meant for
https://preview.cyclingbuddysg.com/ once the preview repository publishes there (DOMAIN_MOVE.md,
step 4).

New service-worker version: `cbsg-v57` (feedback.js `APP_VERSION` matches).

Deployment HTTP verification: pending. `npm run release:verify-deployment` now verifies the new and the
legacy production URLs; `npm run health:production` checks both surfaces.

Known limitations or unverified areas:
- Real-device behaviour of an installed iPhone app's "Open" (which storage the out-of-scope view uses)
  is unknown; the copy/paste transfer link is the fallback, and the phone test checks both.
- Anyone can craft a transfer link. The receiver bounds the effect (whitelisted shapes, no markup in
  names, merge-only), but a crafted link can fill a rider's free saved/recent slots and settings they never set.
- Preview testers' `preview:` data on the old origin is not moved (the old preview path will redirect).
- Firefox and WebKit ran locally with Playwright's own builds; real Safari/Chrome on phones did not.
- The service-worker tests run on Chromium only (the recovery project is pinned there).
- From the moment v57 is on `main` until `cyclingbuddysg-web` serves it, the scheduled health check
  fails (it now checks https://cyclingbuddysg.com/); the runbook does those steps in one sitting.
- Not in this change (other owners): the SEO plan's H1 and About-sheet links (index.html body),
  `noindex` on feedback.html, app.js deep links.

Rollback commit, forward version, and procedure: while `accept` is false nothing moves, so v57 rolls
back like any release: a forward commit restoring the cbsg-v56 runtime
(`a6b918cbd262540775d1a72887a1f8c062fb063c`) with a new `VERSION` (`cbsg-v58` or later), promoted to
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
3. Land the first-party JS budget raise (separate PR), rebase `release/v57` onto it, and merge it
   through the protected PR flow; generate the `cbsg-v57` baseline (rollback `a6b918c…`). Do steps
   3–6 in one sitting (health checks expect the new domain from here).
4. Push the SHA to the preview repository's `main`; verify deployment at the preview host.
5. Push the same SHA to `cyclingbuddysg-web` `main`; verify the new domain serves it (deployment
   verification, `curl` 200, `handoff.json` `{"accept":false}`, `www` 301 to the apex).
6. Only then fast-forward the old repository's `production` to the same SHA; confirm the old URL is
   still 200 and verify both surfaces; run the health workflow by hand.
7. Search Console: Domain property (DNS TXT) and the old URL-prefix property; submit the new sitemap;
   request indexing; Bing import; update the GitHub repository Website field, Reddit and TikTok.
8. Go-live phone test on Android and iPhone, browser and installed.
9. Flip: `handoff.json` → `{"accept":true}` plus its test pin, promoted the usual way.
