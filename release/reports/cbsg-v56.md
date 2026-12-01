# Update report — cbsg-v56 shell diet

Purpose: Create durable headroom in the eager offline shell, which cbsg-v55 left with 3 bytes, ahead of
this quarter's domain move (now v57), Chinese UI, voice prompts and keep-awake. Move the CPN data
(`data/cpn.lines.geojson`, 1,313,340 bytes, 41 % of the shell) out of the eager precache into
cache-on-first-use, stop a first visit from downloading the shell twice, load the MTB lines only when
that layer is turned on, reset the budgets, and bump the service worker to `cbsg-v56`.

Change-risk tier: Tier 3

Tier justification and highest-risk file/behaviour: `sw.js` (install precache mode, shell contents,
new install-time warm step, what the runtime cache stores) and release contracts
(`release/performance-budgets.json`, `release/deployment-assets.json`, `scripts/verify.mjs`). Highest
risk: a rider who goes offline before CPN was ever cached, and the v55 → v56 update path; both have
recovery tests.

Production baseline commit / service-worker version: cbsg-v55 (`agent/v55-multistop-mtb` @ 48402f0,
being released as PR #58 then #59 `release/v55`). This branch's tree is v55 plus the commits below;
it will be rebased after the v55 squash-merge and then picks up the two CI fixes pushed to #59 (the
anchored NParks URL check in `verify.mjs`, and `channel-storage.spec.mjs` waiting for `map.loaded()`).

Commits on `agent/v56-shell-diet` (oldest first):
1. One line-layer helper in `addLayers` (−1,461 bytes of first-party JS).
2. CPN leaves the eager shell; install warms start-up map data; precache revalidates (`no-cache`);
   `VERSION` / `APP_VERSION` → `cbsg-v56`; verify, deployment assets, docs and recovery tests.
3. Budgets: `offlineShellMax` 3,204,400 → 1,990,000; `installedCoreMax` now measured.
4. Never cache a failed same-origin response; recovery-drill tests stabilised.
5. MTB lines load only when the layer is turned on; MTB meta joins the shell; map-error filter; more
   JS savings.
6. This report.

Files changed: `sw.js`, `app.js`, `feedback.js` (version only), `release/performance-budgets.json`,
`release/deployment-assets.json`, `scripts/verify.mjs`, `scripts/performance-budget.mjs`,
`tests/browser/sw-recovery.spec.mjs`, `tests/browser/regression.spec.mjs`, `DEPLOY.md`,
`docs/operations/PERFORMANCE.md`, `docs/security/THREAT_MODEL.md`, this report.

What changed and why:

1. CPN out of the eager shell, on the existing runtime path. `sw.js` already served same-origin
   files cache-first from this channel's versioned shell cache (`cbsg-<version>-<channel>-shell`) and
   stored what it fetched there; that is how `graph.json`, `rideable.lines.geojson` and the MTB lines
   were cached. CPN now takes that same path: it left `SHELL_ASSETS` and joined
   `supplementalRuntimeAssets`, so it is still hashed and HTTP-verified every release. No new cache,
   name scheme or handler.
   - The gap that path had: the very first page load happens before the worker controls the page,
     so on a first visit nothing the page fetched reached the worker's cache (rideable needed a
     second online visit before it worked offline). Install now *warms* the start-up map data
     (`WARM` = CPN, rideable) best-effort into the same versioned cache, so one online visit leaves
     both offline-ready. A failed warm is caught and never fails the install; the file is then cached
     on first use. `graph.json` and the MTB lines are cached on first use only (`verify.mjs` forbids
     warming them).
   - Versioning: the warmed files live in the versioned shell cache, so a new `VERSION` fetches them
     again and activate reaps the old cache. Nothing is migrated between versions, so a changed CPN
     can never be served stale from an old copy. Because the warm runs at install (online, in the
     background), an update applied later while offline still has CPN.
   - Offline before CPN was ever fetched: the app starts, routes and shows everything else; the CPN
     lines are simply absent (the Cycling paths row and its length still show, from the shell's
     `cpn.meta.json`). Nothing throws.
2. First visit no longer downloads the shell twice. Install used `{cache:'reload'}`, which bypasses
   the HTTP cache, so every shell file the page had just loaded was downloaded again. It now uses
   `{cache:'no-cache'}`: every file is still revalidated with the server, so a version bump can
   never precache stale files (the reason for `reload`), but an unchanged file comes back `304 Not
   Modified` and reuses the copy the page just loaded. GitHub Pages sends `ETag` (mtime-size) and
   `Last-Modified` with `Cache-Control: max-age=600` (checked against production on 2026-12-01).
   The warm step uses the same mode. `verify.mjs` now requires the revalidating mode and the
   best-effort warm instead of `reload`.
3. MTB lines are lazy (coordinator request after v55 CI). The layer is off by default, yet its
   20,873-byte lines were fetched at every start. The `mtb` source now starts empty and gets the
   lines the first time the rider turns the layer on, once; the worker caches them on that first use.
   `data/mtb.meta.json` (696 bytes), which the Layers row and the About length need at start-up,
   joins the other layer metas in the eager shell: without it the MTB row vanished offline whenever
   the first visit had loaded it before the worker took control. The shell still has 33 assets
   (−CPN lines, +MTB meta).
4. Bug fixed on the way: the worker's same-origin cache-first handler stored whatever came back,
   including a 404 or 503, so one failed request for the routing graph or any runtime data stood in
   for that file until the next version (pre-existing; moving CPN onto this path made it matter
   more). It now stores only `res.ok` responses; a failure is passed through and the next request
   tries again.
5. Map errors (coordinator request): an explicit MapLibre `error` listener logs exactly what
   MapLibre would by default, except MapLibre's own `AbortError` and anything after `pagehide` (loads
   the browser cancels while the rider leaves; reset on `pageshow` for back/forward cache). That is
   what mobile WebKit logged as console errors. Real errors, including offline load failures while
   the page is open, are still logged.
6. Genuine JS savings, all with identical output: fifteen hand-written line layers in `addLayers`
   share one `line()` helper (`map.getStyle().layers` byte-identical before and after in light and
   dark: 27 layers, same ids and order); one `saveBlob()` for the three download paths; one GPX
   builder for ride and route; `FRAME_PAD` reused for the other two `fitBounds` calls.

Measurements:

Static budgets (`npm run verify:performance`, uncompressed bytes):

| Budget | v55 | v56 | Limit before → after |
|---|---|---|---|
| offlineShell | 3,204,397 | 1,890,962 | 3,204,400 → **1,990,000** |
| firstPartyJavaScript | 149,961 | 149,170 | 150,000 (unchanged) |
| allApprovedRuntime | 11,421,501 | 11,420,710 | 11,450,000 (unchanged) |
| installedCore (newly measured) | 11,363,400 | 11,362,609 | 12,000,000 (unchanged) |

- Shell −1,313,435 bytes (−41 %): CPN lines −1,313,340, MTB meta +696, app.js −1,466, sw.js +675.
- First-party JS −791 bytes: app.js −1,466, sw.js +675. Headroom 39 → 830 bytes.
- CPN is accounted for where it now lives. All approved runtime (every release-manifest file) and
  installed core (everything the worker may keep for offline use) both still include it, so they
  change only by the JS saving.
- `installedCoreMax` was declared but never checked. `scripts/performance-budget.mjs` now computes
  it: all release assets except crawler-only files (`robots.txt`, `sitemap.xml`, `llms.txt`,
  `icons/og.png`), i.e. the shell, the warmed and first-use data (including CPN, the MTB lines and
  the 7.6 MB graph) and the pages cached after one view.

First visit (measured locally on a GitHub-Pages-like server: gzip, weak `ETag`, `Last-Modified`,
`Cache-Control: max-age=600`, 304 on revalidation; Pixel 7 profile, worker allowed, no request
interception because interception disables the HTTP cache; first-party bytes the server sent, from
page load until the worker controlled the page and the network went quiet; each run twice with
identical results):

| | v55 | v56 |
|---|---|---|
| Bytes over the wire (gzip) | 1,117,960 | **703,576** (−414,384, −37 %) |
| Decoded size of those responses | 5,301,367 | 3,535,560 (−33 %) |
| Requests / of which 304 | 55 / 0 | 55 / 19 |
| Files downloaded more than once | 18 (every shell file the page used) | 1 (`index.html`, cached as both `./` and `index.html`) |
| CPN in the worker's cache after the visit | yes (precached) | yes (warmed) |
| Rideable in the worker's cache after the visit | no | yes (warmed) |
| MTB lines downloaded | yes (at start-up) | no (only when the layer is turned on) |

The SEO audit's ~5.6 MB is the v55 decoded figure plus third-party requests (basemap style and
tiles, analytics), which this measurement excludes. v55 also re-downloaded the whole shell on every
update (`reload`); unchanged files are now 304s.

Budget reset (a decrease, so no raise process; recorded here):
- `offlineShellMax` = measured shell 1,890,962 + ~100 KB deliberate headroom, rounded →
  **1,990,000** (99,038 bytes free, 5.2 %). Reasoning: room for the planned Chinese UI strings,
  voice-prompt text and keep-awake code, while a new eager data file of CPN's size would still fail
  the gate and need a reported raise.
- This supersedes the temporary +4,400 raise (3,204,400; PR #58,
  `release/reports/offline-shell-budget-3.2044mb.md`), whose rollback note was "revert after the
  shell diet lands": the new limit is 1,214,400 bytes lower, so nothing needs reverting.
- `firstPartyJavaScriptMax` stays at 150,000; v56 uses 149,170 (830 bytes free for the domain move).
- `allApprovedRuntimeMax` (11,450,000; 29,290 free) and `installedCoreMax` (12,000,000; 637,391
  free) unchanged.

User-visible changes:
- First visit downloads about 414 KB less (37 %); the MTB lines are no longer downloaded unless the
  rider turns the layer on.
- Rideable paths work offline after the first online visit, not the second.
- Updates revalidate instead of re-downloading unchanged files.
- A momentary server error while loading the routing graph or map data no longer sticks until the
  next app update; the next attempt fetches it again.
- Otherwise nothing changes on screen. CPN looks, toggles and works offline after one online visit
  as before; the MTB layer works offline once it has been turned on online. New edge cases: if a
  rider is offline before CPN was ever cached (first visit cut off, or a failed warm), the CPN lines
  are missing until the next online start; turning MTB on offline before it was ever loaded leaves
  that layer empty. The app, routing and every other layer still work in both cases.

Behaviours intentionally unchanged: every map layer's spec, order and toggle; routing; GPX and share
output; the opt-in update prompt; per-channel cache isolation and reaping; tile cache cap; the What we
collect page (no storage or host change); data files and their hash locks.

Data / schema / cache / privacy impact: no data or schema change. Cache: new
`cbsg-v56-<channel>-shell/tiles`; the shell cache holds 33 precached files, up to 2 warmed files and
first-use files (graph, postcodes, MTB lines, pages). No new storage key, host or network call.

Required gates for this tier: `npm run verify:all` in protected-main CI (deterministic, browser on
Chromium, Firefox and WebKit, accessibility, performance, recovery); preview deployment of the exact
SHA; real Android and iPhone checks of the v55 → v56 update, CPN offline, and MTB on/off offline.

Automated checks and exact results (local, 2026-12-01, Playwright 1.61.1 with pinned Chromium
headless shell 1228, Firefox 1532, WebKit 2311, private port):
- `npm run verify:deterministic`: PASS. verify 11/11 (`cbsg-v56`, 33 shell assets, CPN warmed not
  precached, MTB lines and graph never warmed, revalidating precache); unit 82/82; data
  reproducibility and freshness PASS (2 warnings: PCN 426 days, CPN 518 days, unchanged); security
  PASS; governance PASS; performance PASS (shell 1,890,962 / 1,990,000; first-party JS 149,170 /
  150,000; all approved runtime 11,420,710 / 11,450,000; installed core 11,362,609 / 12,000,000).
- Browser (`verify:browser` projects: desktop-chromium, mobile-chromium, desktop-firefox,
  mobile-webkit; 51 tests each): two full runs, 204/204 and 204/204 (408/408), no retries, no
  flakes. All four engines ran locally.
- Recovery (recovery-chromium, 8 tests: the 2 existing drills, plus CPN offline after one visit,
  offline cold start without CPN, v55 → v56 update, failed CPN warm, MTB turned on once then
  offline, MTB turned on offline when never fetched): 8/8 and 8/8; earlier, during development,
  24/24 over four repeats of the CPN/update set.
- Accessibility (desktop + mobile): 16/16.
- Performance (performance-chromium, Pixel 7 / Fast 4G / 4x CPU): 1/1. appReady 1,590 ms, FCP
  408 ms, LCP 408 ms, CLS 0.060, theme 14 ms, cold route 8,440 ms, warm route 353 ms.
- Layer specs: `map.getStyle().layers` identical before and after the `line()` helper, light and
  dark (ad-hoc Chromium check).
- First visit: as in the table above (ad-hoc measurement, twice, identical).

Manual environments and exact results: none (no devices here).

Generated asset count / size changes: shell assets 33 (CPN lines out, MTB meta in); release manifest
45 assets (unchanged). Sizes above.

Preview URL, candidate commit, and preview verification (Tier 3): not deployed. After v55 is
squash-merged, rebase `agent/v56-shell-diet` onto `main`, deploy that SHA to
https://jiaenlin.github.io/cycling-buddy-sg-preview/ and check there: a cold first visit in DevTools
shows the shell files as 304 on the worker's install and no MTB lines request; Application → Cache
Storage shows `cbsg-v56-preview-shell` with `data/cpn.lines.geojson`; airplane mode after one visit
still draws the cycling paths; MTB turned on once online still draws in airplane mode.

New service-worker version: `cbsg-v56` (feedback.js `APP_VERSION` matches).

Deployment HTTP verification: pending (`npm run release:verify-deployment` after the preview deploy;
CPN is now verified as a supplemental asset and the MTB meta as a shell asset).

Known limitations or unverified areas:
- `no-cache` precaching relies on the server's validators. GitHub Pages sends a weak `ETag`
  (mtime-size) and `Last-Modified`; a CDN edge serving a stale copy would affect `reload` equally.
- The first-visit measurement is local, against a server that mimics GitHub Pages' headers; real
  CDN and mobile-network timing were not measured.
- If a rider turns MTB on in the first seconds of their very first visit, before the worker takes
  control, the lines come from the network but are not stored; the next turn-on stores them.
- The service-worker recovery tests run on Chromium only (the drill is pinned there); Firefox and
  WebKit run the regular browser suite with service workers blocked, as before.
- The existing forward-recovery drill was flaky before this change (3 of 8 runs failed locally with
  the v55 worker): Chromium can ignore a `SKIP_WAITING` posted the instant the page sees
  `installed`. The drill now taps at human speed (750 ms), like a rider tapping the update pill; no
  assertion was relaxed. The app never posts that fast (it waits for a tap), and if a tap were ever
  ignored the pill reappears on the next load because the worker is still waiting.
- The docs change to `docs/security/THREAT_MODEL.md` (mitigation wording) is pending the owner's
  next threat-model review.

Rollback commit, forward version, and procedure: do not redeploy an old cache version. To undo,
revert these commits in a forward release with the next unused version (`cbsg-v58` or later; v57 is
the domain move), which restores CPN to the shell and `reload`. That shell is ~3.2 MB, so the
rollback must also restore `offlineShellMax` to at least 3,204,400 (the v55 level, already approved
in PR #58). No data rollback is involved.

Decisions for the CEO / founder: none required. Optional: precache `index.html` under one URL only
(saves ~8 KB on a first visit; `verify.mjs` currently requires both `./` and `index.html`, so it is
left alone here).
