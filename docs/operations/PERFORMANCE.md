# Performance budgets

The machine-readable limits are in `release/performance-budgets.json`. CI uses a named Pixel 7-class
profile with 4× CPU slowdown and deterministic Fast 4G network conditions. Basemap and weather are
mocked so results measure the release artifact rather than an upstream provider.

The cold startup budget covers application readiness and Core Web Vitals. Cold routing includes the
lazy 7.5 MB graph transfer; warm routing measures computation after that graph is in memory. Static
budgets cover every release-manifest asset, the eager offline shell, the installed core (everything
the service worker may keep for offline use, i.e. all release assets except crawler-only files),
vendored code, first-party JavaScript and the service-worker tile-entry cap. Since cbsg-v56 the CPN
and rideable data are not eager-shell assets: install warms them best-effort (revalidated, so a first
visit does not download them twice) and they are cached on first use otherwise; the MTB lines load
only when that layer is turned on. They count under all approved runtime and installed core, not the
offline shell. First-party JavaScript is the map page's own scripts (`app.js`, `router.js`,
`metrics.js` and, since cbsg-v57, the domain-move sender `handoff.js`, which loads on every map-page
visit although it is not in the eager shell) plus `sw.js`. Lowering a budget needs no
owner approval but must be recorded in the release's update report.

Interaction timings use the browser's monotonic performance clock so test-runner IPC and runner
scheduling are excluded. Theme timing ends after the next painted frame; routing timing ends when a
new route result replaces the previous state.

```text
npm run verify:performance
npm run verify:performance:browser
```

CI failure is stop-ship. A budget may not be raised in the same change that exceeds it. The owner
must review a separate report containing before/after measurements, device/network profile, user
impact and rollback. Native app and outdoor-platform surfaces must add their own startup, battery,
background-location, storage and network budgets before implementation.
