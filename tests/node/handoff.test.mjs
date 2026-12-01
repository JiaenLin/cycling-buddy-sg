// Domain move (docs/operations/DOMAIN_MOVE.md): handoff.js on the old address encodes what a rider
// carries into #cbsg-handoff=v1.<base64url JSON>; the inline receiver at the top of index.html merges it
// on the new address before app.js reads storage. These tests run the real sender and the real receiver
// (extracted from index.html) against in-memory storage: encoding, the 8 KB cap and shedding order,
// hostile fragments, the whitelist, the merge rules, the decision table, and that crawlers never move.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = file => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));   // values from the vm realm -> this realm

function loadSender() {
  const module = { exports: {} };
  vm.runInNewContext(read('handoff.js'), { module, location: { pathname: '/cycling-buddy-sg/' }, btoa, atob });
  return module.exports;
}
const H = loadSender();

function storage(initial = {}) {
  const data = new Map(Object.entries(initial).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]));
  const writes = [];
  return {
    data, writes,
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { writes.push(key); data.set(key, String(value)); },
    removeItem: key => { writes.push(key); data.delete(key); },
    json: key => (data.has(key) ? JSON.parse(data.get(key)) : null)
  };
}

const RECEIVER = (() => {
  const html = read('index.html');
  const start = html.indexOf('<script>\n/* Runs first');
  assert.ok(start > 0, 'index.html: the bootstrap/receiver script must be the first inline script');
  return html.slice(start + '<script>'.length, html.indexOf('</script>', start));
})();

// Runs the receiver as a page load of `url` with the given storage. Returns what it did.
function arrive(url, local = storage()) {
  const u = new URL(url);
  const replaced = [];
  const window = {};
  const added = [];
  const context = {
    window, localStorage: local, atob,
    location: { hostname: u.hostname, pathname: u.pathname, search: u.search, hash: u.hash },
    history: { replaceState: (state, title, next) => replaced.push(next) },
    document: {
      querySelector: () => null, title: 'Cycling Buddy SG',
      createElement: tag => ({ tag }), head: { appendChild: element => added.push(element) }
    }
  };
  vm.runInNewContext(RECEIVER, context);
  return { local, replaced, gc: window.goatcounter, added: plain(added), title: context.document.title };
}
const NEW = 'https://cyclingbuddysg.com/';

const SAVED = [
  { name: 'Gardens by the Bay', rk: 'poi', rv: 'Gardens by the Bay' },
  { name: 'Postcode 018956', rk: 'postcode', rv: '018956' }
];
const RECENT = [{ name: 'Bishan-Ang Mo Kio Park', rk: 'poi', rv: 'Bishan-Ang Mo Kio Park' }];
const OLD_RIDER = {
  'cbsg.saved': SAVED, 'cbsg.recent': RECENT, theme: 'dark', 'cbsg.device': '3f2a9c1e-77aa-4b4b-9a51-0c6a4f1d2e3b',
  'cbsg.handle': 'KallangRider', 'cbsg.voted': ['f1', 'f2'], 'cbsg.active': { last: '2026-W49', first: '2026-W40' },
  wx: { areas: [], validText: 'cached' }, env: { uv: 7 }, rec: { v: 1, track: [[103.8, 1.3]], recStartEpoch: 1 },
  'cbsg.fbqueue': [{ id: 'q1', kind: 'comment', note: 'queued' }]
};
const fragmentFor = local => H.encode(H.collect(local.getItem));

test('encoding round trip: what the old address carries arrives intact on the new one', () => {
  const old = storage(OLD_RIDER);
  const fragment = fragmentFor(old);
  assert.match(fragment, /^cbsg-handoff=v1\.[A-Za-z0-9_-]+$/, 'base64url only: safe in a fragment, nothing to escape');
  const { local, replaced, gc } = arrive(`${NEW}#${fragment}`);
  assert.deepEqual(local.json('cbsg.saved'), SAVED);
  assert.deepEqual(local.json('cbsg.recent'), RECENT);
  assert.equal(local.getItem('theme'), 'dark');
  assert.equal(local.getItem('cbsg.device'), OLD_RIDER['cbsg.device']);
  assert.equal(local.getItem('cbsg.handle'), 'KallangRider');
  assert.deepEqual(local.json('cbsg.voted'), ['f1', 'f2']);
  assert.deepEqual(local.json('cbsg.active'), { last: '2026-W49', first: '2026-W40' });
  assert.match(local.getItem('cbsg.migrated'), /^\d{13}$/);
  // never carried: caches that refill, a ride in progress, the outgoing feedback queue
  for (const key of ['wx', 'env', 'rec', 'cbsg.fbqueue']) assert.equal(local.getItem(key), null, key);
  assert.deepEqual(replaced, ['/'], 'the fragment leaves the address bar (and so any later share or bookmark)');
  assert.equal(gc.path, 'handoff-in');
  assert.equal(gc.title, 'handoff-in');
  assert.equal(gc.event, true);
  assert.equal(gc.referrer, '');
  // non-ASCII text survives the UTF-8 -> base64url -> UTF-8 trip
  const unicode = storage({ 'cbsg.handle': '骑手 Ah Seng', 'cbsg.saved': [{ name: 'Café • Kallang', rk: 'poi', rv: 'Café • Kallang' }] });
  const landed = arrive(`${NEW}#${fragmentFor(unicode)}`).local;
  assert.equal(landed.getItem('cbsg.handle'), '骑手 Ah Seng');
  assert.equal(landed.json('cbsg.saved')[0].name, 'Café • Kallang');
});

test('the 8 KB cap sheds votes first, then recent places, and never a saved place', () => {
  const long = i => `${'Siglap Linear Park (Jalan B’wan-Upp East Coast Road) '.slice(0, 60)}${String(i).padStart(3, '0')}`;
  const saved = Array.from({ length: 12 }, (_, i) => ({ name: long(i), rk: 'poi', rv: long(i) }));
  const recent = Array.from({ length: 6 }, (_, i) => ({ name: long(100 + i), rk: 'poi', rv: long(100 + i) }));
  const voted = Array.from({ length: 260 }, (_, i) => `${String(i).padStart(4, '0')}-0b8e5f0e-5f7a-4c8e-9d3c-7d8a5e4c3b2a`);
  const payload = H.collect(storage({ 'cbsg.saved': saved, 'cbsg.recent': recent, 'cbsg.voted': voted }).getItem);
  assert.equal(payload.v.length, 200, 'at most the newest 200 votes are considered');
  assert.equal(payload.v.at(-1), voted.at(-1));

  const full = `${H.PREFIX}${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
  assert.ok(full.length > H.CAP, 'fixture must exceed the cap');
  const fragment = H.encode(payload);
  assert.ok(fragment.length <= H.CAP && H.CAP === 8192);
  const sent = JSON.parse(Buffer.from(fragment.slice(H.PREFIX.length), 'base64url').toString('utf8'));
  assert.deepEqual(sent.s, plain(payload.s), 'every saved place is kept');
  assert.deepEqual(sent.r, plain(payload.r), 'recent places are kept while shedding votes is enough');
  assert.ok(sent.v.length > 0 && sent.v.length < 200, 'some votes were shed');
  assert.deepEqual(sent.v, plain(payload.v.slice(-sent.v.length)), 'the oldest votes go first');

  // A tighter cap: votes are all gone before the first recent place is dropped, newest recent kept.
  const tight = H.encode(payload, 3200);
  const t = JSON.parse(Buffer.from(tight.slice(H.PREFIX.length), 'base64url').toString('utf8'));
  assert.equal(t.v.length, 0);
  assert.ok(t.r.length < 6);
  assert.deepEqual(t.r, plain(payload.r.slice(0, t.r.length)));
  assert.deepEqual(t.s, plain(payload.s));
  // Saved places never shed: if even they cannot fit, there is no handoff at all (the rider stays put).
  assert.equal(H.encode(payload, 1500), null);
});

test('real saved places always fit: 12 of the longest bundled names stay well under the cap', () => {
  const longest = "Siglap Linear Park (Jalan B'wan-Upp East Coast Road)";   // 52 chars, the longest park name
  const saved = Array.from({ length: 12 }, () => ({ name: longest, rk: 'poi', rv: longest }));
  const fragment = H.encode(H.collect(storage({ ...OLD_RIDER, 'cbsg.saved': saved, 'cbsg.voted': [] }).getItem));
  assert.ok(fragment.length < 3000, `${fragment.length}`);
  // Worst case the whitelist allows (80-character names, 12 saved + 6 recent) still fits without shedding saved.
  const max = 'x'.repeat(80);
  const worst = H.collect(storage({ 'cbsg.saved': Array(12).fill({ name: max, rk: 'poi', rv: max }), 'cbsg.recent': Array(6).fill({ name: max, rk: 'poi', rv: max }) }).getItem);
  assert.ok(H.encode(worst).length <= H.CAP);
});

test('the sender carries only whitelisted keys and well-formed values', () => {
  const payload = plain(H.collect(storage({
    'cbsg.saved': [
      SAVED[0],
      { name: '<img src=x onerror=alert(1)>', rk: 'poi', rv: 'x' },     // markup in a name
      { name: 'No kind', rv: 'x' },
      { name: 'Bad kind', rk: 'url', rv: 'https://evil.example' },
      { name: ['array'], rk: 'poi', rv: 'x' },
      { name: 'x'.repeat(81), rk: 'poi', rv: 'x' },
      'just a string', null,
      { name: 'Extra fields dropped', rk: 'postcode', rv: '018956', lat: 1.3, evil: true }
    ],
    'cbsg.recent': '{corrupt',
    theme: 'neon', 'cbsg.device': 'short', 'cbsg.handle': 'x'.repeat(41),
    'cbsg.voted': ['ok-1', '../../etc', 42, 'ok-2'], 'cbsg.active': { last: '2026-W40', first: '2026-W49' },
    'cbsg.fbqueue': [{ id: 'q' }], rec: { v: 1 }, wx: {}, env: {}, 'unrelated.key': 'x'
  }).getItem));
  assert.deepEqual(payload, {
    s: [SAVED[0], { name: 'Extra fields dropped', rk: 'postcode', rv: '018956' }],
    r: [], v: ['ok-1', 'ok-2']
  });
  assert.deepEqual(Object.keys(plain(H.collect(storage(OLD_RIDER).getItem))).sort(), ['a', 'd', 'h', 'r', 's', 't', 'v']);
});

test('hostile or garbage fragments change nothing, never throw, and always leave the address bar', () => {
  const b64 = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
  const existing = { 'cbsg.saved': [SAVED[0]], theme: 'light' };
  const hostile = [
    'cbsg-handoff=', 'cbsg-handoff=v1.', 'cbsg-handoff=v1.%%%', 'cbsg-handoff=v1.!!!!', 'cbsg-handoff=v2.' + b64({ s: SAVED }),
    'cbsg-handoff=v1.' + b64('not json'), 'cbsg-handoff=v1.' + b64([SAVED]), 'cbsg-handoff=v1.' + b64(null),
    'cbsg-handoff=v1.' + b64('"a string"'), 'cbsg-handoff=v1.' + b64(12), 'cbsg-handoff=v1.' + Buffer.from([0xff, 0xfe, 0x00]).toString('base64url'),
    'cbsg-handoff=v1.' + b64({ s: 'x'.repeat(13000) }),                       // over the receiver's size limit
    'cbsg-handoff=v1.' + b64({ s: { 0: SAVED[0] }, r: 5, v: { length: 3 }, t: ['dark'], d: { toString: 1 }, a: 'W49' })
  ];
  for (const fragment of hostile) {
    const local = storage(existing);
    const { replaced, gc } = arrive(`${NEW}?utm=x#${fragment}`, local);
    assert.deepEqual(local.writes, [], fragment.slice(0, 40));
    assert.deepEqual(replaced, ['/?utm=x'], 'fragment removed, query kept');
    assert.equal(gc.path === 'handoff-in', false, 'not counted as an arrival');
  }
  // Well-formed JSON with hostile members: only the whitelisted, well-formed parts land, never markup,
  // never other keys, never prototype tricks.
  const evil = {
    __proto__: { polluted: true },
    s: [{ name: '<script>alert(1)</script>', rk: 'poi', rv: 'x' }, { name: 'Ok place', rk: 'poi', rv: 'Ok place', onerror: 'x' }],
    r: [{ name: 'javascript', rk: 'javascript', rv: 'alert(1)' }],
    t: 'dark;background:url(x)', d: 'x'.repeat(65), h: 'Name\u0000with control', v: ['<b>', 'fine-id'],
    a: { last: '2026-W49', first: '2026-W40', extra: 1 }, wx: { areas: [] }, rec: { track: [] }, 'cbsg.fbqueue': [1]
  };
  // Prepend prototype-pollution keys inside the top-level object (JSON.stringify cannot emit "__proto__" itself).
  const json = '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},' + JSON.stringify(evil).slice(1);
  const local = storage();
  arrive(`${NEW}#cbsg-handoff=v1.${b64(json)}`, local);
  assert.deepEqual([...local.data.keys()].sort(), ['cbsg.active', 'cbsg.migrated', 'cbsg.saved', 'cbsg.voted']);
  assert.deepEqual(local.json('cbsg.saved'), [{ name: 'Ok place', rk: 'poi', rv: 'Ok place' }]);
  assert.deepEqual(local.json('cbsg.voted'), ['fine-id']);
  assert.deepEqual(local.json('cbsg.active'), { last: '2026-W49', first: '2026-W40' });
  assert.equal({}.polluted, undefined);
  // No fragment, or a different one: the receiver does nothing at all.
  for (const url of [NEW, `${NEW}#pledge`, `${NEW}#toggle-goatcounter`]) {
    const quiet = arrive(url, storage(existing));
    assert.deepEqual(quiet.local.writes, []);
    assert.deepEqual(quiet.replaced, []);
  }
  // Storage that throws never breaks the page (the receiver runs before app.js).
  const blocked = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.doesNotThrow(() => arrive(`${NEW}#${fragmentFor(storage(OLD_RIDER))}`, blocked));
});

test('merge rules: existing entries first, caps 12 and 6, settings only if absent, a repeat import is harmless', () => {
  const place = name => ({ name, rk: 'poi', rv: name });
  const newSite = storage({
    'cbsg.saved': [place('Mine 1'), place('Gardens by the Bay'), ...Array.from({ length: 8 }, (_, i) => place(`Mine ${i + 2}`))],
    'cbsg.recent': [place('Recent mine')], theme: 'light', 'cbsg.device': 'new-site-device-0001',
    'cbsg.voted': ['f2', 'f9'], 'cbsg.active': { last: '2026-W50', first: '2026-W50' }
  });
  const oldSaved = [place('Gardens by the Bay'), ...Array.from({ length: 11 }, (_, i) => place(`Old ${i + 1}`))];
  const fragment = fragmentFor(storage({ ...OLD_RIDER, 'cbsg.saved': oldSaved }));
  arrive(`${NEW}#${fragment}`, newSite);
  const saved = newSite.json('cbsg.saved').map(p => p.name);
  assert.equal(saved.length, 12, 'capped at 12');
  assert.deepEqual(saved.slice(0, 10), ['Mine 1', 'Gardens by the Bay', ...Array.from({ length: 8 }, (_, i) => `Mine ${i + 2}`)], 'existing first, unchanged');
  assert.deepEqual(saved.slice(10), ['Old 1', 'Old 2'], 'new places fill only the free slots, by name');
  assert.deepEqual(newSite.json('cbsg.recent').map(p => p.name), ['Recent mine', 'Bishan-Ang Mo Kio Park']);
  assert.equal(newSite.getItem('theme'), 'light', 'a setting already on the new site wins');
  assert.equal(newSite.getItem('cbsg.device'), 'new-site-device-0001');
  assert.equal(newSite.getItem('cbsg.handle'), 'KallangRider', 'absent settings are filled');
  assert.deepEqual(newSite.json('cbsg.voted'), ['f2', 'f9', 'f1'], 'votes unioned, existing first');
  assert.deepEqual(newSite.json('cbsg.active'), { last: '2026-W50', first: '2026-W50' }, 'the weekly record already here wins');

  // A repeat import (the old address forwards on every open) changes nothing but the migrated time.
  const before = Object.fromEntries([...newSite.data].filter(([key]) => key !== 'cbsg.migrated'));
  newSite.writes.length = 0;
  arrive(`${NEW}#${fragment}`, newSite);
  assert.deepEqual(Object.fromEntries([...newSite.data].filter(([key]) => key !== 'cbsg.migrated')), before);
  assert.deepEqual(newSite.writes, ['cbsg.migrated']);

  // An unexpected stored value is never overwritten; other keys still merge.
  const odd = storage({ 'cbsg.saved': { not: 'a list' } });
  arrive(`${NEW}#${fragment}`, odd);
  assert.deepEqual(odd.json('cbsg.saved'), { not: 'a list' });
  assert.equal(odd.getItem('theme'), 'dark');
});

test('carrying the weekly record keeps a moved rider out of first-active and keeps their retention week', () => {
  const M = (() => { const module = { exports: {} }; vm.runInNewContext(read('metrics.js'), { module }); return module.exports; })();
  const arrived = arrive(`${NEW}#${fragmentFor(storage(OLD_RIDER))}`).local;
  const stored = JSON.parse(arrived.getItem('cbsg.active'));
  const sameWeek = plain(M.decide(stored, '2026-W49'));
  assert.equal(sameWeek, null, 'already counted this week on the old address: no second active-week');
  assert.deepEqual(plain(M.decide(stored, '2026-W50')).events, ['active-week'], 'no false first-active');
  assert.deepEqual(plain(M.decide(stored, '2026-W44')).events.includes('retained-w4'), false);
  assert.deepEqual(plain(M.decide({ last: '2026-W43', first: '2026-W40' }, '2026-W44')).events, ['active-week', 'retained-w4'],
    'the original first week still drives retained-w4');
  assert.deepEqual(plain(M.decide(null, '2026-W50')).events, ['active-week', 'first-active'], 'what not carrying it would send');
});

test('GoatCounter paths stay continuous on every host; preview arrivals are prefixed', () => {
  // v50 counted every production app view as /cycling-buddy-sg/ (its canonical was on the same host).
  // The canonical now names the new domain, so the path is set explicitly, one per channel, and a query
  // such as ?fbclid=… or ?handoff=force never splits the row. (GoatCounter still sends the query apart.)
  const path = url => { const fn = arrive(url).gc.path; assert.equal(typeof fn, 'function', url); return fn('/whatever/?fbclid=x'); };
  for (const url of [NEW, `${NEW}index.html`, `${NEW}?utm_source=x`, 'https://www.cyclingbuddysg.com/',
    'https://jiaenlin.github.io/cycling-buddy-sg/', 'https://jiaenlin.github.io/cycling-buddy-sg/index.html?fbclid=y',
    'https://jiaenlin.github.io/cycling-buddy-sg/?handoff=force', 'http://127.0.0.1:4173/']) {
    assert.equal(path(url), '/cycling-buddy-sg/', url);
  }
  for (const url of ['https://preview.cyclingbuddysg.com/', 'https://preview.cyclingbuddysg.com/index.html',
    'https://jiaenlin.github.io/cycling-buddy-sg-preview/']) {
    assert.equal(path(url), '/cycling-buddy-sg-preview/', url);
  }
  const preview = arrive(`https://preview.cyclingbuddysg.com/#${fragmentFor(storage(OLD_RIDER))}`);
  assert.equal(preview.gc.path, 'preview/handoff-in');
  assert.equal(preview.local.getItem('cbsg.saved') !== null, true, 'preview origin keys are bare (separate origin)');
  // On the old preview sub-path (shared origin) a transfer lands in the preview: namespace.
  const subPath = arrive(`https://jiaenlin.github.io/cycling-buddy-sg-preview/#${fragmentFor(storage(OLD_RIDER))}`);
  assert.ok(subPath.local.getItem('preview:cbsg.saved') && subPath.local.getItem('cbsg.saved') === null);
});

test('decide(): only the old address, only people, only online, never mid-ride, only when accepted', () => {
  const base = { oldSite: true, bot: false, online: true, rideActive: false, accept: true, force: false, standalone: false, interacted: false, explicit: false };
  const d = over => H.decide({ ...base, ...over });
  assert.equal(d({}), 'go');
  assert.equal(d({ oldSite: false }), 'stay', 'never on the new hosts or a dev server');
  assert.equal(d({ bot: true }), 'stay', 'crawlers and automated browsers never move');
  assert.equal(d({ bot: true, force: true, explicit: true }), 'stay');
  assert.equal(d({ online: false }), 'stay');
  assert.equal(d({ rideActive: true }), 'stay', 'a ride in progress delays the handoff');
  assert.equal(d({ accept: null }), 'stay', 'no answer from handoff.json (down, timed out, offline)');
  assert.equal(d({ accept: null, force: true }), 'stay', 'force never skips the reachability check');
  assert.equal(d({ accept: false }), 'stay', 'the kill switch');
  assert.equal(d({ accept: false, force: true }), 'go', '?handoff=force skips only the accept value');
  assert.equal(d({ standalone: true }), 'sheet', 'installed apps get the sheet, never an automatic redirect');
  assert.equal(d({ standalone: true, explicit: true }), 'sheet');
  assert.equal(d({ interacted: true }), 'sheet', 'never yank a rider who already started using the page');
  assert.equal(d({ interacted: true, explicit: true }), 'go', 'unless they asked for it (?handoff=1)');
});

test('a ride started in the last 24 hours counts as in progress', () => {
  const now = Date.parse('2026-12-01T09:00:00+08:00');
  const ride = (rec) => H.rideActive(storage(rec === undefined ? {} : { rec }).getItem, now);
  assert.equal(ride(), false);
  assert.equal(ride({ v: 1, track: [], recStartEpoch: now - 10 * 60_000 }), true);
  assert.equal(ride({ v: 1, track: [], recStartEpoch: now - 23.9 * 36e5 }), true);
  assert.equal(ride({ v: 1, track: [], recStartEpoch: now - 24.1 * 36e5 }), false, 'app.js discards a ride older than 24 h too');
  assert.equal(ride({ v: 1, track: [] }), false);
  assert.equal(ride('{corrupt'), false);
  assert.equal(ride({ v: 1, recStartEpoch: now + 60_000 }), true, 'a clock in the future stays on the safe side');
});

test('crawlers, link previews and automated browsers are recognised; ordinary phones are not', () => {
  const bots = [
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)',
    'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'DuckDuckBot/1.1; (+http://duckduckgo.com/duckduckbot.html)',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)',
    'Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)', 'WhatsApp/2.23.20.0', 'TelegramBot (like TwitterBot)',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/149.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse'
  ];
  for (const ua of bots) assert.equal(H.isBot(ua, false), true, ua);
  const people = [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 12; Cubot X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 13; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.0.0',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:131.0) Gecko/20100101 Firefox/131.0'
  ];
  for (const ua of people) assert.equal(H.isBot(ua, false), false, ua);
  assert.equal(H.isBot(people[0], true), true, 'navigator.webdriver marks any automated browser');
});

test('the sender ships switched off, uses the same Worker as feedback.js, and is never precached', () => {
  // Flipping the switch is its own release: change handoff.json AND this pin together
  // (docs/operations/DOMAIN_MOVE.md, "Go live"). A revert of that release flips both back.
  assert.deepEqual(JSON.parse(read('handoff.json')), { accept: false });
  assert.equal(H.FEEDBACK_API, read('feedback.js').match(/const FEEDBACK_API = '([^']+)'/)[1]);
  assert.equal(H.NEW_URL, 'https://cyclingbuddysg.com/');
  assert.equal(H.OLD_URL, 'https://jiaenlin.github.io/cycling-buddy-sg/');
  assert.equal(H.PROBE_URL, 'https://cyclingbuddysg.com/handoff.json');
  const sw = read('sw.js');
  assert.ok(!/['"]handoff\.js['"]/.test(sw.slice(sw.indexOf('SHELL_ASSETS'), sw.indexOf('];', sw.indexOf('SHELL_ASSETS')))));
  const deploy = JSON.parse(read('release/deployment-assets.json')).supplementalRuntimeAssets;
  assert.ok(deploy.includes('handoff.js') && deploy.includes('handoff.json'), 'hashed and HTTP-verified each release');
  // The sender never deletes the rider's data on the old address (it may only rewrite the outgoing queue).
  const source = read('handoff.js');
  assert.doesNotMatch(source, /removeItem|localStorage\.clear/);
  assert.deepEqual([...source.matchAll(/localStorage\.setItem\(storeKey\('([^']+)'\)/g)].map(m => m[1]), ['cbsg.fbqueue']);
});

// Drops every <script …>…</script …> element by scanning, not by one regex pass (a crawler's view of the page).
function stripScripts(html) {
  const lower = html.toLowerCase();
  let out = '', i = 0;
  for (let start; (start = lower.indexOf('<script', i)) !== -1;) {
    out += html.slice(i, start);
    const close = lower.indexOf('</script', start);
    const end = close === -1 ? -1 : lower.indexOf('>', close);
    i = end === -1 ? html.length : end + 1;
  }
  return out + html.slice(i);
}

test('both addresses stay crawlable: real HTML title, description and content without JavaScript', () => {
  // The same index.html is served at the old and the new address. Strip every script: what remains is what
  // a crawler that does not run JavaScript sees, and it must be a complete, indexable page.
  const html = read('index.html');
  const noJs = stripScripts(html);
  assert.ok(!/<script/i.test(noJs), 'every script element removed');
  assert.match(noJs, /<title>Cycling Buddy SG: Singapore Cycling Map &amp; PCN Route Planner<\/title>/);
  const description = noJs.match(/<meta name="description" content="([^"]+)">/)[1];
  assert.ok(description.length <= 160 && description.includes('CyclingBuddy'), description);
  assert.match(noJs, /<link rel="canonical" href="https:\/\/cyclingbuddysg\.com\/">/);
  assert.match(noJs, /<meta property="og:url" content="https:\/\/cyclingbuddysg\.com\/">/);
  for (const text of ['Park Connector Network (PCN)', 'Does it work offline?', 'Is Cycling Buddy SG free?', 'Your location stays on your device']) {
    assert.ok(noJs.includes(text), `visible content without JS: ${text}`);
  }
  assert.doesNotMatch(html, /<meta[^>]+name=["'](?:robots|googlebot)["'][^>]*(?:noindex|none)/i, 'never noindex');
  assert.doesNotMatch(html, /<meta[^>]+http-equiv=["']refresh["']/i, 'never a meta refresh');
  // Structured data names the new address throughout; the old address appears in it nowhere.
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const urls = JSON.stringify(ld).match(/https:\/\/[^"\s#]+/g).filter(url => !/^https:\/\/(?:github\.com|schema\.org|t\.me)\b/.test(url));   // own profiles (sameAs)
  assert.ok(urls.length > 5 && urls.every(url => url.startsWith('https://cyclingbuddysg.com/')), urls.join(' '));
  // The brand's other spellings (the press wrote "CyclingBuddy") and its own profiles, for disambiguation.
  const app = ld['@graph'].find(node => node['@type'] === 'WebApplication');
  assert.deepEqual(app.alternateName, ['Cycling Buddy Singapore', 'CyclingBuddy', 'CyclingBuddy SG', 'CyclingBuddySG']);
  assert.deepEqual(app.sameAs, ['https://github.com/JiaenLin/cycling-buddy-sg', 'https://t.me/cyclingbuddysg']);
  assert.equal('subjectOf' in app || 'hasPart' in app, false, 'news and guides only once confirmed / shipped');
  // Preview is noindexed by script (identical files, so not in the HTML); production never is.
  for (const url of ['https://preview.cyclingbuddysg.com/', 'https://jiaenlin.github.io/cycling-buddy-sg-preview/']) {
    const run = arrive(url);
    assert.deepEqual(run.added, [{ tag: 'meta', name: 'robots', content: 'noindex, nofollow' }], url);
    assert.equal(run.title, 'Cycling Buddy SG (Preview)');
  }
  for (const url of [NEW, 'https://www.cyclingbuddysg.com/', 'https://jiaenlin.github.io/cycling-buddy-sg/', 'http://127.0.0.1:4173/']) {
    assert.deepEqual(arrive(url).added, [], url);
  }
  // The handoff never blocks the page: async, after app.js.
  assert.match(html, /<script src="app\.js"><\/script>\n<script async src="handoff\.js"><\/script>/);
  // robots.txt allows everything and names the new sitemap; the sitemap lists only the new address.
  assert.match(read('robots.txt'), /^User-agent: \*\nAllow: \/\n\nSitemap: https:\/\/cyclingbuddysg\.com\/sitemap\.xml\n$/);
  const locs = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  assert.deepEqual(locs, ['https://cyclingbuddysg.com/', 'https://cyclingbuddysg.com/what-we-collect.html']);
  const hostsLinked = text => [...text.matchAll(/https:\/\/[^\s)<>"'\]]+/g)].map(match => { try { return new URL(match[0]).host; } catch { return ''; } });
  for (const file of ['README.md', 'llms.txt']) assert.ok(hostsLinked(read(file)).some(host => host === 'cyclingbuddysg.com'), file);
});
