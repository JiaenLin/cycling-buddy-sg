import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

// Weekly-active / four-week-retention counting (metrics.js, docs/data/METRICS.md). Pins the ISO-week
// maths in Singapore time, the once-per-week / once-ever event logic, the failure modes that must
// send nothing, and the privacy contract that enumerates every analytics event name.

const M = createRequire(import.meta.url)('../../metrics.js');
const read = rel => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const HOUR = 36e5, DAY = 864e5;
const sg = text => Date.parse(`${text}+08:00`);   // a Singapore wall-clock time as an instant

// Independent reference (ordinal-date algorithm), deliberately different from metrics.js's Thursday rule.
function referenceIsoWeek(year, month, day) {
  const p = y => (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400)) % 7;
  const weeksIn = y => (p(y) === 4 || p(y - 1) === 3 ? 53 : 52);
  const ordinal = Math.round((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / DAY) + 1;
  const weekday = ((new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7) + 1;   // Mon=1 … Sun=7
  let week = Math.floor((ordinal - weekday + 10) / 7);
  let isoYear = year;
  if (week < 1) { isoYear = year - 1; week = weeksIn(isoYear); } else if (week > weeksIn(year)) { isoYear = year + 1; week = 1; }
  return `${isoYear}-W${String(week).padStart(2, '0')}`;
}

test('ISO week of a Singapore instant, including year boundaries and 53-week years', () => {
  const cases = [
    ['2026-12-01T09:00:00', '2026-W49'],
    ['2020-12-31T12:00:00', '2020-W53'],   // Thursday in a 53-week year
    ['2021-01-03T23:59:59', '2020-W53'],   // January days can belong to the previous ISO year
    ['2021-01-04T00:00:00', '2021-W01'],
    ['2024-12-29T23:59:59', '2024-W52'],
    ['2024-12-30T00:00:00', '2025-W01'],   // December days can belong to the next ISO year
    ['2025-12-28T23:59:59', '2025-W52'],
    ['2025-12-29T00:00:00', '2026-W01'],
    ['2027-01-01T08:00:00', '2026-W53'],
    ['2027-01-04T00:00:00', '2027-W01']
  ];
  for (const [local, week] of cases) assert.equal(M.isoWeek(sg(local)), week, local);
});

test('weeks turn over at Monday 00:00 Singapore time (UTC+8), not UTC midnight', () => {
  // Sunday 23:59:59.999 SGT and Monday 00:00 SGT are both Sunday in UTC.
  assert.equal(M.isoWeek(Date.parse('2026-12-27T15:59:59.999Z')), '2026-W52');
  assert.equal(M.isoWeek(Date.parse('2026-12-27T16:00:00.000Z')), '2026-W53');
  // Year boundary and time-zone shift at once: Monday 29 Dec 2025 00:00 SGT starts 2026-W01.
  assert.equal(M.isoWeek(Date.parse('2025-12-28T15:59:59.999Z')), '2025-W52');
  assert.equal(M.isoWeek(Date.parse('2025-12-28T16:00:00.000Z')), '2026-W01');
});

test('the device time zone never changes the week', () => {
  const instants = [Date.parse('2026-12-27T16:00:00Z'), Date.parse('2025-12-28T15:59:59.999Z'), Date.parse('2027-01-03T20:00:00Z')];
  const expected = instants.map(M.isoWeek);
  const original = process.env.TZ;
  try {
    for (const zone of ['America/Los_Angeles', 'Pacific/Kiritimati', 'Europe/London', 'Asia/Singapore']) {
      process.env.TZ = zone;
      assert.deepEqual(instants.map(M.isoWeek), expected, zone);
    }
  } finally {
    if (original === undefined) delete process.env.TZ; else process.env.TZ = original;
  }
});

test('every Singapore day from 2000 to 2040 matches an independent ISO-week algorithm', () => {
  for (let t = Date.UTC(2000, 0, 1); t < Date.UTC(2041, 0, 1); t += DAY) {
    const d = new Date(t);
    const want = referenceIsoWeek(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    // first and last millisecond of that Singapore calendar day
    assert.equal(M.isoWeek(t - 8 * HOUR), want, d.toISOString());
    assert.equal(M.isoWeek(t - 8 * HOUR + DAY - 1), want, d.toISOString());
  }
});

test('week labels round-trip and only real ISO weeks are accepted', () => {
  for (let t = Date.UTC(2000, 0, 3); t < Date.UTC(2041, 0, 1); t += 7 * DAY) {
    const label = M.isoWeek(t);
    assert.equal(M.isoWeek(M.weekStart(label) - 8 * HOUR), label, `${label} starts Monday 00:00 SGT`);
    assert.equal(M.isoWeek(M.weekStart(label) - 8 * HOUR - 1), M.isoWeek(t - 7 * DAY), `${label} previous week`);
  }
  assert.ok(Number.isFinite(M.weekStart('2026-W53')));
  for (const bad of ['2025-W53', '2026-W00', '2026-W54', '2026-W5', '26-W05', 'W49', '', null, undefined, 49, {}]) {
    assert.ok(Number.isNaN(M.weekStart(bad)), String(bad));
  }
});

test('week distance counts real weeks across 52- and 53-week years', () => {
  assert.equal(M.weeksBetween('2026-W49', '2026-W53'), 4);
  assert.equal(M.weeksBetween('2026-W49', '2027-W01'), 5);   // 2026 has 53 weeks
  assert.equal(M.weeksBetween('2024-W50', '2025-W02'), 4);   // 2024 has 52 weeks
  assert.equal(M.weeksBetween('2020-W50', '2021-W01'), 4);   // 2020 has 53 weeks
  assert.equal(M.weeksBetween('2027-W01', '2026-W49'), -5);
  assert.ok(Number.isNaN(M.weeksBetween('2026-W49', 'nonsense')));
});

test('first active week: active-week + first-active, then nothing more that week', () => {
  const first = M.decide(null, '2026-W49');
  assert.deepEqual(first, { events: ['active-week', 'first-active'], state: { last: '2026-W49', first: '2026-W49' } });
  assert.equal(M.decide(first.state, '2026-W49'), null);
  assert.deepEqual(M.decide(first.state, '2026-W50'), { events: ['active-week'], state: { last: '2026-W50', first: '2026-W49' } });
});

test('retained-w4 fires only in the week exactly four weeks after the first, across a year boundary', () => {
  const first = '2026-W51';   // +4 weeks = 2027-W02 because 2026 has 53 weeks
  for (const [week, retained] of [['2027-W01', false], ['2027-W02', true], ['2027-W03', false]]) {
    const out = M.decide({ last: '2026-W51', first }, week);
    assert.equal(out.events.includes('retained-w4'), retained, week);
    assert.ok(out.events.includes('active-week'));
    assert.ok(!out.events.includes('first-active'));
    assert.equal(out.state.first, first, 'the first-active week never changes');
  }
});

test('a device active every day for 20 weeks sends one active-week per week and each cohort event once', () => {
  let state = null;
  const sent = [];
  const start = sg('2026-11-02T07:30:00');   // Monday 2026-W45; runs into 2027
  for (let day = 0; day < 140; day++) {
    for (const hour of [0, 7, 18, 23.99]) {   // several qualifying actions per day
      const out = M.decide(state, M.isoWeek(start - 7.5 * HOUR + day * DAY + hour * HOUR));
      if (out) { state = out.state; sent.push(...out.events); }
    }
  }
  const count = name => sent.filter(event => event === name).length;
  assert.equal(count('active-week'), 20);
  assert.equal(count('first-active'), 1);
  assert.equal(count('retained-w4'), 1);
  assert.deepEqual(state, { last: '2027-W11', first: '2026-W45' });
});

test('a device clock moved back into the retention week cannot send retained-w4 twice', () => {
  const week4 = M.decide({ last: '2026-W52', first: '2026-W49' }, '2026-W53');
  assert.deepEqual(week4.events, ['active-week', 'retained-w4']);
  const week5 = M.decide(week4.state, '2027-W01');
  assert.deepEqual(week5.events, ['active-week']);
  const back = M.decide(week5.state, '2026-W53');   // clock moved back to first+4 after it had passed
  assert.deepEqual(back.events, ['active-week']);
});

test('missing or corrupt stored weeks are treated as a fresh device; an invalid current week sends nothing', () => {
  for (const stored of [undefined, null, {}, 'x', { last: 'nonsense', first: '2026-W99' }]) {
    assert.deepEqual(M.decide(stored, '2026-W49').events, ['active-week', 'first-active']);
  }
  assert.equal(M.decide(null, 'garbage'), null);
});

// ---- browser glue: storage, counter, offline, preview ------------------------------------------

function memoryStorage(overrides = {}) {
  const map = new Map();
  return {
    map,
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    ...overrides
  };
}
function counter(overrides = {}) {
  const calls = [];
  return { calls, count: vars => { calls.push(vars); }, ...overrides };
}
const PROD = '/cycling-buddy-sg/';
const PREVIEW = '/cycling-buddy-sg-preview/';
const NOW = sg('2026-12-01T09:00:00');   // 2026-W49
// Mirrors app.js markActive(): one shared localStorage, the key namespaced per channel by storeKey().
const storeKey = (pathname, key) => (pathname.indexOf('/cycling-buddy-sg-preview/') === -1 ? '' : 'preview:') + key;
function glue(storage, gc, now, { pathname = PROD, online = true } = {}) {
  return {
    load: () => storage.getItem(storeKey(pathname, 'cbsg.active')),
    save: value => storage.setItem(storeKey(pathname, 'cbsg.active'), value),
    gc, now, pathname, online
  };
}

test('sends event names only — no referrer, no session — and stores only two ISO weeks', () => {
  const storage = memoryStorage();
  const gc = counter();
  assert.deepEqual(M.noteActive(glue(storage, gc, NOW)), ['active-week', 'first-active']);
  assert.deepEqual(gc.calls, [
    { path: 'active-week', title: 'active-week', event: true, referrer: '', no_session: true },
    { path: 'first-active', title: 'first-active', event: true, referrer: '', no_session: true }
  ]);
  assert.deepEqual([...storage.map.keys()], ['cbsg.active']);
  assert.deepEqual(JSON.parse(storage.map.get('cbsg.active')), { last: '2026-W49', first: '2026-W49' });

  assert.deepEqual(M.noteActive(glue(storage, gc, NOW + 3 * DAY)), []);
  assert.equal(gc.calls.length, 2, 'once per device per week');
  assert.deepEqual(M.noteActive(glue(storage, gc, NOW + 7 * DAY)), ['active-week']);
  assert.deepEqual(M.noteActive(glue(storage, gc, NOW + 28 * DAY)), ['active-week', 'retained-w4']);
  assert.deepEqual(M.noteActive(glue(storage, gc, NOW + 29 * DAY)), []);
});

test('app.js reads and writes the stored weeks only through storeKey(), namespaced for preview', () => {
  const app = read('app.js');
  assert.ok(app.includes("const STORE_NS = location.pathname.indexOf('/cycling-buddy-sg-preview/') === -1 ? '' : 'preview:';"));
  assert.ok(app.includes('const storeKey = k => STORE_NS + k;'));
  const glueSource = app.slice(app.indexOf('function markActive('), app.indexOf('\nfunction ', app.indexOf('function markActive(') + 1));
  assert.ok(glueSource.includes("localStorage.getItem(storeKey('cbsg.active'))"));
  assert.ok(glueSource.includes("localStorage.setItem(storeKey('cbsg.active'), v)"));
  assert.deepEqual(glueSource.match(/localStorage\.\w+\(/g), ['localStorage.getItem(', 'localStorage.setItem(']);
  assert.ok(!/localStorage\s*[.[]|\.(?:get|set|remove)Item\(/.test(read('metrics.js')), 'metrics.js never touches storage directly');
});

test('preview events are prefixed and keep separate state from production on the shared origin', () => {
  assert.equal(M.channelOf(PROD), 'prod');
  assert.equal(M.channelOf('/cycling-buddy-sg/index.html'), 'prod');
  assert.equal(M.channelOf('/'), 'prod');
  assert.equal(M.channelOf(PREVIEW), 'preview');
  assert.equal(M.channelOf('/cycling-buddy-sg-preview/index.html'), 'preview');
  // After the domain move the preview channel is also the preview.cyclingbuddysg.com HOST (path '/').
  assert.equal(M.channelOf('/', 'preview.cyclingbuddysg.com'), 'preview');
  assert.equal(M.channelOf('/index.html', 'preview.cyclingbuddysg.com'), 'preview');
  assert.equal(M.channelOf('/', 'cyclingbuddysg.com'), 'prod');
  assert.equal(M.channelOf('/cycling-buddy-sg/', 'jiaenlin.github.io'), 'prod');
  assert.equal(M.channelOf('/', 'preview.cyclingbuddysg.com.evil.example'), 'prod');
  assert.equal(M.eventPath('route-planned', 'prod'), 'route-planned');
  assert.equal(M.eventPath('route-planned', 'preview'), 'preview/route-planned');
  // the same channel rule as the service worker and the preview manifest swap
  assert.ok(read('sw.js').includes("includes('/cycling-buddy-sg-preview/')"));
  assert.ok(read('index.html').includes("indexOf('/cycling-buddy-sg-preview/')"));

  const storage = memoryStorage();   // one localStorage, as on jiaenlin.github.io
  const gc = counter();
  M.noteActive(glue(storage, gc, NOW, { pathname: PREVIEW }));
  M.noteActive(glue(storage, gc, NOW, { pathname: PROD }));
  assert.deepEqual(gc.calls.map(call => call.path), ['preview/active-week', 'preview/first-active', 'active-week', 'first-active']);
  assert.ok(gc.calls.every(call => call.title === call.path));
  assert.deepEqual([...storage.map.keys()].sort(), ['cbsg.active', 'preview:cbsg.active']);
  // app.js passes the host along with the path, so preview.cyclingbuddysg.com events get the prefix too.
  const app = read('app.js');
  assert.ok(app.includes('CbsgMetrics.channelOf(location.pathname, location.hostname)'));
  assert.ok(app.includes('pathname:location.pathname, host:location.hostname'));
  const hosted = counter();
  M.noteActive({ ...glue(memoryStorage(), hosted, NOW, { pathname: '/' }), host: 'preview.cyclingbuddysg.com' });
  assert.deepEqual(hosted.calls.map(call => call.path), ['preview/active-week', 'preview/first-active']);
});

test('offline, missing or opted-out counter sends and stores nothing, so a later action that week retries', () => {
  const storage = memoryStorage();
  const gc = counter();
  assert.deepEqual(M.noteActive(glue(storage, gc, NOW, { online: false })), []);
  assert.deepEqual(M.noteActive(glue(storage, undefined, NOW)), []);
  assert.deepEqual(M.noteActive(glue(storage, { count: 'nope' }, NOW)), []);
  const optedOut = counter({ filter: () => 'disabled with #toggle-goatcounter' });
  assert.deepEqual(M.noteActive(glue(storage, optedOut, NOW)), []);
  assert.equal(gc.calls.length + optedOut.calls.length, 0);
  assert.equal(storage.map.size, 0);
  assert.deepEqual(M.noteActive(glue(storage, gc, NOW + HOUR)), ['active-week', 'first-active']);
});

test('localStorage that throws never breaks the app and never causes repeated sends', () => {
  const gc = counter();
  const blocked = memoryStorage({ getItem: () => { throw new DOMException('denied', 'SecurityError'); } });
  assert.deepEqual(M.noteActive(glue(blocked, gc, NOW)), []);
  const full = memoryStorage({ setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } });
  for (let i = 0; i < 3; i++) assert.deepEqual(M.noteActive(glue(full, gc, NOW)), []);
  assert.deepEqual(M.noteActive(glue(undefined, gc, NOW)), []);
  assert.deepEqual(M.noteActive({ gc, now: NOW, pathname: PROD, online: true }), [], 'no storage callbacks at all');
  assert.equal(gc.calls.length, 0, 'unstorable state must not send, or every action would re-send');

  const corrupt = memoryStorage();
  corrupt.map.set('cbsg.active', '{not json');
  assert.deepEqual(M.noteActive(glue(corrupt, gc, NOW)), ['active-week', 'first-active']);
});

test('a ping lost in flight is not retried that week', () => {
  const storage = memoryStorage();
  const failing = counter({ count: () => { throw new Error('network'); } });
  assert.deepEqual(M.noteActive(glue(storage, failing, NOW)), []);
  const gc = counter();
  assert.deepEqual(M.noteActive(glue(storage, gc, NOW + DAY)), []);
  assert.equal(gc.calls.length, 0);
  assert.deepEqual(M.noteActive(glue(storage, gc, NOW + 7 * DAY)), ['active-week']);
});

// ---- privacy contract ----------------------------------------------------------------------------

test('every event the app can send is enumerated in release/health-privacy.json, and nothing else', () => {
  const contract = JSON.parse(read('release/health-privacy.json')).productAnalytics;
  const app = read('app.js');
  const pinged = [...app.matchAll(/\bping\('([^']+)'\)/g)].map(match => match[1]);
  assert.ok(pinged.length >= 6, 'app.js ping() calls found');
  const cohort = new Set();
  let state = null;
  for (let week = 0; week < 6; week++) {
    const out = M.decide(state, M.isoWeek(NOW + week * 7 * DAY));
    out.events.forEach(event => cohort.add(event));
    state = out.state;
  }
  // The domain move adds handoff-out (handoff.js, the old address) and handoff-in (index.html's receiver
  // turns that load's page view into the event).
  const handoff = [...read('handoff.js').matchAll(/\bping\('([^']+)'\)/g)].map(match => match[1]);
  assert.deepEqual(handoff, ['handoff-out', 'handoff-out']);
  assert.match(read('index.html'), /gc\.path=gc\.title=\(pv\?'preview\/':''\)\+'handoff-in'; gc\.event=true; gc\.referrer='';/);
  assert.deepEqual([...new Set([...pinged, ...cohort, ...handoff, 'handoff-in'])].sort(), [...contract.events].sort());
  assert.equal(contract.previewChannelEventPrefix, M.eventPath('', 'preview'));
  assert.ok(app.includes("referrer:''"), 'app.js events send no referrer');
});

test('only route planning and starting/saving a ride count as activity (never a crash-recovered ride)', () => {
  const app = read('app.js');
  const body = name => app.slice(app.indexOf(`function ${name}(`), app.indexOf('\nfunction ', app.indexOf(`function ${name}(`) + 1));
  assert.equal((app.match(/\bmarkActive\(\);/g) || []).length, 3);
  assert.ok(body('startRec').includes('markActive();'));
  assert.match(body('stopRec'), /if\(track\.length>1\)\{[^}]*markActive\(\);/);
  assert.match(body('computeRoute'), /ping\('route-planned'\); markActive\(\);/);
  assert.ok(!body('resumeRec').includes('markActive'));
});
