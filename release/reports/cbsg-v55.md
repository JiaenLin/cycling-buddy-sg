# Update report — cbsg-v55 release candidate

Purpose: Bring three commits that were pushed straight to the preview repo months ago, bypassing
`main` and CI, into the main line on top of the v50 release candidate, review them as a new pull
request, fix what the review found, keep them inside the release gates, and correct the "What we
collect" page about what GoatCounter derives from each visit.

The preview-only commits (saved as `archive/preview-v54-multistop-mtb`, tip 2660ef1, merge base with
`main` f126eef):

1. 902d9d3 (preview cbsg-v51): mountain-bike trail layer — OSM `route=mtb` relations plus graded
   singletrack, `build/build_mtb.mjs`, `data/mtb.lines.geojson`, `data/mtb.meta.json`.
2. 546cfb7 (preview cbsg-v53): multi-stop route planner ("Add stop").
3. 2660ef1 (preview cbsg-v54): multi-stop offers Best / Balanced / Fastest.

39f8458 on the archive branch duplicates `main`'s v49 commit 89fcf38 and was skipped. Preview used
v51–v54, so this release is `cbsg-v55`.

Change-risk tier: Tier 3

Tier justification and highest-risk file/behaviour: `node scripts/classify-risk.mjs --base
agent/v50-candidate` reports Tier 3 (`router.js`, `sw.js`, `release/*`, `scripts/*`, privacy
contract). Highest risk: `router.js` `routeThree`, which every route uses. Its two-point path is
unchanged by construction and was checked to give byte-identical results to v50 on 72 island-wide
point pairs (coordinates, segments, metrics and directions). Second: the GO-mode stop and arrival
logic in `app.js`.

Production baseline commit / service-worker version: production is `main` @ 89fcf38, `cbsg-v49`.
This candidate is built on the v50 release candidate `agent/v50-candidate` @ 488d7f3 (`cbsg-v50`,
PR #57), whose tree is what will be squash-merged to `main`. Ship v50 first; v55 is on top of it.

Commits on `agent/v55-multistop-mtb` (oldest first):

1. Port of 902d9d3 (MTB layer), conflicts resolved.
2. Port of 546cfb7 (multi-stop), conflicts resolved; the unreported budget raise left out.
3. Port of 2660ef1 (Best / Balanced / Fastest for multi-stop), conflicts resolved.
4. What we collect: what GoatCounter derives from each visit (EN + 中文).
5. MTB provenance recorded like the other sources (review record, freshness, hash lock).
6. Review fixes for multi-stop and MTB, accessibility, and byte savings in existing code.
7. Budget: `offlineShellMax` 3,200,000 → 3,204,400, with its own report (Pending: CEO sign-off).
8. Version bump to `cbsg-v55` and this report.

Files changed (`git diff --stat agent/v50-candidate`, 23 files):
- Runtime: `app.js`, `router.js`, `index.html`, `style.css`, `sw.js` (version only), `feedback.js`
  (version only), `what-we-collect.html`; new data `data/mtb.lines.geojson`, `data/mtb.meta.json`.
- Builder: `build/build_mtb.mjs` (new; needs a live Overpass fetch).
- Release contracts: `release/data-sources.json`, `release/deployment-assets.json`,
  `release/health-privacy.json`, `release/performance-budgets.json`,
  `release/reports/offline-shell-budget-3.2044mb.md` (new), this report.
- Tooling: `scripts/verify.mjs` (MTB data contract), `scripts/data-reproducibility.mjs` (MTB hash
  lock).
- Tests: new `tests/node/multi-stop-router.test.mjs`; additions to
  `tests/browser/regression.spec.mjs`, `tests/accessibility/accessibility.spec.mjs`,
  `tests/node/privacy-page.test.mjs`.
- Docs: `docs/data/METRICS.md`.

Integration notes (conflicts and how they were resolved):
- `sw.js` `VERSION` and `feedback.js` `APP_VERSION` conflicted in all three ports (preview v51,
  v53, v54 against v50). Kept v50 through the ports and bumped once to `cbsg-v55` at the end;
  `verify.mjs` checks they match.
- `index.html` About, Data & maps paragraph: v50 rewrote the privacy line and added the What we
  collect, pledge and Telegram links; the preview added the MTB attribution sentence. Kept v50's
  paragraphs and inserted the MTB sentence.
- `app.js` `computeRoute`: v50 added `markActive()` beside `ping('route-planned')`; the preview
  split the function into point-to-point and multi-stop branches. Resolved by keeping both calls,
  then (review) collapsing to one Router call so the counting happens once per plan.
- `release/performance-budgets.json`: the preview raised `offlineShellMax` to 3,216,000 and
  `firstPartyJavaScriptMax` to 156,000 without the report the change rule requires. Not carried
  over; see Budgets below.
- v50's `storeKey()` rule: the ported code adds no localStorage access (multi-stop and the MTB
  toggle are session state only), so nothing needed routing through `storeKey()`; the
  channel-storage and privacy-page key scans pass.
- v50's `tryFit` cold-start locate fix: untouched; its regression test passes.

Review findings in the preview-only code, and the fixes:
- Best / Balanced / Fastest could be mislabelled. v54 picked best, balanced and fastest per leg and
  stitched the picks, but a trip's path share is weighted by leg length, so the stitched "Best
  coverage" was not guaranteed the highest path share overall (a short-leg choice can raise
  another option's total). `router.js` `routeThree(start, end, vias)` now routes each candidate as
  a whole start → stops → end trip at one penalty and applies the existing picks and gates
  (Balanced only if different; Fastest only if it saves more than max(200 m, 8 %)) to whole trips.
  Same routing cost (8 A* runs per leg). `app.js` lost its copy of the sweep, picks and gates.
- A loop ride (destination = start, the commonest multi-stop ride) "arrived" the moment GO started,
  because arrival only checked the distance to the route's last point. Arrival now waits until
  every stop is reached, and stops tick off strictly in order (passing stop 2 first does not
  count).
- Stop callouts measured from the tapped point; a stop set up to 250 m off the network could never
  be "reached" (35 m). They use the stop's point on the route.
- Reached flags were stored on the stop list and never reset, so after one GO the next GO's reroute
  skipped those stops. Reached state now lives on the route's stops and GO re-arms it. Reroutes keep
  the rider's stop numbers and names instead of renumbering from 1.
- A stop that snapped to the same graph node as the point before it failed the whole plan with "No
  route found". Zero-length legs are allowed now.
- After "Add stop" the old A → B route and its GO button stayed live with no destination (GO would
  navigate to what is now stop 1, and rerouting was disabled). The stale route is cleared until the
  new destination is set, and saved/recent place chips appear, as the hint promises.
- Dragging a stop kept its old place name; it now becomes "Dropped pin", like the start and
  destination. "Add stop" is hidden and ignored while GO is running. A stop with no path nearby now
  gets "No cycling path near there". The destination of a multi-stop trip is added to Recent, as
  for a two-point trip.
- About said only point-to-point trips offer Balanced and Fastest, which v54 made untrue.
- Accessibility: the move and remove buttons all read "Move stop earlier" / "Remove stop"; they
  now name the stop ("Move stop 2 earlier", "Remove stop 2"). Reordering or removing rebuilt the
  rows and dropped keyboard focus on the page; focus now stays on the moved stop, or moves to the
  next control after a removal. Pressing Add stop hid the focused button; keyboard activation now
  carries focus to the destination field (taps do not, so the phone keyboard does not cover the
  map). Stop markers read "Stop N marker — drag to move". The stop field said "or tap the map",
  but taps set the destination; removed. The planner hint (`#rtHint`) is `role="status"`, so the
  next step is announced to screen readers.
- MTB layer: OSM names in the popup are escaped (now tested); the popup uses the theme colour
  variable; the About text said trails are in "nature reserves", where cycling off designated
  trails is prohibited — it now says the nature parks by Bukit Timah (Chestnut, Dairy Farm,
  Zhenghua), which is where the data is.
- MTB provenance: no review record, freshness entry or hash lock. Added: `release/data-sources.json`
  `mtb` now carries the OSM relation ids, `productionSha256`, where the ODbL attribution appears
  (About, Data & maps, with "© OpenStreetMap contributors"), the delivery mode, and a dated,
  honest review record; `freshness.sources.mtb` has capturedOn 2026-08-22 with warn 180 / fail 365
  days (trails open, close and realign faster than the PCN); `scripts/data-reproducibility.mjs`
  hash-locks the file and requires the licence, review record and freshness entry.
- MTB delivery: the data stays a supplemental runtime asset (fetched with the map, then cached by
  the service worker), not part of the eager offline shell. It is an overlay you need to be online
  to explore anyway, and precaching it would cost 33,416 shell bytes.

User-visible changes:
- Multi-stop planning: "Add stop" turns the current destination into a stop and opens a new final
  destination; up to 5 stops, each reorderable and removable, with numbered draggable markers. The
  whole trip gets Best coverage / Balanced / Fastest options, one turn-by-turn list with a "Stop N
  · name" row at each stop, combined distance, path share, road warning, weather, GPX and share
  image. GO calls out each stop in order, arrives only after the last one, and reroutes through
  the stops still ahead, keeping the chosen option.
- Mountain-bike trails layer (34.6 km: 4 named routes — Gangsa Loop, Gangsa Trail, Dairy Farm,
  Chestnut Trail — plus 37 graded singletrack segments at Chestnut and Pulau Ubin's Ketam Bike
  Park), on by default, with its own Layers row, a tap popup with length and
  difficulty, and About text and attribution.
- A destination set by tapping the map shows "Dropped pin" in the field, like the start.
- The browser's own search-clear (×) is hidden in planner fields; the app's Clear and remove
  controls remain.
- What we collect (English and 简体中文), Visit counts: now says GoatCounter works out two things
  on its servers from each count: the browser and system name (for example "Safari, iOS") from the
  User-Agent, which it does not store, and an 8-hour session so a reload counts once, made from the
  IP address and User-Agent with a secret value it keeps changing, not a device ID and not stored
  as an IP. The weekly counts are still sent without a session. Country and language are not
  claimed (Country is being switched off; Languages is off). `release/health-privacy.json` records
  the settings, `docs/data/METRICS.md` notes it, and the privacy-page test pins the wording in both
  languages.

Behaviours intentionally unchanged: two-point routing (identical output), the six GoatCounter
event names and nine-name contract, the on-device keys, the third-party hosts, the 33 shell assets
and the service-worker caching strategy, the Layers panel's labels, order and toggles (now built by
one function), and the v50 locate and storage fixes.

Data / schema / cache / privacy impact:
- New data `data/mtb.lines.geojson` (32,798 B) and `data/mtb.meta.json` (618 B), OSM ODbL,
  supplemental runtime assets (release manifest 43 → 45 assets), cached in this channel's shell
  cache on first fetch. Data contract in `verify.mjs`; hash lock, review record and freshness in
  `release/data-sources.json`.
- No new localStorage key, cookie or host. Multi-stop stops and the MTB toggle are not stored.
- Counting: a multi-stop plan is one `routeThree` call and sends `route-planned` and
  `markActive()` once, never per leg (browser test counts the pings). Like a two-point plan, an
  edit that re-plans (adding the next destination, dragging, reordering) is a new plan.
- Privacy page: wording fix only; no change in what the app sends.
- Cache: new `cbsg-v55-<channel>-shell/tiles` caches; the older ones are reaped on activate.

Budgets (`npm run verify:performance`, bytes):

| Budget | v50 candidate | Ported as-is | v55 | Limit |
|---|---|---|---|---|
| offlineShell | 3,197,967 | 3,217,524 | 3,204,349 | 3,200,000 → 3,204,400 |
| firstPartyJavaScript | 145,058 | 161,633 | 149,926 | 150,000 (unchanged) |
| allApprovedRuntime | 11,392,172 | 11,445,145 | 11,433,300 | 11,450,000 (unchanged) |

- Stayed within budget without a raise: first-party JavaScript and all approved runtime. Savings
  that did not weaken anything: MTB data kept out of the shell; multi-stop reuses `router.js`
  instead of a second copy of its logic; the six copy-pasted extra-layer legend rows share one
  builder with identical markup and behaviour; five identical popup constructions share one helper;
  dead code removed (empty `updateThemeMeta`, unused `WX_ADVICE`, unused `.rt-opt`, `.rt-key`,
  `.dk-loop` and `.wx-adv` CSS). Together these took first-party JS from 161,633 (ported as-is) to
  149,926.
- Raise still needed: the offline shell. v55 is 3,204,349 bytes, 4,349 over 3,200,000. The
  smallest raise that fits, rounded up to the next 100 bytes, is **3,204,400** (51 bytes headroom),
  in its own commit with `release/reports/offline-shell-budget-3.2044mb.md`.
  - Measured: shell +6,382 B raw / +3,703 B gzip over v50 (app.js +3,257 / +2,549; router.js
    +1,611 / +640; index.html +985 / +314; style.css +529 / +200).
  - User impact: a first install over mobile data downloads about 3.7 KB more (GitHub Pages
    compresses text): under 10 ms on the Fast 4G reference profile and under 0.15 % of the shell.
    Updates fetch only changed files. The MTB data adds a one-time ~6.6 KB (gzip) fetch on first
    view, outside the shell.
  - Owner approval: **Pending: CEO sign-off.**
  - Rollback: revert the budget commit; v55 then fails the gate, so roll back with the v55 runtime
    or land 4,349 bytes of savings first.
  - Rule: `docs/operations/PERFORMANCE.md` says a budget may not be raised in the change that
    exceeds it. The raise is a separate commit so it can land first as a budget-only PR if the CEO
    wants the strict reading.
- Headroom after v55: 74 bytes of first-party JS and 51 bytes of shell. Any later change to
  `app.js`, `index.html`, `style.css` or `sw.js` (including the parallel domain-move branch,
  `agent/v56-domain-move`) will need savings or another reported raise when rebased onto this.

Required gates for this tier: `npm run verify:all` (deterministic, browser on Chromium, Firefox
and WebKit, accessibility, performance, recovery) in protected-main CI; preview deployment of the
exact candidate SHA; real Android and iPhone smoke tests including the v50 → v55 update prompt.

Automated checks and exact results (local, 2026-12-01, Playwright 1.61.1 with its pinned browsers:
Chromium headless shell 1228, Firefox 1532, WebKit 2311; run on a private port through a local
config override so a parallel worktree's server could not be reused; same projects as the npm
scripts):
- `npm run verify:deterministic`: PASS. verify 11/11 (incl. `APP_VERSION` = `VERSION` =
  `cbsg-v55`, 33 shell assets, 11 data/meta contracts); unit 78/78 (v50's 72 + 6 new multi-stop
  router tests; privacy-page tests extended); data reproducibility PASS (now including the MTB
  lock); freshness PASS with 2 warnings (PCN 426 days, CPN 518 days old, unchanged from v50);
  security PASS; governance PASS; performance PASS with the raised shell budget (without it,
  offlineShell fails by 4,349 bytes; everything else passes on the existing limits).
- Browser (`verify:browser` projects: desktop-chromium, mobile-chromium, desktop-firefox,
  mobile-webkit; regression + channel-storage specs, 50 tests each): two full runs, 200/200 and
  200/200 passed (400/400), no retries, no flakes. All four engines really ran locally.
- New tests repeated 5 times on all four engines (two multi-stop tests, the MTB test, and the
  rideable test that now uses the legend button): 80/80 passed.
- Accessibility (accessibility-desktop + accessibility-mobile): 14/14 passed (v50's 12 plus the new
  multi-stop axe and target-size check on both).
- Performance (performance-chromium, Pixel 7 / Fast 4G / 4x CPU): 1/1 passed. appReady 1,656 ms,
  FCP 420 ms, LCP 420 ms, CLS 0.060, theme 16 ms, cold route 8,163 ms, warm route 504 ms.
- Recovery (recovery-chromium): 2/2 passed.
- Ad-hoc, not a gate: warm multi-stop planning on the same Pixel 7 / 4x CPU profile took 487 ms
  for a two-point Woodlands → Punggol plan, 352 ms with 1 stop, 1,663 ms with 3 and 1,983 ms with
  5 stops (stops in the south). In Node on a fast laptop an island-wide two-stop loop took 0.9 s
  and a 5-stop trip 1.3 s, against 0.19 s for one leg.
- Two-point routing identity: `routeThree(a, b)` before and after the change compared on 72
  island-wide pairs; identical coordinates, segments, metrics and directions.

Manual environments and exact results: none (no devices in this environment). See founder actions.

Generated asset count / size changes: shell assets 33 (unchanged); release manifest 43 → 45
(`data/mtb.lines.geojson`, `data/mtb.meta.json`). Sizes in Budgets above.

Preview URL, candidate commit, and preview verification (Tier 3): not deployed. Candidate is the
tip of local branch `agent/v55-multistop-mtb`; after v50 is merged and promoted, rebase onto `main`,
deploy that exact SHA to https://jiaenlin.github.io/cycling-buddy-sg-preview/ and verify there.

New service-worker version: `cbsg-v55` (feedback.js `APP_VERSION` matches).

Deployment HTTP verification: pending (`npm run release:verify-deployment` after the preview
deploy; it must now also fetch the two MTB files).

Known limitations or unverified areas:
- No real-device checks (Firefox and WebKit ran locally under Playwright only).
- Multi-stop compute time: the planner still runs 8 A* searches per leg on the main thread (the
  preview code did the same). A 5-stop plan took about 2 s on the throttled Pixel 7 profile with
  short southern legs; island-wide loops will take longer, with the UI frozen meanwhile. No
  performance budget covers multi-stop yet. Follow-up: measure on a real phone, then move routing
  to a worker or show progress.
- Out-and-back stops: GO matches the rider to the nearest piece of the route, so on a spur ridden
  out and back the turn prompt can latch onto the return leg. This limitation already existed for
  overlapping routes; multi-stop makes it more common.
- After a GO reroute, stops already reached stay listed in the planner while the new route skips
  them; editing the plan after the ride re-plans through all listed stops from the reroute point.
- MTB difficulty: OSM way 267000122 is named "Double Black Diamond Grade Trail" but graded 3, so
  the popup says "advanced · black"; and the builder shifts `mtb:scale` grades onto the IMBA
  colours. The trails have not been checked on the ground or against NParks' list of designated
  mountain-bike trails. The snapshot cannot be rebuilt here (Overpass); the builder should record
  which scale each grade came from at the next rebuild.
- Stop search fields, like the existing From and To fields, are 18 px tall text inputs; the
  automated target-size check covers buttons only.
- The v1 platform contract (`contracts/v1`) has no stops; multi-stop is a PWA feature only.

Rollback commit, forward version, and procedure: do not redeploy an old cache version. If v55
misbehaves after release, restore the v50 runtime content in a new forward commit with the next
unused version (`cbsg-v56` is the domain-move branch's, so `cbsg-v57` or later), verify the update
on preview and promote that SHA. The budget commit can be reverted with the runtime. The MTB data
files are additive and can stay.

Decisions for the CEO / founder:
1. Sign off (or refuse) the offline-shell raise to 3,204,400 (Pending: CEO sign-off), and decide
   whether it must land as a separate budget-only PR before v55.
2. MTB layer before production: confirm the trails shown are ones NParks allows riding (they
   should all be in Chestnut and Ketam), decide whether the difficulty colours should ship as-is
   with the "Double Black Diamond" mismatch or wait for a rebuild, and whether it should be on by
   default (it is).
3. GoatCounter: switch Country off as planned so the page stays true; keep Languages off.
4. Order: v50 (PR #57) first; then rebase v55 onto `main`; the domain-move branch will need to
   rebase onto v55 and find bytes or a raise.
5. Real-device checks after a preview deploy (Android and iPhone): v50 → v55 update prompt; plan
   a loop with two stops, start GO at the start point (must not say arrived), reorder and remove
   stops with VoiceOver/TalkBack; time a 5-stop plan; MTB layer on and off, popup on a Chestnut
   trail and on Ketam; What we collect in both languages.
