import { expect, test } from '@playwright/test';
import { openArtifact } from '../helpers/app-fixture.mjs';

// GitHub Pages serves production (/cycling-buddy-sg/) and preview (/cycling-buddy-sg-preview/) from
// ONE origin, so both channels see one localStorage. Reproduce that here: both sub-paths are served
// from this checkout on the same test origin, then prove the preview build neither reads nor
// overwrites a production rider's keys, and that production still finds everything afterwards.
async function serveChannelPaths(page) {
  await page.route(url => url.hostname === '127.0.0.1' && /^\/cycling-buddy-sg(?:-preview)?\//.test(url.pathname), async route => {
    const url = new URL(route.request().url());
    url.pathname = url.pathname.replace(/^\/cycling-buddy-sg(?:-preview)?\//, '/');
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
}

// Waits for the map 'load' event too: that handler sets mapLoaded and then runs resumeRec(), so any
// ride-resume decision has been made before the test inspects it. It also waits for every map source
// to finish loading (map.loaded()): navigating away mid-load cancels the GeoJSON fetches, which WebKit
// reports through MapLibre as console "Error" lines — a test race, not an app fault.
async function gotoApp(page, pathname) {
  await page.goto(pathname, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => { try { return Boolean(map.getLayer('closed-marker')) && mapLoaded && map.loaded(); } catch { return false; } });
}

const productionKeys = page => page.evaluate(() => Object.fromEntries(
  Object.keys(localStorage).filter(key => !key.startsWith('preview:')).sort().map(key => [key, localStorage.getItem(key)])));

test('a preview-path page cannot read or overwrite production storage keys', async ({ page }) => {
  await serveChannelPaths(page);
  const errors = await openArtifact(page);   // fixture mocks; '/' is a local dev path → production keys
  // openArtifact only waits for the first layers; let '/' finish loading (cpn.lines.geojson is 1.3 MB)
  // before navigating, or WebKit logs the cancelled fetch as a console "Error".
  await page.waitForFunction(() => { try { return mapLoaded && map.loaded(); } catch { return false; } });
  await gotoApp(page, '/cycling-buddy-sg/');
  expect(await page.evaluate(() => STORE_NS)).toBe('');

  // An existing production rider: saved places, a ride in progress, cached weather, dark theme,
  // and feedback-page state. Written with the exact production key names riders already have.
  const place = await page.evaluate(() => POI.find(p => p.kind === 'park').name);
  await page.evaluate(place => {
    const now = Date.now();
    localStorage.setItem('cbsg.saved', JSON.stringify([{ name: place, rk: 'poi', rv: place }]));
    localStorage.setItem('cbsg.recent', JSON.stringify([{ name: place, rk: 'poi', rv: place }]));
    localStorage.setItem('rec', JSON.stringify({ v: 1, track: [[103.80, 1.30], [103.8005, 1.3005], [103.801, 1.301]], recDist: 140, recStartEpoch: now - 600_000 }));
    localStorage.setItem('wx', JSON.stringify({ areas: [{ area: 'Bedok', forecast: 'Fair', lat: 1.32, lng: 103.93 }], validText: 'PRODUCTION SNAPSHOT', upd: now, at: now }));
    localStorage.setItem('env', JSON.stringify({ uv: 7, at: now }));
    localStorage.setItem('theme', 'dark');
    localStorage.setItem('cbsg.device', 'production-device');
    localStorage.setItem('cbsg.handle', 'ProdRider');
    localStorage.setItem('cbsg.fbqueue', JSON.stringify([{ id: 'queued-on-production', kind: 'comment', note: 'production queue' }]));
    localStorage.setItem('cbsg.voted', JSON.stringify(['already-voted-on-production']));
  }, place);
  const before = await productionKeys(page);
  expect(Object.keys(before)).toEqual(expect.arrayContaining(['cbsg.saved', 'rec', 'wx', 'theme', 'cbsg.fbqueue']));

  // ---- preview app: nothing of production's is read ----
  await gotoApp(page, '/cycling-buddy-sg-preview/');
  expect(await page.evaluate(() => STORE_NS)).toBe('preview:');
  expect(await page.evaluate(() => document.title)).toContain('Preview');
  expect(await page.evaluate(() => recording)).toBe(false);                              // production ride not resumed
  await expect(page.locator('#viewRec')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('light'); // not production's dark
  expect(await page.evaluate(() => WX && WX.validText)).not.toBe('PRODUCTION SNAPSHOT');
  // ...except the one deliberate COPY: saved places seed the preview namespace on first visit.
  expect(await page.evaluate(() => localStorage.getItem('preview:cbsg.saved'))).toBe(before['cbsg.saved']);
  expect(await page.evaluate(() => localStorage.getItem('preview:cbsg.recent'))).toBeNull();

  // ---- preview app: every write lands in the preview namespace ----
  await page.evaluate(() => $('themeBtn').click());
  await page.evaluate(() => $('themeBtn').click());
  await page.evaluate(() => {
    savePlace({ name: 'Preview-only place', rk: 'poi', rv: 'Preview-only place' });
    addRecent({ name: 'Preview-only recent', rk: 'poi', rv: 'Preview-only recent' });
    setLocActive(true); startRec();
    onPos({ coords: { latitude: 1.3100, longitude: 103.8100, accuracy: 5, speed: 4 }, timestamp: 1_000 });
    onPos({ coords: { latitude: 1.3105, longitude: 103.8105, accuracy: 5, speed: 4 }, timestamp: 2_000 });
  });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('preview:rec')).track.length)).toBeGreaterThanOrEqual(2);
  await page.evaluate(() => stopRec());                                                  // used to delete production's ride
  expect(await page.evaluate(() => localStorage.getItem('preview:rec'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('preview:theme'))).toBe('light');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('preview:cbsg.saved'))[0].name)).toBe('Preview-only place');
  expect(await productionKeys(page)).toEqual(before);
  expect(errors).toEqual([]);

  // ---- preview feedback page: no production handle/theme/queue/votes read, none written ----
  let posts = 0;
  const item = { id: 'f1', createdAt: Date.now() - 3600000, kind: 'comment', geometry: null, note: 'Nice path', rating: null, contributor: null };
  await page.route('**/api/feedback', route => {
    if (route.request().method() === 'POST') { posts += 1; return route.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }); }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [item] }) });
  });
  await page.route('**/api/feedback/*/vote', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }));
  await page.goto('/cycling-buddy-sg-preview/feedback.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => { try { return Boolean(map.getSource('draw')); } catch { return false; } });
  expect(await page.evaluate(() => STORE_NS)).toBe('preview:');
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('light');
  await expect(page.locator('#fbName')).toHaveValue('');                                // production handle not shown
  expect(posts).toBe(0);                                                                 // production's queue not flushed
  await page.click('#tabFeed');
  const vote = page.locator('#fbList .fb-fcard .fb-vote').first();
  await vote.click();
  await expect(vote).toContainText('Thanks');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('preview:cbsg.voted')))).toEqual(['f1']);
  expect(await page.evaluate(() => localStorage.getItem('preview:cbsg.device'))).not.toBe('production-device');
  await page.click('#tabGive');
  await page.click('.fb-mode[data-mode="comment"]');
  await page.fill('#fbNote', 'Preview build feedback');
  await page.fill('#fbName', 'PreviewTester');
  await page.click('#fbSubmit');
  await expect(page.locator('#fbStatus')).toContainText('Sent for review');
  expect(posts).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('preview:cbsg.handle'))).toBe('PreviewTester');
  expect(await productionKeys(page)).toEqual(before);
  expect(errors).toEqual([]);

  // ---- back on production: the rider's ride, places, weather and theme are all still there ----
  await gotoApp(page, '/cycling-buddy-sg/');
  await expect.poll(() => page.evaluate(() => recording)).toBe(true);                    // crash-resume still works
  // the resumed track is production's ride (it then keeps recording the mocked GPS fixes)
  expect(await page.evaluate(() => track.slice(0, 3))).toEqual(JSON.parse(before.rec).track);
  await expect(page.locator('#viewRec')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark');
  expect(await page.evaluate(() => lsGet('cbsg.saved').map(p => p.name))).toEqual([place]);
  expect(await page.evaluate(() => localStorage.getItem('cbsg.handle'))).toBe('ProdRider');
  expect(await page.evaluate(() => localStorage.getItem('cbsg.fbqueue'))).toBe(before['cbsg.fbqueue']);
  expect(errors).toEqual([]);
});
