# Weekly active riders and four-week retention

These two numbers back Gate 1 of the 90-day plan ("1,500 weekly active riders; four-week retention
measured"). Both are counted with the existing self-hosted GoatCounter script. No account, device
ID, location or route is involved. The logic is in [metrics.js](../../metrics.js) and is pinned by
`tests/node/metrics.test.mjs`.

## Definitions

- **Qualifying action:** planning a route that succeeds, starting a ride recording, or saving a
  ride (stopping one that has at least two points). Opening the app, browsing the map, checking the
  weather or getting a ride back after a reload do not count.
- **Week:** an ISO-8601 week in Singapore time, from Monday 00:00 to Sunday 23:59 (UTC+8). Weeks are
  labelled like `2026-W49`; some years have a week 53. The device clock gives the time; the device's
  time zone is ignored.
- **Device:** one browser's storage for one channel. It is not a person (see Accuracy).
- **Weekly active riders (week W):** the number of `active-week` events in week W.
- **Cohort (week C):** the number of `first-active` events in week C, meaning devices whose first
  qualifying action happened in week C.
- **Four-week retention (cohort C):** the number of `retained-w4` events in week C+4, divided by the
  cohort count for week C. A device counts as retained if it is active in the fourth week after its
  first, not in any week between. For example, the cohort for `2026-W49` is retained in `2026-W53`
  (2026 has 53 weeks).

## Events

| Event | Sent when | At most |
|---|---|---|
| `active-week` | the first qualifying action of each week | once per device per week |
| `first-active` | together with the device's first `active-week` | once per device |
| `retained-w4` | together with `active-week` in the week exactly 4 weeks after the first | once per device |

Each event sends only its name, as GoatCounter's path and title. The referrer is empty and no
GoatCounter session is used, so every hit counts and the dashboard number equals the number of
devices. As with every hit, GoatCounter's script also adds the screen width (and the page's query
string, which the app never sets), and the request reveals the IP address and user-agent. According
to its documentation, GoatCounter never stores the IP address or user-agent. With the site's
data-collection settings (Sessions, Referrer, User-Agent and Screen size on; Country and Languages
off) it derives two things server-side: the browser and system name from the user-agent, and an
8-hour session from the IP address and user-agent with a rotating salt. The three events above are
sent with `no_session`, so they join no session. The device keeps one
localStorage value, `cbsg.active` (`preview:cbsg.active` on preview):
`{"last":"2026-W49","first":"2026-W45"}`. It holds the last-reported week and the first-active week,
and it is never sent anywhere. The full list of event names lives in
[release/health-privacy.json](../../release/health-privacy.json), and a unit test fails if the code
and that list drift apart.

**Preview vs production.** Preview is the `preview.cyclingbuddysg.com` host, or the old
`/cycling-buddy-sg-preview/` sub-path (which shares production's origin and localStorage). On
preview, every event, including the six older ones
(`route-planned` and the rest), is prefixed `preview/`, for example `preview/active-week`, and its
state is stored under its own key. This keeps the production rows exactly as they are and lets you
check the events on preview before promoting a release. Reading production means reading the rows
**without** the prefix.

**The domain move (cbsg-v57).** Page views keep their paths on every host: production is counted as
`/cycling-buddy-sg/` on https://cyclingbuddysg.com/ as on the old address, and preview as
`/cycling-buddy-sg-preview/` (`goatcounter.path` in index.html), never split by a query such as
`?fbclid=…`. Through cbsg-v56, preview page views on the old sub-path were counted as `/cycling-buddy-sg/`
(GoatCounter followed the same-host canonical link); from v57 they are counted as
`/cycling-buddy-sg-preview/`. Two more events, name only:
`handoff-out` when the old address sends a rider on (automatically, or from the "We've moved" sheet
or a copied transfer link) and `handoff-in` when the new address receives a transfer; that load
counts `handoff-in` instead of a page view, so a move is not two visits. The weekly record
`cbsg.active` moves with the rider, so a moved rider is not counted again as `first-active` and
keeps their `retained-w4` week; in the week of the move, `active-week` is not sent twice. See
[DOMAIN_MOVE.md](../operations/DOMAIN_MOVE.md).

## Reading it on the GoatCounter dashboard

One-time setup: in GoatCounter's settings, set the timezone to **Asia/Singapore** and make weeks
start on **Monday** (untick "Sunday starts the week"). Day and week boundaries then match the
definitions above.

1. **Weekly active riders:** set the dashboard date range to the Monday–Sunday of the week, type
   `active-week` in the path filter, and read the `active-week` row. Ignore `preview/active-week`.
   Gate 1 is met when one week's number reaches 1,500.
2. **Cohort size:** with the same range, read the `first-active` row for week C.
3. **Retention:** move the range forward exactly four weeks (to week C+4) and read `retained-w4`.
   Retention for cohort C = `retained-w4` (week C+4) ÷ `first-active` (week C). Keep a small table,
   one row per cohort week, and fill in the retention column four weeks later.

To check a release on preview, plan a route there. `preview/active-week` and `preview/first-active`
should appear on the dashboard (unless that browser already reported this week).

## Accuracy and known limits

- **Missed events are accepted, never retried beyond the week.** Nothing is queued and there is no
  timer. If the device is offline, the counter script is blocked (for example by an ad-blocker or
  GoatCounter's `#toggle-goatcounter` opt-out), or localStorage is blocked or full, nothing is sent
  and nothing is stored. The next qualifying action in the same week tries again. Once the week ends,
  that week is lost. A request that fails after sending is not retried. All of these cause
  undercounts. They never cause double counts.
- **A device is not a person.** A phone and a laptop count as two devices. On iOS, the home-screen
  app and a Safari tab have separate storage. Clearing site data makes a device look new: its week
  can be reported again and it joins a new cohort, which lowers retention slightly.
- **Rollout.** The update is opt-in (the "Map updated" pill), so weekly active riders ramp up over
  the first weeks as installs update. Every existing rider's first qualifying action after updating
  sends `first-active`, so the cohorts in the first ~4 weeks after release mix in returning riders,
  and their retention will read high. Treat those cohorts as warm-up and judge retention on cohorts
  that start after most installs have updated.
- **Device clock.** The week comes from the device clock, and GoatCounter files each hit by its own
  receive time. These differ only when a clock is wrong or a request is delayed across midnight on a
  Sunday.
- **Forks and other hosts.** Any copy served outside the preview path counts as production. That
  matches the service worker's channel rule.

Changing a definition or adding an event is a Tier 3 privacy change. Update this document and
`release/health-privacy.json` in the same pull request.
