# Update report — cbsg-v55 release candidate

Purpose: Bring three commits that were pushed straight to the preview repo months ago, bypassing
`main` and CI, into the main line on top of v50, review them as a new pull request, fix what the
review found, apply the CEO's decisions of 1 Dec 2026 (mountain-bike layer limited to
NParks-designated trails and off by default; the shell-budget raise landed separately first), keep
them inside the release gates, and correct the "What we collect" page about what GoatCounter
derives from each visit.

The preview-only commits (saved as `archive/preview-v54-multistop-mtb`, tip 2660ef1, merge base with
`main` f126eef):

1. 902d9d3 (preview cbsg-v51): mountain-bike trail layer — OSM `route=mtb` relations plus graded
   singletrack, `build/build_mtb.mjs`, `data/mtb.lines.geojson`, `data/mtb.meta.json` (reworked
   here: designated trails only).
2. 546cfb7 (preview cbsg-v53): multi-stop route planner ("Add stop").
3. 2660ef1 (preview cbsg-v54): multi-stop offers Best / Balanced / Fastest.

39f8458 on the archive branch duplicates `main`'s v49 commit 89fcf38 and was skipped. Preview used
v51–v54, so this release is `cbsg-v55`.

Change-risk tier: Tier 3

Tier justification and highest-risk file/behaviour: `node scripts/classify-risk.mjs --base
origin/main` reports Tier 3 (`router.js`, `sw.js`, `release/*`, `scripts/*`, privacy
contract). Highest risk: `router.js` `routeThree`, which every route uses. Its two-point path is
unchanged by construction and was checked to give byte-identical results to v50 on 72 island-wide
point pairs (coordinates, segments, metrics and directions). Second: the GO-mode stop and arrival
logic in `app.js`.

Production baseline commit / service-worker version: `origin/main` @ 96105a6 (v50 merged as PR
#57; its tree is identical to `agent/v50-candidate` @ 488d7f3), `cbsg-v50`.

Branches (local only, not pushed):
- `agent/budget-shell-v55` = `origin/main` + one commit: `offlineShellMax` 3,200,000 → 3,204,400 and
  `release/reports/offline-shell-budget-3.2044mb.md`. It lands first, on its own, because
  `docs/operations/PERFORMANCE.md` forbids raising a budget in the change that exceeds it.
- `agent/v55-multistop-mtb` = `agent/budget-shell-v55` + the v55 commits below (oldest first):

1. Port of 902d9d3 (MTB layer), conflicts resolved.
2. Port of 546cfb7 (multi-stop), conflicts resolved; the unreported budget raise left out.
3. Port of 2660ef1 (Best / Balanced / Fastest for multi-stop), conflicts resolved.
4. What we collect: what GoatCounter derives from each visit (EN + 中文).
5. MTB provenance recorded like the other sources (review record, freshness, hash lock).
6. Review fixes for multi-stop and MTB, accessibility, and byte savings in existing code.
7. Version bump to `cbsg-v55` and this report.
8. MTB: NParks-designated trails only, off by default, NParks closures link, official grades only.

Files changed (`git diff --stat agent/budget-shell-v55`, 22 files):
- Runtime: `app.js`, `router.js`, `index.html`, `style.css`, `sw.js` (version only), `feedback.js`
  (version only), `what-we-collect.html`; new data `data/mtb.lines.geojson`, `data/mtb.meta.json`.
- Builder: `build/build_mtb.mjs` (new; designated-area whitelist; `--snapshot` re-derives offline,
  byte for byte; live mode needs an Overpass fetch).
- Release contracts: `release/data-sources.json`, `release/deployment-assets.json`,
  `release/health-privacy.json`, this report. (The budget file and its report are on
  `agent/budget-shell-v55`.)
- Tooling: `scripts/verify.mjs` (MTB data contract), `scripts/data-reproducibility.mjs` (MTB hash
  lock).
- Tests: new `tests/node/multi-stop-router.test.mjs` and `tests/node/mtb-layer.test.mjs`; additions to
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
- MTB layer: OSM names in the popup were not tested for escaping (now tested). The preview showed
  every OSM way with an MTB tag in a broad box, including trails NParks does not designate, and
  coloured grades it inferred from `mtb:scale` (a trail signed "Double Black Diamond" showed as
  "black"). See "MTB layer: designated trails only" below.
- MTB provenance: no review record, freshness entry or hash lock. Added: `release/data-sources.json`
  `mtb` carries the designation sources, the OSM relation id, `productionSha256`, the rebuild
  command, where the ODbL attribution appears (About, Data & maps, with "© OpenStreetMap
  contributors"), the grade policy, the delivery mode, and a dated review record;
  `freshness.sources.mtb` has capturedOn 2026-08-22 with warn 180 / fail 365 days (trails open,
  close and realign faster than the PCN); `scripts/data-reproducibility.mjs` hash-locks the file and
  requires the licence, review record and freshness entry.
- MTB delivery: the data stays a supplemental runtime asset (fetched with the map, then cached by
  the service worker), not part of the eager offline shell.

MTB layer: designated trails only (CEO decision, 1 Dec 2026). NParks designates mountain biking at
Chestnut Nature Park (North and South loops) and Ketam Mountain Bike Park on Pulau Ubin, and riding
off designated trails in nature reserves is not allowed.
- `build/build_mtb.mjs` keeps a feature only if at least 90 % of its length lies inside a designated
  area: Chestnut Nature Park's own NParks polygon (`data/parks.polys.geojson`) or a tight box around
  Ketam Mountain Bike Park. The 10 % tolerance absorbs the park polygon's simplification.
- Regenerated deterministically from the reviewed 2026-08-22 snapshot with
  `node build/build_mtb.mjs --snapshot data/mtb.lines.geojson` (offline; a second run reproduces
  both files byte for byte, and `tests/node/mtb-layer.test.mjs` checks this). 41 → 33 features,
  34.6 → 16.8 km: **Chestnut Nature Park 9.7 km** (one named route, Chestnut Trail 1.9 km, and 24
  sections) and **Ketam Mountain Bike Park 7.1 km** (8 graded trails). Dropped: Gangsa Loop and
  Gangsa Trail (r1994023, r1994006, Zhenghua), the Dairy Farm Nature Park route (r21066055) and
  five unnamed sections outside the Chestnut polygon (w48842970, w356589291, w48842969,
  w258513192, w488968899; the ~4.4 km of grade-2 pieces east and south of the park). NParks quotes
  8.2 km at Chestnut and 10 km at Ketam; the Chestnut figure here includes 0.3 km where the named
  route overlaps a section, and OSM is incomplete at Ketam.
- Grades are never guessed. Ketam signs each trail's IMBA grade in its name, shown in NParks' own
  words: Blue Square "for beginners" (3 trails), Black Diamond "for middle-skilled cyclists" (4),
  Double Black Diamond "for the pros" (1, the trail the preview showed as "black"). NParks
  publishes no per-trail grade for Chestnut, only that its trails range from easy to extremely
  difficult, so the 25 Chestnut features have grade `null` and the popup says "Grade not published
  for this section (Chestnut: easy to extremely difficult)". OSM `mtb:scale` tags are not used.
- Off by default. One visibility map (`VIS`) replaces six flags, and the Layers row renders its
  starting state (unpressed, dimmed).
- The Layers row reads "NParks MTB trails" with a "Designated · check closures ↗" link; every popup
  says "NParks-designated · <park> · <length>", the grade or "not published", and "Check NParks for
  closures before riding ↗". Both link to https://www.nparks.gov.sg/visit/activities/mountain-biking
  (new tab, `rel="noopener"`). No closures are hard-coded (parts of Black Crawler are closed now).
- About: "NParks MTB trails — off until you turn them on in Layers. Designated trails only:
  Chestnut Nature Park and Ketam on Pulau Ubin…", and in Data & maps "NParks-designated trails at
  Chestnut Nature Park and Ketam Mountain Bike Park, mapped from OpenStreetMap (ODbL) — N km; grades
  from Ketam's trail signs."
- What we collect: unchanged in both languages. Nothing new is stored or fetched; the NParks link
  is a plain link that opens only when tapped, covered by the page's existing "Links to other
  websites … open those sites" line. The privacy-page test now lists `www.nparks.gov.sg` as a
  link-only host, so any other new host still fails it.

User-visible changes:
- Multi-stop planning: "Add stop" turns the current destination into a stop and opens a new final
  destination; up to 5 stops, each reorderable and removable, with numbered draggable markers. The
  whole trip gets Best coverage / Balanced / Fastest options, one turn-by-turn list with a "Stop N
  · name" row at each stop, combined distance, path share, road warning, weather, GPX and share
  image. GO calls out each stop in order, arrives only after the last one, and reroutes through
  the stops still ahead, keeping the chosen option.
- NParks MTB trails layer, off by default: 16.8 km of NParks-designated mountain-bike trails
  (Chestnut Nature Park 9.7 km, Ketam Mountain Bike Park 7.1 km), with its own Layers row and link,
  a tap popup with park, length, Ketam's official grade (or "not published") and a link to check
  NParks for closures, and About text and attribution.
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
- New data `data/mtb.lines.geojson` (20,873 B) and `data/mtb.meta.json` (696 B), OSM ODbL,
  supplemental runtime assets (release manifest 43 → 45 assets), cached in this channel's shell
  cache on first fetch. Data contract in `verify.mjs`; hash lock, review record and freshness in
  `release/data-sources.json`.
- No new localStorage key, cookie or background host. Multi-stop stops and the MTB toggle are not
  stored. One new plain link (www.nparks.gov.sg), opened only when tapped.
- Counting: a multi-stop plan is one `routeThree` call and sends `route-planned` and
  `markActive()` once, never per leg (browser test counts the pings). Like a two-point plan, an
  edit that re-plans (adding the next destination, dragging, reordering) is a new plan.
- Privacy page: wording fix only; no change in what the app sends.
- Cache: new `cbsg-v55-<channel>-shell/tiles` caches; the older ones are reaped on activate.

Budgets (`npm run verify:performance`, bytes):

| Budget | origin/main (v50) | Ported as-is | v55 | Limit |
|---|---|---|---|---|
| offlineShell | 3,197,967 | 3,217,524 | 3,204,397 | 3,204,400 (raised on `agent/budget-shell-v55`) |
| firstPartyJavaScript | 145,058 | 161,633 | 149,961 | 150,000 (unchanged) |
| allApprovedRuntime | 11,392,172 | 11,445,145 | 11,421,501 | 11,450,000 (unchanged) |

- Within the existing budgets: first-party JavaScript and all approved runtime. Savings that did
  not weaken anything: MTB data kept out of the shell (and cut to designated trails); multi-stop
  reuses `router.js` instead of a second copy of its logic; the six copy-pasted extra-layer legend
  rows share one builder with identical markup and behaviour; five identical popup constructions
  share one helper; one visibility map replaces six flags; dead code removed (empty
  `updateThemeMeta`, unused `WX_ADVICE`, unused `.rt-opt`, `.rt-key`, `.dk-loop` and `.wx-adv`
  CSS); About and icon markup tightened. Together these took first-party JS from 161,633 (ported
  as-is) to 149,961.
- Offline shell: v55 needs 3,204,397 bytes. The raise to **3,204,400** (+4,400, ≈ 0.14 % of the
  shell) is the separate budget-only commit on `agent/budget-shell-v55`, with
  `release/reports/offline-shell-budget-3.2044mb.md`. Re-measured after the MTB change: it cannot
  shrink (3 bytes of headroom).
  - Measured: shell +6,430 B raw / +3,819 B gzip over v50 (app.js +3,292 / +2,670; router.js
    +1,611 / +640; index.html +776 / +260; style.css +751 / +249).
  - User impact: a first install over mobile data downloads about 3.8 KB more (GitHub Pages
    compresses text): under 10 ms on the Fast 4G reference profile and under 0.15 % of the shell.
    Updates fetch only changed files. The MTB data adds a one-time ~4.6 KB (gzip) fetch the first
    time the map loads, outside the shell.
  - Owner approval: Approved by Claude (CEO) under the founder's delegation of 1 Dec 2026; measured
    +4,400 bytes ≈ 0.14% of shell; rollback: revert this commit after the shell diet lands.
- Headroom after v55: 39 bytes of first-party JS and 3 bytes of shell. Any later change to
  `app.js`, `router.js`, `index.html`, `style.css` or `sw.js` (including the parallel domain-move
  branch, `agent/v56-domain-move`) will need savings or another reported raise when rebased onto
  this.

Required gates for this tier: `npm run verify:all` (deterministic, browser on Chromium, Firefox
and WebKit, accessibility, performance, recovery) in protected-main CI; preview deployment of the
exact candidate SHA; real Android and iPhone smoke tests including the v50 → v55 update prompt.

Automated checks and exact results (local, 2026-12-01, on the final tree of `agent/v55-multistop-mtb`
after the rebase onto `origin/main` and the MTB change; Playwright 1.61.1 with its pinned browsers:
Chromium headless shell 1228, Firefox 1532, WebKit 2311; run on a private port through a local
config override so a parallel worktree's server could not be reused; same projects as the npm
scripts):
- `npm run verify:deterministic`: PASS. verify 11/11 (incl. `APP_VERSION` = `VERSION` =
  `cbsg-v55`, 33 shell assets, 11 data/meta contracts, the MTB park and grade contract); unit 82/82
  (v50's 72 + 6 multi-stop router + 4 MTB layer tests; privacy-page tests extended); data
  reproducibility PASS (incl. the new MTB lock); freshness PASS with 2 warnings (PCN 426 days, CPN
  518 days old, unchanged from v50); security PASS; governance PASS; performance PASS against the
  budget-branch limits.
- `agent/budget-shell-v55` on its own: `npm run verify:deterministic` PASS (unit 72/72; shell
  3,197,967 / 3,204,400).
- Browser (`verify:browser` projects: desktop-chromium, mobile-chromium, desktop-firefox,
  mobile-webkit; regression + channel-storage specs, 50 tests each): two full runs after the MTB
  change, 200/200 and 200/200 passed (400/400), no retries, no flakes. All four engines really ran
  locally. (Before the MTB change: two more full runs, 400/400, and the new multi-stop and MTB
  tests repeated 5 times on all four engines, 80/80.)
- Accessibility (accessibility-desktop + accessibility-mobile): 16/16 passed (v50's 12, the
  multi-stop axe and target-size check, and the Layers panel with the NParks MTB row in light and
  dark, on both).
- Performance (performance-chromium, Pixel 7 / Fast 4G / 4x CPU): 1/1 passed. appReady 1,618 ms,
  FCP 432 ms, LCP 432 ms, CLS 0.060, theme 15 ms, cold route 8,558 ms, warm route 536 ms.
- Recovery (recovery-chromium): 2/2 passed.
- Ad-hoc, not a gate: warm multi-stop planning on the same Pixel 7 / 4x CPU profile took 487 ms
  for a two-point Woodlands → Punggol plan, 352 ms with 1 stop, 1,663 ms with 3 and 1,983 ms with
  5 stops (stops in the south). In Node on a fast laptop an island-wide two-stop loop took 0.9 s
  and a 5-stop trip 1.3 s, against 0.19 s for one leg.
- Two-point routing identity: `routeThree(a, b)` before and after the change compared on 72
  island-wide pairs; identical coordinates, segments, metrics and directions.
- MTB determinism: `node build/build_mtb.mjs --snapshot data/mtb.lines.geojson` run twice gave the
  same SHA-256 (lines ea517ce4…, meta def5803d…).

Manual environments and exact results: none (no devices in this environment). See "Decisions for the founder", item 4.

Generated asset count / size changes: shell assets 33 (unchanged); release manifest 43 → 45
(`data/mtb.lines.geojson` 20,873 B, `data/mtb.meta.json` 696 B). Sizes in Budgets above.

Preview URL, candidate commit, and preview verification (Tier 3): not deployed. Candidate is the
tip of local branch `agent/v55-multistop-mtb`, based on `agent/budget-shell-v55`. Merge the budget
branch first, then v55; deploy the exact v55 SHA to
https://jiaenlin.github.io/cycling-buddy-sg-preview/ and verify there.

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
- MTB layer: limited to NParks-designated areas, but not checked on the ground. OSM is incomplete
  at Ketam (7.1 of NParks' 10 km). Closures are not shown on the map; riders are sent to NParks.
  NParks also describes a 7 km "Bukit Timah Mountain Bike Trail" (intermediate to advanced,
  https://www.nparks.gov.sg/visit/parks/bukit-timah-nature-reserve/activities/mountain-biking);
  it is excluded under the CEO's decision and needs a founder call (see decisions).
- Stop search fields, like the existing From and To fields, are 18 px tall text inputs; the
  automated target-size check covers buttons only.
- The v1 platform contract (`contracts/v1`) has no stops; multi-stop is a PWA feature only.

Rollback commit, forward version, and procedure: do not redeploy an old cache version. If v55
misbehaves after release, restore the v50 runtime content in a new forward commit with the next
unused version (`cbsg-v56` is the domain-move branch's, so `cbsg-v57` or later), verify the update
on preview and promote that SHA. The budget commit can be reverted with the runtime. The MTB data
files are additive and can stay.

Decisions already taken (CEO, 1 Dec 2026): MTB limited to NParks-designated trails at Chestnut and
Ketam, off by default, with an NParks closures link and official grades only; the offline-shell
raise to 3,204,400 approved under the founder's delegation and landed as its own budget-only
change.

Decisions for the founder:
1. Bukit Timah Mountain Bike Trail: NParks's own Bukit Timah Nature Reserve page describes a
   designated 7 km trail. It is excluded now; decide whether to add it (it would need its own
   reviewed boundary and the NParks trail map) or keep the layer to Chestnut and Ketam.
2. GoatCounter: switch Country off as planned so the page stays true; keep Languages off.
3. Order: merge `agent/budget-shell-v55`, then v55. The domain-move branch will need to rebase onto
   v55 and find bytes or a reported raise (39 bytes of JS and 3 bytes of shell headroom left).
4. Real-device checks after a preview deploy (Android and iPhone): v50 → v55 update prompt; plan
   a loop with two stops, start GO at the start point (must not say arrived), reorder and remove
   stops with VoiceOver/TalkBack; time a 5-stop plan; turn the MTB layer on, tap a Chestnut and a
   Ketam trail, follow the NParks link; What we collect in both languages.
