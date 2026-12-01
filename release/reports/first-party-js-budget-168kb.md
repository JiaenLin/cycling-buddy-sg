# Update report — raise the first-party JavaScript budget to 168,000 bytes

Purpose: Raise `assetBytes.firstPartyJavaScriptMax` from 150,000 to 168,000 bytes (+18,000, +12 %) so
the next release, cbsg-v57 (domain move, branch `release/v57`), fits. cbsg-v57 adds the domain-move
sender `handoff.js` (16,858 bytes), which loads on every map-page visit (async, after app.js), and
counts it as first-party JavaScript in `scripts/performance-budget.mjs` for the first time. The rest of
the first-party JS is 63 bytes smaller than v56.

This is a budget-only change. `docs/operations/PERFORMANCE.md` says a budget may not be raised in the
same change that exceeds it, so this commit lands on its own on `main`, and `release/v57` is rebased
on top of it.

Change-risk tier: Tier 3 (`npm run risk:classify`: release-system path)

Tier justification and highest-risk file/behaviour: config change to
`release/performance-budgets.json` that loosens a quality guardrail. No runtime behaviour; the risk is
a looser ceiling for later releases.

Owner approval: Claude (CEO), under the founder's delegation of 1 Dec 2026 ("you are the ceo, run the business"). Approved 1 Dec 2026 after re-measuring cbsg-v57 (`release/v57` @ e0b1489): firstPartyJavaScript 165,965 bytes, handoff.js 16,858.

Production baseline commit / service-worker version: `main` @ a6b918c, `cbsg-v56`.

Files changed: `release/performance-budgets.json` (`firstPartyJavaScriptMax` 150000 → 168000), this
report.

Measurements (`npm run verify:performance`, uncompressed bytes):

| | v56 (`a6b918c`) | v57 (`release/v57`) | Limit |
|---|---|---|---|
| firstPartyJavaScript | 149,170 (app, router, metrics, sw) | 165,965 (app, router, metrics, handoff, sw) | 150,000 → **168,000** |
| of which handoff.js | — | 16,858 (6,725 gzip -9) | |
| offlineShell | 1,890,962 | 1,892,963 | 1,990,000 (unchanged) |
| allApprovedRuntime | 11,420,710 | 11,442,793 | 11,450,000 (unchanged) |

On this branch alone first-party JS is still 149,170, so the gate passes with or without v57.

Why 168,000: v57's measured 165,965 plus about 2 KB (1.2 %) so a small fix does not need another
raise; larger planned work (Chinese UI strings, voice prompts, keep-awake) still has to report its own.

Not done instead: leaving `handoff.js` out of the formula (it runs on every map-page visit); stripping
comments or minifying (repo policy, as for v55); loading it only on the old host (it also provides the
new host's paste / round-trip UI).

User impact (reference profile: Pixel 7 class, Fast 4G): none from the budget change. In v57 the
sender is fetched once per version on the first online map load, about 6.7 KB gzip, then served from
the worker's cache; it is not in the offline shell and never blocks app.js. Timing budgets unchanged.

Rollback: revert this commit to restore 150,000. That makes cbsg-v57 fail the gate unless the sender
leaves the map page (after the handoff period ends) or savings of 15,965 bytes are found.
