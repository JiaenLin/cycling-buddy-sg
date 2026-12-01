# Update report — cbsg-v50 release candidate

Purpose: Integrate five parallel sprint branches into one release candidate, reconcile them so the
privacy page tells the truth about the merged code, fix the cold-start locate race behind a flaky
browser test and the dark-mode feedback background, add a plain Telegram updates link, and bump
the service worker to `cbsg-v50`.

1. `agent/ops-unblock` (8a93dab): production health derives expected asset hashes from the release
   manifest of the production-branch commit instead of a hand-pinned cbsg-v21 baseline. Gardens by
   the Bay Bay South closure re-verified 2026-12-01 (`release/data-sources.json`). Release tooling only.
2. `agent/channel-storage` (d745781): production and preview share one origin, so every preview
   localStorage key is namespaced `preview:` through `STORE_NS` / `storeKey()` in app.js and
   feedback.js (production keys unchanged, no migration). A unit test fails if first-party code
   calls localStorage without `storeKey()`.
3. `agent/feedback-hardening` (d7e3710, 00bfd51): feedback Worker gets D1 fixed-window rate limits
   (hashed, daily re-keyed network buckets), bearer-token admin auth (`?key=` refused), an
   exact-match CORS allowlist (jiaenlin.github.io, cyclingbuddysg.com, preview.cyclingbuddysg.com),
   offline Worker tests; feedback.js shows 429/400 messages, keeps rate-limited reports queued and
   keeps an invalid draft for the rider to fix.
4. `agent/weekly-active` (09d1326): new `metrics.js` (33rd shell asset) counts weekly active
   riders and four-week retention with GoatCounter events `active-week`, `first-active`,
   `retained-w4`; on-device `cbsg.active` record via `storeKey()`; preview events prefixed
   `preview/`; every event sends an empty referrer; `release/health-privacy.json`
   `productAnalytics` lists the nine allowed event names.
5. `agent/what-we-collect` (a8ce9e4): plain-language "What we collect" page (English and 简体中文)
   with the free-forever pledge, linked from About; the service worker serves the page as itself and
   caches it after one online view (kept out of the eager shell); sitemap, llms.txt and
   deployment-assets updated; a unit test keeps the page matched to the code.
6. Telegram: About now has "Get updates on Telegram" linking to https://t.me/cyclingbuddysg — a
   plain link (new tab, `rel="noopener"`), no Telegram script or widget, so no new connection
   unless the rider taps it.

Change-risk tier: Tier 3

Tier justification and highest-risk file/behaviour: `npm run risk:classify` reports Tier 3
(`sw.js`, new shell asset `metrics.js`, `release/*`, `worker/`, privacy contracts). Highest risk:
the service-worker shell change (33 assets, new navigation route for what-we-collect.html) and the
new analytics events, which are a privacy change under `docs/data/METRICS.md`.

Production baseline commit / service-worker version: `main` @ 89fcf38, `cbsg-v49`.

Files changed (by area, `git diff --stat main`):
- Runtime: `app.js`, `metrics.js` (new), `feedback.js`, `feedback.css`, `index.html`, `sw.js`,
  `what-we-collect.html/.css/.js` (new), `sitemap.xml`, `llms.txt`.
- Worker: `worker/index.mjs`, `worker/schema.sql`, `worker/migrations/0001_rate_limit.sql` (new),
  `worker/wrangler.toml`, `worker/README.md`.
- Release contracts: `release/channels.json`, `release/data-sources.json`,
  `release/deployment-assets.json`, `release/health-privacy.json`, `release/ownership.json`,
  `release/regressions.json`, `release/reliability-objectives.json`, `release/risk-tiers.json`,
  `release/security-review.json`, `.github/CODEOWNERS`.
- Tooling: `scripts/verify.mjs`, `scripts/production-health.mjs`, `scripts/health-evaluator.mjs`,
  `scripts/release-manifest.mjs`, `scripts/performance-budget.mjs`, `playwright.config.mjs`.
- Tests: new `tests/node/{release-assets,channel-storage,feedback-worker,metrics,privacy-page}.test.mjs`
  and `tests/browser/channel-storage.spec.mjs`; additions to `tests/browser/regression.spec.mjs`,
  `tests/browser/sw-recovery.spec.mjs`, `tests/accessibility/accessibility.spec.mjs`,
  `tests/node/health-evaluator.test.mjs`. No test was removed or weakened.
- Docs: `docs/data/METRICS.md` (new), `docs/security/THREAT_MODEL.md`,
  `docs/operations/{RELEASE_CHANNELS,RELIABILITY,COLD_START,INCIDENT_RESPONSE}.md`, `README.md`,
  `SECURITY.md`.

Integration notes (conflicts and reconciliation):
- `app.js`: branches 2 and 4 both defined `STORE_NS` / `storeKey`; git auto-merged both copies (a
  duplicate `const` SyntaxError). Kept exactly one: the commented block with the preview
  saved-places seed after the weather state.
- `feedback.js`: hardening logic kept with every key routed through `storeKey()`.
- `THREAT_MODEL.md`, `security-review.json`, `ownership.json`, `CODEOWNERS`, `index.html`: both
  sides kept (data-flow diagram now shows GoatCounter event names and the Worker; all accepted
  risks retained; owners for `worker/`, `metrics.js`, `docs/data/METRICS.md`).
- `what-we-collect.js` read the raw `theme` key, so on preview it showed production's theme. It now
  carries the same helper, and the channel-storage test scans supplemental first-party pages too.
- The privacy-page test forbade the Worker from reading any IP; the hardened Worker reads
  `cf-connecting-ip` to derive a truncated, daily re-keyed HMAC bucket. The test now pins that IP use
  to the HMAC bucket and requires the page to disclose it, instead of being deleted.
- `scripts/verify.mjs` now also checks that `feedback.js` `APP_VERSION` equals `sw.js` `VERSION`.

User-visible changes:
- About: "Visits and weekly use are counted without names, device IDs or location — no cookies, no
  accounts" (was "no personal data", broader than the page supports); links to What we collect, the
  pledge and Telegram updates.
- What we collect: the three weekly counts are described as live (event name only, no device ID,
  no referrer, no GoatCounter session, sent at most once a week / once ever); event counts no longer
  include the referring website; "What stays on your phone" lists the two week labels; the feedback
  section discloses the hashed rate-limit code and that reports also wait on the phone when the
  service is busy. The 简体中文 section matches.
- Tapping locate during a slow cold start now keeps the location lock and stays on the rider
  (previously the first island fit could land afterwards, drop the lock and zoom out).
- Feedback page: dark background in dark mode (light mode unchanged); rate-limit and invalid-report
  messages from the hardened Worker.

Behaviours intentionally unchanged: routing, data, map layers, production localStorage key names,
page-view counting, the opt-in update prompt, feedback moderation-before-publish, the vendored
GoatCounter script.

Data / schema / cache / privacy impact:
- New GoatCounter events `active-week`, `first-active`, `retained-w4` (Tier 3 privacy change; see
  `docs/data/METRICS.md`); all events now send an empty referrer.
- New on-device key `cbsg.active` (`preview:cbsg.active` on preview): two ISO-week labels, never sent.
- Preview keys move to `preview:*`; first preview visit copies production saved places once.
- D1: new `rate_limit` table (migration 0001); feedback ids now generated by the Worker.
- Cache: new `cbsg-v50-<channel>-shell/tiles`; `what-we-collect.html` cached on first online view.

Required gates for this tier: `npm run verify:all` (deterministic, browser on Chromium/Firefox/
WebKit, accessibility, performance, recovery) in protected-main CI; preview deployment of the exact
candidate SHA; real Android and iPhone smoke tests including the v49 → v50 update prompt.

Automated checks and exact results (local, 2026-12-01, Playwright 1.61.1 with an installed
Chromium 1243 headless shell via `PLAYWRIGHT_CHROMIUM_EXECUTABLE`):
- `npm run verify:deterministic`: PASS — verify 11/11, unit 72/72, data reproducibility and
  freshness PASS (2 warnings: PCN 426 d, CPN 518 d old), security PASS, governance PASS,
  performance PASS.
- `npm run verify:unit`: 72 passed, 0 failed, 0 skipped (the cbsg-v21 manifest reproduction ran
  against full history).
- Chromium regression (desktop-chromium + mobile-chromium, regression + channel-storage specs),
  three full runs: 94/94, 94/94, 94/94 passed (282/282, no retries, no flakes) on a heavily
  loaded machine (load average about 15).
- Accessibility (accessibility-desktop + accessibility-mobile): 12/12 passed.
- Performance (performance-chromium, Pixel 7 / Fast 4G profile): 1/1 passed.
- Recovery (recovery-chromium): 2/2 passed (forward-recovery drill; What we collect served as itself
  and offline after one view).
- Not run locally: desktop-firefox and mobile-webkit (installed Firefox/WebKit builds do not match
  Playwright 1.61.1); they must pass in CI.

Flaky test finding ("the locate FAB exits location mode…", 3 of ~6 full runs on weekly-active):
a real race, not test noise. `openArtifact` returns after `style.load`, but the one-time island fit
waits for map `load` and `pcn.meta.json`. When that fit landed after the locate tap, MapLibre's
GeolocateControl treated the non-geolocate camera move as a user pan and dropped ACTIVE_LOCK to
BACKGROUND, so the test's ACTIVE_LOCK poll never completed. Weekly-active's extra script shifted the
timing enough to expose it. Reproduced deterministically by holding `pcn.meta.json` until the lock
was taken (lock lost, zoom back to 10.96). Fixed in `tryFit()` (skip the first fit when location is
already running); the original test is unchanged and a new deterministic regression test covers
the late fit.

Manual environments and exact results: none yet (no devices in this environment). See founder
actions below.

Generated asset count / size changes:
- Shell assets 32 → 33 (`metrics.js`); release manifest (shell + supplemental, as derived by
  `releaseAssetsAtCommit`) 39 → 43 assets: `metrics.js` plus the three what-we-collect files.
- Offline shell 3,188,397 → 3,197,967 bytes (+9,570: metrics.js +5,115, app.js +1,950,
  feedback.js +1,618, sw.js +432, index.html +360, feedback.css +95) against the 3,200,000 budget.
  No budget change was needed. Headroom is now 2,033 bytes (0.06 %), so the next shell change will
  need savings or an owner-approved raise under `docs/operations/PERFORMANCE.md`.
- All approved runtime 11,359,207 → 11,392,172 / 11,450,000; first-party JS 137,561 → 145,058 /
  150,000.

Preview URL, candidate commit, and preview verification (Tier 3): not yet deployed. Candidate is
the tip of local branch `agent/v50-candidate`; deploy that exact SHA to
https://jiaenlin.github.io/cycling-buddy-sg-preview/ and verify there before promotion.

New service-worker version: `cbsg-v50` (feedback.js `APP_VERSION` matches).

Deployment HTTP verification: pending (`npm run release:verify-deployment` after the preview deploy;
`npm run health:production` follows the production branch automatically after promotion).

Release dependency — feedback Worker: deploy the hardened Worker (worker/README.md checklist:
apply `migrations/0001_rate_limit.sql`, rotate `ADMIN_KEY`, optionally set `RATE_LIMIT_SALT`,
`wrangler deploy`, smoke test) with or before promoting v50. The v50 privacy page describes the
hardened Worker (hashed rate-limit code deleted within about two hours), and moderation moves to
`Authorization: Bearer`: the admin API refuses `?key=` once the new Worker is live, so any saved
admin command or bookmark that passes the key in the URL must change at the same time. There is no
admin web page in this repository; moderation is the curl API in worker/README.md. The PWA client
itself also works against the old Worker.

Known limitations or unverified areas: Firefox and WebKit browser projects and all real-device
checks are unverified locally. Threat-model and security-review additions are pending owner
sign-off. Shell budget headroom is 2,033 bytes. Weekly-active cohorts in the first ~4 weeks after
release mix in returning riders (see METRICS.md).

Rollback commit, forward version, and procedure: do not redeploy an old cache version. If v50
misbehaves, restore the v49 runtime content in a new forward commit with `sw.js` `cbsg-v51`
(`git revert -m 1` of the five merges plus the v50 reconciliation commits, then bump), verify the
broken → recovery update on preview, and promote that SHA. The Worker rolls back independently with
`wrangler rollback`; its `rate_limit` table is additive and can stay.

Founder actions before and at release:
1. Deploy the feedback Worker per worker/README.md (migration, rotate `ADMIN_KEY`, deploy, smoke
   test on all three origins) with or before promoting v50; switch moderation commands to bearer.
2. GoatCounter settings: timezone Asia/Singapore; weeks start on Monday (untick "Sunday starts the
   week"). Read production rows without the `preview/` prefix.
3. Sign off the 2026-12-01 threat-model and security-review additions (`reviewedAt` still
   2026-07-18) and run the event-triggered governance review (new analytics events, D1 schema
   change); scheduled policy review is due 2027-01-18.
4. Data review dates: Bay South closure re-review due by 2027-03-31; CPN snapshot fails the release
   gate from 2027-02-22 and PCN from 2027-05-25 unless re-captured.
5. Deploy the exact candidate SHA to preview, run CI (including Firefox/WebKit), then on a real
   Android phone and iPhone: v49 → v50 update prompt; locate tapped immediately on a cold start
   keeps the lock; feedback page in dark mode; What we collect in both languages and offline after
   one view; About Telegram link opens a new tab; planning a route shows `preview/active-week` and
   `preview/first-active` on GoatCounter; a feedback submission from preview reaches the new Worker;
   preview leaves production saved places, theme and any ride in progress untouched.
6. Promote the same SHA to `production` by fast-forward and re-check it live.
