# Release channels

Development is mutable and never user-facing. The public preview site is the opt-in canary; it
receives an immutable candidate SHA after protected-main checks pass. Production receives that
same SHA by fast-forward only—never a rebuild or a hand-edited copy.

A Tier 3 candidate is deployed to preview as an immutable SHA and verified there — automated
checks plus a quick manual smoke test on a real phone (including the old→new update prompt) —
before the same SHA is promoted. There is no fixed soak clock: promote once preview verification
passes. Any freeze signal (failed check, asset mismatch, update loop, or a regression found on
preview) restarts the candidate after a new commit.

The machine-readable channel contract is `release/channels.json`. Preview participation is opt-in
by visiting its separate URL.

## Addresses after the domain move (cbsg-v56)

| Channel | Repository and branch | Address | Publishing |
|---|---|---|---|
| Production | `JiaenLin/cyclingbuddysg-web` `main` | https://cyclingbuddysg.com/ | GitHub Actions (`.github/workflows/pages.yml`), domain in Pages settings |
| Production, legacy surface | `JiaenLin/cycling-buddy-sg` `production` | https://jiaenlin.github.io/cycling-buddy-sg/ | Branch publishing; **never** a custom domain |
| Preview | `JiaenLin/cycling-buddy-sg-preview` `main` | https://preview.cyclingbuddysg.com/ | GitHub Actions, domain in Pages settings |

Development stays in `JiaenLin/cycling-buddy-sg` (`main`). A candidate SHA goes to preview `main`,
then unchanged to `cyclingbuddysg-web` `main` and, once https://cyclingbuddysg.com/ serves it, to
the legacy `production` branch. The legacy address keeps serving the full app and hands riders'
saved places to the new address (`handoff.js`) once `handoff.json` says so. There is no `CNAME`
file in the tree: it would give the old repository a domain too, and GitHub would then redirect the
old address and strand riders' storage. The runbook is [DOMAIN_MOVE.md](DOMAIN_MOVE.md).

The new addresses are separate origins, so production and preview no longer share storage, caches or
permissions there. The rules below still apply on the legacy `jiaenlin.github.io` origin.

## What preview shares with production

Production (`/cycling-buddy-sg/`) and preview (`/cycling-buddy-sg-preview/`) are two GitHub Pages
sites of the same account, so both are served from **one origin, `https://jiaenlin.github.io`** —
which every other Pages site of that account shares too. The browser isolates only some state by
path; the rest is origin-wide and is kept apart by naming convention:

| State | Scope | How the channels are kept apart |
|---|---|---|
| Service-worker registration | Path (each `sw.js` controls its own sub-path) | Separate by default |
| Web-app manifest / install | Per manifest `id` | `index.html` swaps in `manifest.preview.webmanifest` on the preview path |
| CacheStorage | **Origin — shared** | `sw.js` names caches `cbsg-vNN-<prod\|preview>-shell/tiles` and only reaps its own channel's |
| localStorage | **Origin — shared** | Production keys are unprefixed and unchanged; every preview key is prefixed `preview:` |
| Geolocation and other permissions | **Origin — shared** | Not separable: allowing location on preview also allows it on production, and vice versa |

The channel signal is the host `preview.cyclingbuddysg.com` or the path segment
`/cycling-buddy-sg-preview/` (sw.js `CHANNEL`, the index.html manifest swap and GoatCounter page
path, and the `preview/` GoatCounter event prefix in metrics.js). Storage keys follow the path only
(`STORE_NS` in app.js, feedback.js, what-we-collect.js and handoff.js): on the new hosts the path is
`/`, the origins are separate, and keys are unprefixed. Any other host and path, including a local
server at `/`, behaves as production.

This naming stops one channel's build from reading or clobbering the other's state by accident (for
example, a preview build resuming a production ride or deleting production's saved places). It is
**not a security boundary**: any script on any `jiaenlin.github.io` page can read and write all of
it. That is acceptable only because both channels run the same reviewed commit and nothing secret is
stored client-side. Real isolation needs preview on a different origin, such as its own domain.

### Storage key inventory

All first-party storage is `localStorage`. There is no sessionStorage, IndexedDB, or cookie, and
MapLibre stores nothing. On preview, each key below is stored as `preview:<key>`.

| Key | Written by | Holds |
|---|---|---|
| `theme` | app.js (read also by feedback.js and what-we-collect.js) | `light` / `dark` choice |
| `wx` | app.js | Last NEA 2-hour forecast snapshot (offline display) |
| `env` | app.js | Last temperature / UV / PM2.5 snapshot |
| `rec` | app.js | In-progress ride track for crash-resume; removed when the ride stops |
| `cbsg.saved` | app.js | Up to 12 saved destinations (name references, never coordinates) |
| `cbsg.recent` | app.js | Up to 6 recent destinations (same format) |
| `cbsg.active` | app.js via metrics.js | `{last, first}` ISO-week labels for weekly-active counting; never sent (docs/data/METRICS.md) |
| `cbsg.device` | feedback.js | Random per-device token used to de-duplicate feedback votes |
| `cbsg.handle` | feedback.js | Optional contributor name |
| `cbsg.fbqueue` | feedback.js | Feedback queued while offline (at most 50) |
| `cbsg.voted` | feedback.js | Feedback ids this device has voted for |
| `cbsg.migrated` | index.html receiver | New address only: when a transfer from the old address was last imported (DOMAIN_MOVE.md) |
| `skipgc` | vendored GoatCounter script | Owner's analytics self-exclusion flag; **shared** by both channels (vendored file is untouched) |

The first time preview loads, it **copies** production's `cbsg.saved` into `preview:cbsg.saved`, so
testers start with their places. Production's key is only read. The copy is skipped once the
preview list exists. Nothing else is copied. Preview therefore gets its own feedback device token,
so votes cast on preview are de-duplicated separately from production. Both channels still post
feedback to the same Worker.

New keys must go through `storeKey()`. `tests/node/channel-storage.test.mjs` fails if first-party
code calls `localStorage` without it, or starts using another storage API.
`tests/browser/channel-storage.spec.mjs` serves both sub-paths from one origin and proves that a
preview page leaves every production key unchanged.
