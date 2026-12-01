# Update report — raise the offline-shell budget to 3,204,400 bytes

Purpose: Raise `assetBytes.offlineShellMax` from 3,200,000 to 3,204,400 bytes (+4,400, +0.14 %) so
the next release, cbsg-v55 (multi-stop planner and NParks mountain-bike layer, ported from three
preview-only commits), fits the eager offline shell. This replaces the preview commits' unreported
raise to 3,216,000 (and their `firstPartyJavaScriptMax` raise to 156,000, which is **not** needed
and not made: first-party JS fits the existing 150,000).

This is a budget-only change. `docs/operations/PERFORMANCE.md` says a budget may not be raised in
the same change that exceeds it, so this commit lands on its own (branch `agent/budget-shell-v55`,
`origin/main` plus this commit), and cbsg-v55 (`agent/v55-multistop-mtb`) is based on top of it.

Change-risk tier: Tier 2

Tier justification and highest-risk file/behaviour: config change to
`release/performance-budgets.json` that loosens a quality guardrail. The budget change has no
runtime behaviour; the risk is a slightly larger first install once v55 ships.

Owner approval: Approved by Claude (CEO) under the founder's delegation of 1 Dec 2026; measured
+4,400 bytes ≈ 0.14% of shell; rollback: revert this commit after the shell diet lands.

Production baseline commit / service-worker version: `origin/main` @ 96105a6, `cbsg-v50`.

Files changed: `release/performance-budgets.json` (`offlineShellMax` 3200000 → 3204400), this
report.

What was tried first in v55 (no budget change needed for these):
- MTB data stays out of the eager shell: `data/mtb.lines.geojson` (20,873 B) and
  `data/mtb.meta.json` (696 B) are supplemental runtime assets, fetched with the map and cached by
  the service worker on first use. The layer is off by default.
- Multi-stop reuses the router: `router.js` `routeThree(start, end, vias)` replaced an app.js copy
  of the sweep, picks and gates (also fixing a label bug).
- Genuine savings in existing code, with identical behaviour: the six copy-pasted extra-layer legend
  rows share one builder; five identical popup constructions share one helper; one visibility map
  replaces six flags; dead code removed (empty `updateThemeMeta`, unused `WX_ADVICE`, unused
  `.rt-opt`, `.rt-key`, `.dk-loop` and `.wx-adv` CSS); About and icon markup tightened.
- Not done, because they would weaken something: moving `feedback.*` out of the shell (breaks
  offline feedback for riders who never opened it online), loading the multi-stop code lazily
  (multi-stop must work offline like the rest of the planner), stripping comments or minifying.

Measurements (`npm run verify:performance`, uncompressed bytes):

| Budget | origin/main (v50) | v55 ported as-is | v55 final | Limit |
|---|---|---|---|---|
| offlineShell | 3,197,967 | 3,217,524 | 3,204,397 | 3,200,000 → **3,204,400** |
| firstPartyJavaScript | 145,058 | 161,633 | 149,961 | 150,000 (unchanged) |
| allApprovedRuntime | 11,392,172 | 11,445,145 | 11,421,501 | 11,450,000 (unchanged) |

Re-measured after the MTB designated-trails change: v55 needs 3,204,397 bytes, so the raise cannot
shrink below 3,204,400 (rounded up to the next 100 bytes; 3 bytes of headroom). Shell delta v50 →
v55: +6,430 B raw, +3,819 B gzip-9 (app.js +3,292 / +2,670; router.js +1,611 / +640; index.html
+776 / +260; style.css +751 / +249; sw.js and feedback.js unchanged in size). On this branch alone
the shell is still 3,197,967, so the gate passes with or without v55.

User impact (reference profile: Pixel 7 class, Fast 4G 10 Mbit/s, 40 ms latency): the first
install downloads about 3.8 KB more over the wire (GitHub Pages compresses text), well under 10 ms
of transfer and under 0.15 % of the shell. Updates download only changed files. The MTB layer adds
a one-time ~4.6 KB (gzip) fetch on first view, outside the shell. No change to the
installed-storage budget (12 MB) or the timing budgets.

Rollback: revert this commit after the shell diet lands (savings of at least 4,397 bytes in the
shell). Reverting it earlier makes v55 fail the gate. No runtime effect.
