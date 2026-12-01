import { expect, test } from '@playwright/test';
import { TEST_STYLE, WEATHER } from '../helpers/app-fixture.mjs';

// Domain move end to end (docs/operations/DOMAIN_MOVE.md). This checkout is served as BOTH origins with
// page.route — the old address https://jiaenlin.github.io/cycling-buddy-sg/ and the new
// https://cyclingbuddysg.com/ — so the real handoff.js sender, the real index.html receiver and the real
// app run on two separate origins with separate storage, exactly as riders will see them.
const OLD = 'https://jiaenlin.github.io/cycling-buddy-sg/';
const NEW = 'https://cyclingbuddysg.com/';
// The checkout under test: this run's baseURL (playwright.config.mjs), so a run on another port never
// fetches pages from a different tree that happens to be listening on the default port.
const local = () => String(test.info().project.use.baseURL || 'http://127.0.0.1:4173').replace(/\/$/, '');
const WORKER = 'https://cbsg-feedback.jiaenlin999.workers.dev';

const served = url => (url.hostname === 'jiaenlin.github.io' && url.pathname.startsWith('/cycling-buddy-sg/'))
  || url.hostname === 'cyclingbuddysg.com' || url.hostname === 'preview.cyclingbuddysg.com';

// GoatCounter stand-in: records every hit (host, path, event or view) through a binding that survives
// navigation, and counts the page view on load the way the vendored script does unless told not to.
const GOATCOUNTER = `(function(){
  var gc = window.goatcounter = window.goatcounter || {};
  gc.count = function(v){
    v = v || {};
    var p = v.path !== undefined ? v.path : typeof gc.path === 'function' ? gc.path(location.pathname) : (gc.path || location.pathname);
    window.__recordGc(location.hostname + ' ' + p + ((v.event || gc.event) ? ' event' : ' view'));
  };
  if(!gc.no_onload) gc.count();
})();`;

const CANCELLED_LOAD = /^(?:NetworkError when attempting to fetch resource\.|The operation was aborted\.|Failed to fetch|Load failed)\s*$/;

async function serveBothOrigins(page, options = {}) {
  const state = { accept: false, probe: 'ok', gate: null, probes: [], posts: [], gc: [], errors: [], cancelled: [] };
  const LOCAL = local();
  // Leaving a page cancels its in-flight loads, and under Playwright, Firefox reports each cancelled fetch
  // of the page being left (app.js startup fetches have no .catch) as a page error that no rider ever sees.
  // Those, and only those, are kept apart; every other page error fails the test.
  page.on('pageerror', error => (CANCELLED_LOAD.test(error.message) ? state.cancelled : state.errors).push(error.message));
  await page.addInitScript(({ bot }) => {
    // Playwright marks every page as automated; riders' browsers are not. (The crawler test keeps it.)
    if(!bot) Object.defineProperty(Navigator.prototype, 'webdriver', { configurable: true, get: () => false });
    // Service workers are blocked in these projects; stand in for registration as the app fixture does.
    const registration = { waiting: null, installing: null, addEventListener() {}, update: async () => {} };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
      controller: null, register: async () => registration, addEventListener() {}
    } });
  }, { bot: Boolean(options.bot) });
  await page.exposeBinding('__recordGc', (_source, hit) => { state.gc.push(hit); });
  await page.route(url => served(url), async route => {
    const url = new URL(route.request().url());
    const pathname = url.hostname === 'jiaenlin.github.io' ? url.pathname.replace(/^\/cycling-buddy-sg\//, '/') : url.pathname;
    // A reload or redirect can cancel the request meanwhile; then there is nothing left to answer.
    try { await route.fulfill({ response: await route.fetch({ url: `${LOCAL}${pathname}${url.search}` }) }); } catch {}
  });
  await page.route('https://tiles.openfreemap.org/styles/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(TEST_STYLE) }));
  await page.route('https://api-open.data.gov.sg/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(WEATHER) }));
  await page.route('**/favicon.ico', route => route.fulfill({ status: 204, body: '' }));
  await page.route('**/vendor/goatcounter-count.js', route => route.fulfill({ status: 200, contentType: 'text/javascript', body: GOATCOUNTER }));
  await page.route(`${NEW}handoff.json`, async route => {
    state.probes.push(route.request().headers().origin || 'same-origin');
    if (state.gate) await state.gate;                                // held until the test lets it answer
    if (state.probe === 'abort') return route.abort();
    if (state.probe === 'hang') return;   // never answers: the sender's 3 s timeout decides
    await route.fulfill({
      status: state.probe === '503' ? 503 : 200,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'max-age=600' },
      body: JSON.stringify({ accept: state.accept })
    }).catch(() => {});
  });
  await page.route(`${WORKER}/**`, route => {
    state.posts.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"ok":true}' });
  });
  return state;
}

// A test-driven navigation away from a page whose app is still loading cancels those loads, and Firefox
// reports each as a page error. Let the page settle first so state.errors holds only real errors (the
// handoff's own exit marks its cancelled loads as handled; see leave() in handoff.js).
const settle = page => page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
const appReady = page => page.waitForFunction(() => { try { return Boolean(map.getLayer('closed-marker')) && mapLoaded; } catch { return false; } });
// The sender's decision on the old address ('stay' or 'sheet'; 'go' navigates away instead).
async function decision(page) {
  await page.waitForFunction(() => window.CbsgHandoff && window.CbsgHandoff.ready);
  return page.evaluate(() => window.CbsgHandoff.ready);
}
async function openOld(page, search = '') {
  await settle(page); await page.goto(`${OLD}${search}`, { waitUntil: 'domcontentloaded' });
  await appReady(page);
}
async function arrivedOnNew(page) {
  await page.waitForURL(url => url.hostname === 'cyclingbuddysg.com', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.url()).toBe(NEW);          // the fragment is gone from the address bar
  await appReady(page);
}
// What a rider keeps (wx and env are caches the app itself refreshes on every load, on either address).
const RIDER_KEYS = ['cbsg.saved', 'cbsg.recent', 'theme', 'cbsg.device', 'cbsg.handle', 'cbsg.voted', 'cbsg.active'];
const storageOf = async (page, origin) => Object.fromEntries(
  ((await page.context().storageState()).origins.find(entry => entry.origin === origin)?.localStorage || []).map(({ name, value }) => [name, value]));

// An existing rider on the old address: everything the app keeps, under the production key names.
async function seedOldRider(page) {
  await page.evaluate(() => {
    const now = Date.now();
    const put = (key, value) => localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    put('cbsg.saved', [{ name: 'Gardens by the Bay', rk: 'poi', rv: 'Gardens by the Bay' }, { name: 'Postcode 018956', rk: 'postcode', rv: '018956' }]);
    put('cbsg.recent', [{ name: 'Admiralty MRT', rk: 'poi', rv: 'Admiralty MRT' }]);
    put('theme', 'dark');
    put('cbsg.device', '3f2a9c1e-77aa-4b4b-9a51-0c6a4f1d2e3b');
    put('cbsg.handle', 'KallangRider');
    put('cbsg.voted', ['f1', 'f2']);
    put('cbsg.active', { last: '2026-W49', first: '2026-W40' });
    put('wx', { areas: [{ area: 'Bedok', forecast: 'Fair', lat: 1.32, lng: 103.93 }], validText: 'OLD SNAPSHOT', upd: now, at: now });
    put('env', { uv: 7, at: now });
    put('cbsg.fbqueue', [{ id: 'queued-1', kind: 'comment', note: 'queued while offline', appVersion: 'cbsg-v49', ts: now }]);
  });
}

test.describe('domain move handoff', () => {
  test('moves a rider from the old address: data merges, the fragment is cleared, old data stays', async ({ page }) => {
    const state = await serveBothOrigins(page);
    await openOld(page);
    expect(await decision(page)).toBe('stay');                     // shipped switched off
    expect(state.probes).toEqual([`https://jiaenlin.github.io`]);
    await seedOldRider(page);
    const before = await storageOf(page, 'https://jiaenlin.github.io');

    state.accept = true;
    await settle(page); await page.reload({ waitUntil: 'domcontentloaded' });
    await arrivedOnNew(page);
    const moved = await storageOf(page, 'https://cyclingbuddysg.com');
    expect(JSON.parse(moved['cbsg.saved'])).toEqual(JSON.parse(before['cbsg.saved']));
    expect(JSON.parse(moved['cbsg.recent'])).toEqual(JSON.parse(before['cbsg.recent']));
    expect(moved.theme).toBe('dark');
    expect(moved['cbsg.device']).toBe(before['cbsg.device']);
    expect(moved['cbsg.handle']).toBe('KallangRider');
    expect(JSON.parse(moved['cbsg.voted'])).toEqual(['f1', 'f2']);
    expect(JSON.parse(moved['cbsg.active'])).toEqual({ last: '2026-W49', first: '2026-W40' });
    expect(moved['cbsg.migrated']).toMatch(/^\d{13}$/);
    for (const key of ['rec', 'cbsg.fbqueue']) expect(moved[key]).toBeUndefined();
    expect(moved.wx || '').not.toContain('OLD SNAPSHOT');            // caches are not carried (the new app fetches its own)
    expect(moved.env || '').not.toBe(before.env);
    // the app on the new address started with the moved settings and lists the moved places
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark');
    expect(await page.evaluate(() => lsGet('cbsg.saved').map(p => p.name))).toEqual(['Gardens by the Bay', 'Postcode 018956']);
    expect(await page.evaluate(() => location.hash)).toBe('');

    // queued feedback was sent from the old address first; nothing else about the old data changed
    expect(state.posts.map(post => post.id)).toEqual(['queued-1']);
    const after = await storageOf(page, 'https://jiaenlin.github.io');
    expect(after['cbsg.fbqueue']).toBe('[]');
    const riderData = data => Object.fromEntries(RIDER_KEYS.map(key => [key, data[key]]));
    expect(riderData(after)).toEqual(riderData(before));

    // analytics: a page view and handoff-out on the old address; handoff-in INSTEAD of a view on the new
    expect(state.gc).toContain('jiaenlin.github.io /cycling-buddy-sg/ view');
    expect(state.gc).toContain('jiaenlin.github.io handoff-out event');
    expect(state.gc).toContain('cyclingbuddysg.com handoff-in event');
    expect(state.gc.filter(hit => hit.split(' ')[0] === 'cyclingbuddysg.com' && hit.endsWith(' view'))).toEqual([]);

    // A repeat import (the old address forwards on every open) changes nothing but the migrated time.
    await page.evaluate(() => localStorage.setItem('theme', 'light'));   // the rider changed theme on the NEW site
    const settled = await storageOf(page, 'https://cyclingbuddysg.com');
    await settle(page); await page.goto(OLD, { waitUntil: 'domcontentloaded' });
    await arrivedOnNew(page);
    const again = await storageOf(page, 'https://cyclingbuddysg.com');
    expect({ ...again, 'cbsg.migrated': '' }).toEqual({ ...settled, 'cbsg.migrated': '' });
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('light');
    // A plain later visit to the new address imports nothing and counts an ordinary page view on the old path.
    state.gc.length = 0;
    await settle(page); await page.goto(NEW, { waitUntil: 'domcontentloaded' });
    await appReady(page);
    await expect.poll(() => state.gc).toContain('cyclingbuddysg.com /cycling-buddy-sg/ view');
    expect(state.errors).toEqual([]);
  });

  test('an active ride delays the handoff until the next open after Stop', async ({ page }) => {
    const state = await serveBothOrigins(page);
    await openOld(page);
    expect(await decision(page)).toBe('stay');
    await page.evaluate(() => {
      localStorage.setItem('cbsg.saved', JSON.stringify([{ name: 'Gardens by the Bay', rk: 'poi', rv: 'Gardens by the Bay' }]));
      localStorage.setItem('rec', JSON.stringify({ v: 1, track: [[103.80, 1.30], [103.8005, 1.3005]], recDist: 70, recStartEpoch: Date.now() - 600_000 }));
    });
    state.accept = true;
    state.probes.length = 0;
    await settle(page); await page.reload({ waitUntil: 'domcontentloaded' });
    await appReady(page);
    expect(await decision(page)).toBe('stay');
    expect(state.probes).toEqual([]);                              // a ride in progress: not even asked
    await expect.poll(() => page.evaluate(() => recording)).toBe(true);   // the ride resumed on the old address
    expect(page.url()).toBe(OLD);

    await page.evaluate(() => stopRec());                           // Stop clears the ride…
    expect(page.url()).toBe(OLD);                                   // …and the summary is not yanked away
    await settle(page); await page.reload({ waitUntil: 'domcontentloaded' });           // the next open moves
    await arrivedOnNew(page);
    expect(await page.evaluate(() => lsGet('cbsg.saved').map(p => p.name))).toEqual(['Gardens by the Bay']);
    expect(state.errors).toEqual([]);
  });

  test('offline, a failed or silent probe, or accept:false all stay on the old address', async ({ page }) => {
    const state = await serveBothOrigins(page);
    await openOld(page);
    await seedOldRider(page);
    const before = await storageOf(page, 'https://jiaenlin.github.io');
    for (const [probe, accept] of [['ok', false], ['503', true], ['abort', true], ['hang', true]]) {
      Object.assign(state, { probe, accept });
      state.probes.length = 0;
      await settle(page); await page.reload({ waitUntil: 'domcontentloaded' });
      expect(await decision(page), `${probe} accept:${accept}`).toBe('stay');
      expect(state.probes.length).toBe(1);
      expect(page.url()).toBe(OLD);
    }
    expect(state.posts).toEqual([]);                                // nothing leaves unless the move happens
    // offline: not even asked
    Object.assign(state, { probe: 'ok', accept: true });
    state.probes.length = 0;
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false }));
    await settle(page); await page.reload({ waitUntil: 'domcontentloaded' });
    expect(await decision(page)).toBe('stay');
    expect(state.probes).toEqual([]);
    expect(page.url()).toBe(OLD);
    const after = await storageOf(page, 'https://jiaenlin.github.io');
    for (const key of [...RIDER_KEYS, 'cbsg.fbqueue']) expect(after[key], key).toBe(before[key]);
    expect(await storageOf(page, 'https://cyclingbuddysg.com')).toEqual({});
    expect(state.errors).toEqual([]);
  });

  test('an installed app gets the "We\'ve moved" sheet instead of a redirect; Open carries the data', async ({ page }) => {
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = query => (/display-mode:\s*standalone/.test(query)
        ? { matches: true, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }
        : real(query));
    });
    const state = await serveBothOrigins(page);
    await openOld(page);
    await seedOldRider(page);
    state.accept = true;
    await settle(page); await page.reload({ waitUntil: 'domcontentloaded' });
    await appReady(page);
    expect(await decision(page)).toBe('sheet');
    const sheet = page.locator('#movedSheet');
    await expect(sheet).toHaveClass(/\bopen\b/);
    await expect(sheet).toHaveAttribute('role', 'dialog');
    await expect(sheet).toHaveAttribute('aria-modal', 'true');
    await expect(page.getByRole('dialog', { name: 'We’ve moved' })).toBeVisible();
    await expect(page.locator('#movedOpen')).toBeFocused();
    expect(page.url()).toBe(OLD);

    await page.click('#movedLater');                                 // Not now: stays, sheet closes
    await expect(sheet).not.toHaveClass(/\bopen\b/);
    expect(page.url()).toBe(OLD);

    await settle(page); await page.reload({ waitUntil: 'domcontentloaded' });
    await appReady(page);
    expect(await decision(page)).toBe('sheet');
    await page.click('#movedOpen');
    await arrivedOnNew(page);
    expect(await page.evaluate(() => lsGet('cbsg.saved').length)).toBe(2);
    expect(state.errors).toEqual([]);
  });

  test('copy a transfer link on the old address and paste it in the new app (separate storage)', async ({ page }) => {
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = query => (/display-mode:\s*standalone/.test(query)
        ? { matches: true, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }
        : real(query));
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async text => { localStorage.setItem('__clipboard', text); },
        readText: async () => { throw new Error('the new origin cannot see the old one\'s stand-in clipboard'); }
      } });
    });
    const state = await serveBothOrigins(page);
    await openOld(page);
    await seedOldRider(page);
    state.accept = true;
    await settle(page); await page.reload({ waitUntil: 'domcontentloaded' });
    await appReady(page);
    expect(await decision(page)).toBe('sheet');
    await page.click('#movedCopy');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('__clipboard'))).toMatch(/^https:\/\/cyclingbuddysg\.com\/#cbsg-handoff=v1\.[\w-]+$/);
    const link = await page.evaluate(() => localStorage.getItem('__clipboard'));
    expect(page.url()).toBe(OLD);

    await settle(page); await page.goto(NEW, { waitUntil: 'domcontentloaded' });         // the new installed app: empty storage
    await appReady(page);
    expect(await page.evaluate(() => lsGet('cbsg.saved'))).toEqual([]);
    // Before go-live (accept:false) About offers nothing…
    state.accept = false;
    const asked = page.waitForRequest(`${NEW}handoff.json`);
    await page.click('#infoBtn');
    await asked;
    await page.waitForTimeout(300);
    await expect(page.locator('#movedFrom')).toHaveCount(0);
    // …except to the five-tap go-live test, which reveals the paste row.
    const version = page.locator('#sheet .fine b', { hasText: 'version' });
    for (let i = 0; i < 5; i++) await version.click();
    page.once('dialog', dialog => dialog.accept(link));            // readText refused -> the paste prompt
    await page.locator('#movedPaste').click();
    await page.waitForFunction(() => { try { return lsGet('cbsg.saved').length === 2 && mapLoaded; } catch { return false; } });
    expect(page.url()).toBe(NEW);
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark');
    // once live, About offers the round trip for riders whose places are still on the old address
    state.accept = true;
    await page.click('#infoBtn');
    await expect(page.locator('#movedFrom a')).toHaveAttribute('href', `${OLD}?handoff=1`);
    expect(state.errors).toEqual([]);
  });

  test('a rider already using the page gets the sheet; ?handoff=force and the version taps skip accept', async ({ page }) => {
    const state = await serveBothOrigins(page);
    await openOld(page);
    await seedOldRider(page);
    let answer;
    Object.assign(state, { accept: true, gate: new Promise(resolve => { answer = resolve; }) });
    const probing = page.waitForRequest(`${NEW}handoff.json`);
    await settle(page); await page.reload({ waitUntil: 'domcontentloaded' });
    await probing;                                                   // the probe is in flight (3 s budget)…
    await page.keyboard.press('Shift');                              // …and the rider starts using the page
    answer();
    expect(await decision(page)).toBe('sheet');
    expect(page.url()).toBe(OLD);

    // ?handoff=force: accept:false is ignored (reachability is still required)
    Object.assign(state, { accept: false, gate: null });
    await settle(page); await page.goto(`${OLD}?handoff=force`, { waitUntil: 'domcontentloaded' });
    await arrivedOnNew(page);

    // the go-live trigger for installed apps: five taps on "version" in About
    await openOld(page);
    expect(await decision(page)).toBe('stay');
    await page.click('#infoBtn');
    const version = page.locator('#sheet .fine b', { hasText: 'version' });
    for (let i = 0; i < 5; i++) await version.click();
    await arrivedOnNew(page);
    expect(state.errors).toEqual([]);
  });

  test('crawlers stay on the old address, which is a complete indexable page even without JavaScript', async ({ page, browser }) => {
    // navigator.webdriver stays true here, as for any automated browser; Googlebot is also matched by name.
    const state = await serveBothOrigins(page, { bot: true });
    state.accept = true;
    await openOld(page);
    expect(await decision(page)).toBe('stay');
    expect(state.probes).toEqual([]);
    expect(page.url()).toBe(OLD);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);           // production: indexable
    await settle(page); await page.goto('https://preview.cyclingbuddysg.com/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');   // preview: never indexed

    const crawler = await browser.newContext({
      javaScriptEnabled: false,
      userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
    });
    try {
      const LOCAL = local();
      const noJs = await crawler.newPage();
      await noJs.route(url => served(url), async route => {
        const url = new URL(route.request().url());
        await route.fulfill({ response: await route.fetch({ url: `${LOCAL}${url.pathname.replace(/^\/cycling-buddy-sg\//, '/')}` }) });
      });
      const response = await noJs.goto(OLD, { waitUntil: 'domcontentloaded' });
      expect(response.status()).toBe(200);
      expect(noJs.url()).toBe(OLD);
      expect(await noJs.title()).toBe('Cycling Buddy SG: Singapore Cycling Map & PCN Route Planner');
      expect(await noJs.locator('meta[name="description"]').getAttribute('content')).toMatch(/^Cycling Buddy SG \(CyclingBuddy\): the free Singapore cycling map/);
      expect(await noJs.locator('link[rel="canonical"]').getAttribute('href')).toBe(NEW);
      expect(await noJs.locator('meta[name="robots"]').count()).toBe(0);
      expect(await noJs.locator('meta[http-equiv="refresh"]').count()).toBe(0);
      const text = await noJs.locator('body').textContent();
      for (const phrase of ['Park Connector Network', 'Does it work offline?', 'Your location stays on your device']) expect(text).toContain(phrase);
    } finally {
      await crawler.close();
    }
  });
});
