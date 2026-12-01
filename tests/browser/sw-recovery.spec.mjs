import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { TEST_STYLE, WEATHER } from '../helpers/app-fixture.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sourceWorker = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const mime = new Map([
  ['.css', 'text/css; charset=utf-8'], ['.geojson', 'application/geo+json; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'], ['.png', 'image/png'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8']
]);

test.describe('forward-versioned service-worker recovery drill', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Service-worker cache drill is pinned to Chromium');
  test.use({ serviceWorkers: 'allow' });

  let server;
  let origin;
  const state = { version: 'cbsg-drill-old', failAsset: null, legacyCpnShell: false };

  test.beforeAll(async () => {
    server = http.createServer((request, response) => {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (state.failAsset && url.pathname === state.failAsset) {
        response.writeHead(503, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end('synthetic failure');
        return;
      }
      if (url.pathname === '/sw.js') {
        let worker = sourceWorker.replace(/const VERSION\s*=\s*'[^']+';/, `const VERSION = '${state.version}';`);
        // A cbsg-v55-shaped worker: CPN precached in the eager shell, nothing warmed.
        if (state.legacyCpnShell) {
          worker = worker.replace("'data/cpn.meta.json',", "'data/cpn.lines.geojson', 'data/cpn.meta.json',")
            .replace(/const WARM\s*=\s*\[[^\]]*\];/, 'const WARM = [];');
        }
        response.writeHead(200, {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Cache-Control': 'no-store',
          'Service-Worker-Allowed': '/'
        }).end(worker);
        return;
      }
      if (url.pathname === '/') {
        const html = `<!doctype html><meta charset="utf-8"><title>Recovery drill</title><script>
          localStorage.setItem('syntheticRideDraft','preserve-me');
          window.idbReady = new Promise((resolve, reject) => {
            const open = indexedDB.open('cbsg-recovery-drill', 1);
            open.onupgradeneeded = () => open.result.createObjectStore('drafts');
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const tx = open.result.transaction('drafts', 'readwrite');
              tx.objectStore('drafts').put('preserve-me', 'synthetic');
              tx.oncomplete = resolve;
            };
          });
          window.registrationReady = navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready);
        <\/script>`;
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(html);
        return;
      }
      // Stand-ins for the ride guides (docs/growth/SEO_PLAN.md): ordinary static pages inside the app's scope.
      const guide = { '/ride/northern-explorer-loop/': 'Northern Explorer Loop guide', '/zh/ride/': '骑行指南' }[url.pathname];
      if (guide) {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
          .end(`<!doctype html><meta charset="utf-8"><title>${guide}</title><h1>${guide}</h1>`);
        return;
      }
      let relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
      const target = path.resolve(root, relative);
      if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
        response.writeHead(403).end('Forbidden'); return;
      }
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        response.writeHead(404).end('Not found'); return;
      }
      response.writeHead(200, {
        'Content-Type': mime.get(path.extname(target).toLowerCase()) || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Service-Worker-Allowed': '/'
      });
      fs.createReadStream(target).pipe(response);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
  });

  test.afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
  });
  test.afterEach(() => { state.version = 'cbsg-drill-old'; state.failAsset = null; state.legacyCpnShell = false; });

  const CPN = '/data/cpn.lines.geojson', MTB = '/data/mtb.lines.geojson';
  const toggleMtb = async page => {
    if (await page.locator('#legend').evaluate(el => el.classList.contains('collapsed'))) await page.locator('#lgHead').click();
    await page.getByRole('button', { name: 'Toggle mountain bike trails' }).click();
    await expect(page.getByRole('button', { name: 'Toggle mountain bike trails' })).toHaveAttribute('aria-pressed', 'true');
  };
  const cacheHolding = (page, file) => page.evaluate(async f => {
    for (const name of await caches.keys()) if (await (await caches.open(name)).match(f)) return name;
    return null;
  }, file);
  const update = page => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return new Promise(async resolve => {
      const timeout = setTimeout(() => resolve('timeout'), 30000);
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        worker.addEventListener('statechange', () => {
          if (['installed', 'redundant'].includes(worker.state)) { clearTimeout(timeout); resolve(worker.state); }
        });
      }, { once: true });
      await registration.update();
    });
  });
  // controllerchange fires BEFORE the activate event runs, so wait for 'activated' (old caches reaped).
  const installLegacy = async (page, version) => {
    state.version = version;
    state.legacyCpnShell = true;
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => window.registrationReady);
    await expect.poll(() => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return Boolean(navigator.serviceWorker.controller) && !registration.installing && !registration.waiting;
    }), { timeout: 30000 }).toBe(true);
  };
  // A rider taps the update pill at human speed. Chromium can ignore a SKIP_WAITING posted in the same
  // instant the page sees 'installed' (about 1 in 6 locally, with or without the v56 change), so the
  // drill waits like a rider would before tapping.
  const activateWaiting = page => page.evaluate(async () => {
    await new Promise(resolve => setTimeout(resolve, 750));
    const registration = await navigator.serviceWorker.getRegistration();
    const worker = registration.waiting;
    worker.postMessage('SKIP_WAITING');
    for (let i = 0; i < 200 && worker.state !== 'activated'; i++) await new Promise(resolve => setTimeout(resolve, 100));
    return worker.state;
  });
  // The real app under the worker. Third parties are answered at the CONTEXT level, which (unlike
  // page.route) also covers requests the service worker makes.
  const openApp = async (page, context) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.route('https://tiles.openfreemap.org/styles/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(TEST_STYLE) }));
    await context.route('**/*goatcounter*', route => route.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.goatcounter = window.goatcounter || { count() {} };' }));
    await context.route('https://api-open.data.gov.sg/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(WEATHER) }));
    await page.goto(`${origin}/index.html`, { waitUntil: 'load' });
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 30000 }).toBe(true);
    return errors;
  };
  const appReady = page => expect.poll(() => page.evaluate(() => typeof mapLoaded !== 'undefined' && mapLoaded && Boolean(map.getLayer('cpn-line'))), { timeout: 30000 }).toBe(true);

  test('cbsg-v56: CPN left the eager shell but is offline-ready after one online visit', async ({ page, context }) => {
    test.setTimeout(120_000);
    state.version = 'cbsg-v56-firstuse';
    const errors = await openApp(page, context);
    // install warmed it into this version's shell cache, though the page loaded it before the worker took control
    await expect.poll(() => cacheHolding(page, CPN), { timeout: 30000 }).toBe('cbsg-v56-firstuse-prod-shell');
    expect(await page.evaluate(() => caches.open('cbsg-v56-firstuse-prod-shell').then(c => c.keys()).then(k => k.length))).toBe(35);   // 33 shell + 2 warmed
    expect(await cacheHolding(page, MTB)).toBeNull();                          // MTB lines: only once the layer is turned on

    await context.setOffline(true);
    try {
      await page.reload({ waitUntil: 'load' });
      await appReady(page);
      await expect.poll(() => page.evaluate(() => map.isSourceLoaded('cpn')), { timeout: 30000 }).toBe(true);
      expect(await page.evaluate(() => fetch('data/cpn.lines.geojson').then(r => r.json()).then(g => g.features.length))).toBeGreaterThan(8000);
      expect(await page.evaluate(() => map.getLayoutProperty('cpn-line', 'visibility'))).toBe('visible');
    } finally {
      await context.setOffline(false);
    }
    expect(errors).toEqual([]);
  });

  test('cbsg-v56: offline before CPN was ever fetched, the app still starts and routes; the CPN layer is simply absent', async ({ page, context }) => {
    test.setTimeout(120_000);
    state.version = 'cbsg-v56-nocpn';
    state.failAsset = CPN;                                    // neither the page nor the install warm can get it
    const errors = await openApp(page, context);
    await page.evaluate(() => navigator.serviceWorker.ready);
    // a failing CPN request through the worker is passed on but never cached (it would otherwise stand in
    // for CPN until the next version)
    expect(await page.evaluate(() => fetch('data/cpn.lines.geojson').then(r => r.status))).toBe(503);
    expect(await cacheHolding(page, CPN)).toBeNull();        // a failed warm did not fail the install
    // route once online so the graph is cached on first use, as any rider who has planned a route has it
    await page.getByRole('button', { name: 'Plan a ride' }).click();
    await page.evaluate(() => { handleRouteClick([103.7859, 1.4370]); handleRouteClick([103.9040, 1.4043]); });
    await expect.poll(() => page.evaluate(() => Boolean(routeResult)), { timeout: 60000 }).toBe(true);
    await expect.poll(() => cacheHolding(page, '/data/graph.json'), { timeout: 30000 }).toBe('cbsg-v56-nocpn-prod-shell');

    await context.setOffline(true);
    try {
      await page.reload({ waitUntil: 'load' });
      await appReady(page);
      await expect(page.getByRole('button', { name: 'Toggle cycling paths' })).toHaveCount(1);   // cpn.meta.json is still in the shell
      await page.getByRole('button', { name: 'Plan a ride' }).click();
      await page.evaluate(() => { handleRouteClick([103.7859, 1.4370]); handleRouteClick([103.9040, 1.4043]); });
      await expect.poll(() => page.evaluate(() => Boolean(routeResult) && routeResult.meters > 10000), { timeout: 60000 }).toBe(true);
      await expect(page.locator('#rtDirs')).toBeVisible();
      expect(await page.evaluate(() => fetch('data/cpn.lines.geojson').then(() => 'served', () => 'absent'))).toBe('absent');
      expect(await cacheHolding(page, CPN)).toBeNull();
    } finally {
      await context.setOffline(false);
    }
    expect(errors).toEqual([]);                               // nothing threw
  });

  test('cbsg-v56: MTB lines load when the layer is first turned on, then work offline', async ({ page, context }) => {
    test.setTimeout(120_000);
    state.version = 'cbsg-v56-mtb';
    const errors = await openApp(page, context);
    await appReady(page);
    await toggleMtb(page);                                                   // first use, online, under the worker
    await expect.poll(() => cacheHolding(page, MTB), { timeout: 30000 }).toBe('cbsg-v56-mtb-prod-shell');

    await context.setOffline(true);
    try {
      await page.reload({ waitUntil: 'load' });
      await appReady(page);
      await toggleMtb(page);
      await expect.poll(() => page.evaluate(() => map.isSourceLoaded('mtb') && map.querySourceFeatures('mtb').length > 0), { timeout: 30000 }).toBe(true);
    } finally {
      await context.setOffline(false);
    }
    expect(errors).toEqual([]);
  });

  test('cbsg-v56: turning MTB on offline when it was never fetched throws nothing; the layer stays empty', async ({ page, context }) => {
    test.setTimeout(120_000);
    state.version = 'cbsg-v56-mtb-never';
    const errors = await openApp(page, context);
    await appReady(page);
    expect(await cacheHolding(page, MTB)).toBeNull();
    await context.setOffline(true);
    try {
      await page.reload({ waitUntil: 'load' });
      await appReady(page);
      await toggleMtb(page);
      await page.waitForTimeout(1000);
      expect(await page.evaluate(() => map.querySourceFeatures('mtb').length)).toBe(0);
      expect(await page.evaluate(() => map.getLayoutProperty('mtb-trail', 'visibility'))).toBe('visible');
      await page.getByRole('button', { name: 'Toggle mountain bike trails' }).click();   // and back off: still fine
      await expect.poll(() => page.evaluate(() => map.getLayoutProperty('mtb-trail', 'visibility'))).toBe('none');
      expect(await page.evaluate(() => Boolean(map.getLayer('cpn-line')) && map.isSourceLoaded('cpn'))).toBe(true);
    } finally {
      await context.setOffline(false);
    }
    expect(errors).toEqual([]);                                              // nothing threw
  });

  test('cbsg-v56: updating from a v55-shaped worker refetches CPN into the new cache and strands nothing', async ({ page }) => {
    test.setTimeout(120_000);
    await installLegacy(page, 'cbsg-v55');
    expect(await cacheHolding(page, CPN)).toBe('cbsg-v55-prod-shell');       // the old eager-shell entry

    state.version = 'cbsg-v56';
    state.legacyCpnShell = false;
    expect(await update(page)).toBe('installed');
    // the new version fetched its own copy while waiting; the rider's v55 copy is untouched until they switch
    expect(await page.evaluate(() => caches.open('cbsg-v56-prod-shell').then(c => c.match('/data/cpn.lines.geojson')).then(Boolean))).toBe(true);
    expect(await page.evaluate(() => caches.keys())).toContain('cbsg-v55-prod-shell');
    expect(await activateWaiting(page)).toBe('activated');
    const names = await page.evaluate(() => caches.keys());
    expect(names).toContain('cbsg-v56-prod-shell');
    expect(names).not.toContain('cbsg-v55-prod-shell');                       // the old shell (and its CPN) is reaped
    expect(await cacheHolding(page, CPN)).toBe('cbsg-v56-prod-shell');

    const context = page.context();
    await context.setOffline(true);
    try {
      expect(await page.evaluate(() => fetch('/data/cpn.lines.geojson').then(r => r.json()).then(g => g.features.length))).toBeGreaterThan(8000);
    } finally {
      await context.setOffline(false);
    }
  });

  test('cbsg-v56: a failed CPN warm never blocks the update; CPN is then cached on first use', async ({ page }) => {
    test.setTimeout(120_000);
    await installLegacy(page, 'cbsg-v55-warmfail');
    expect(await cacheHolding(page, CPN)).toBe('cbsg-v55-warmfail-prod-shell');

    state.version = 'cbsg-v56-warmfail';
    state.legacyCpnShell = false;
    state.failAsset = CPN;
    expect(await update(page)).toBe('installed');                              // not 'redundant'
    expect(await activateWaiting(page)).toBe('activated');
    expect(await page.evaluate(() => caches.keys())).not.toContain('cbsg-v55-warmfail-prod-shell');
    expect(await cacheHolding(page, CPN)).toBeNull();                          // nothing stale carried over

    state.failAsset = null;                                                    // back online: first use refetches and caches it
    expect(await page.evaluate(() => fetch('/data/cpn.lines.geojson').then(r => r.status))).toBe(200);
    await expect.poll(() => cacheHolding(page, CPN)).toBe('cbsg-v56-warmfail-prod-shell');
  });

  test('rejects a broken candidate and activates a clean forward recovery without data loss or loop', async ({ page }) => {
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => Promise.all([window.idbReady, window.registrationReady]));
    await page.reload();
    await page.evaluate(() => navigator.serviceWorker.ready);
    const oldCaches = await page.evaluate(() => caches.keys());
    // Caches are namespaced per channel; served from the drill root the worker resolves to 'prod'.
    expect(oldCaches).toContain('cbsg-drill-old-prod-shell');

    const requestUpdate = () => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return new Promise(async resolve => {
        const timeout = setTimeout(() => resolve('timeout'), 15000);
        registration.addEventListener('updatefound', () => {
          const worker = registration.installing;
          worker.addEventListener('statechange', () => {
            if (['installed', 'redundant'].includes(worker.state)) {
              clearTimeout(timeout); resolve(worker.state);
            }
          });
        }, { once: true });
        await registration.update();
      });
    });

    state.version = 'cbsg-drill-bad';
    state.failAsset = '/router.js';
    expect(await requestUpdate()).toBe('redundant');
    const afterBad = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return { active: Boolean(registration.active), waiting: Boolean(registration.waiting), caches: await caches.keys() };
    });
    expect(afterBad.active).toBe(true);
    expect(afterBad.waiting).toBe(false);
    expect(afterBad.caches).toContain('cbsg-drill-old-prod-shell');

    state.version = 'cbsg-drill-recovery';
    state.failAsset = null;
    expect(await requestUpdate()).toBe('installed');
    const controllerChanges = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      let changes = 0;
      navigator.serviceWorker.addEventListener('controllerchange', () => { changes += 1; });
      // tap at human speed: Chromium can ignore a SKIP_WAITING posted the instant 'installed' is seen
      // (a pre-existing flake of this drill, 3 in 8 locally with the v55 worker too)
      await new Promise(resolve => setTimeout(resolve, 750));
      registration.waiting.postMessage('SKIP_WAITING');
      await new Promise(resolve => {
        if (registration.active?.scriptURL && !registration.waiting) resolve();
        else navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
      });
      await new Promise(resolve => setTimeout(resolve, 500));
      await registration.update();
      await new Promise(resolve => setTimeout(resolve, 1000));
      return changes;
    });
    expect(controllerChanges).toBe(1);

    const finalState = await page.evaluate(async () => {
      const dbValue = await new Promise((resolve, reject) => {
        const open = indexedDB.open('cbsg-recovery-drill');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const request = open.result.transaction('drafts').objectStore('drafts').get('synthetic');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        };
      });
      return { local: localStorage.getItem('syntheticRideDraft'), dbValue, caches: await caches.keys() };
    });
    expect(finalState.local).toBe('preserve-me');
    expect(finalState.dbValue).toBe('preserve-me');
    expect(finalState.caches).toContain('cbsg-drill-recovery-prod-shell');
    expect(finalState.caches).not.toContain('cbsg-drill-old-prod-shell');
    expect(finalState.caches).not.toContain('cbsg-drill-bad-prod-shell');
  });

  test('answers only the app\'s own pages with the shell; other pages in scope come from the network', async ({ page, context }) => {
    // The ride guides (ride/…, zh/ride/…) live inside the app's scope. Answering them with the cached app
    // shell would show a broken map (its relative assets resolve under /ride/…). They are network-first,
    // with a copy kept for offline; a missing page is the server's 404, never the app.
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => window.registrationReady);
    await page.reload();
    await page.evaluate(() => navigator.serviceWorker.ready);
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    const appTitle = /^Cycling Buddy SG/;

    for (const [path, title] of [['/ride/northern-explorer-loop/', 'Northern Explorer Loop guide'], ['/zh/ride/', '骑行指南']]) {
      await page.goto(`${origin}${path}`, { waitUntil: 'load' });
      await expect(page).toHaveTitle(title);
      expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);   // the worker was asked
      await expect.poll(() => page.evaluate(async () => Boolean(await caches.match(location.href)))).toBe(true);
    }
    const missing = await page.goto(`${origin}/ride/no-such-loop/`, { waitUntil: 'load' });
    expect(missing.status()).toBe(404);
    await expect(page).not.toHaveTitle(appTitle);
    expect(await page.evaluate(async () => Boolean(await caches.match(location.href)))).toBe(false);   // never keep an error page

    await context.setOffline(true);
    try {
      await page.goto(`${origin}/ride/northern-explorer-loop/`, { waitUntil: 'load' });
      await expect(page).toHaveTitle('Northern Explorer Loop guide');                                   // the kept copy
      await page.goto(`${origin}/index.html`, { waitUntil: 'load' });
      await expect(page).toHaveTitle(appTitle);                                                         // the app: from the shell
      await page.goto(`${origin}/feedback.html`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('h1')).toHaveText('Feedback');
    } finally {
      await context.setOffline(false);
    }
  });

  test('never answers the domain-move kill switch (handoff.json) from a cache, online or offline', async ({ page, context }) => {
    // handoff.js probes https://cyclingbuddysg.com/handoff.json on the old address before moving a rider;
    // a cached {"accept":true} would move riders while the new site is down or switched off. The worker
    // must leave both the cross-origin probe and the same-origin file to the network, every time.
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => window.registrationReady);
    await page.reload();
    await page.evaluate(() => navigator.serviceWorker.ready);
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    const urls = [`${origin}/handoff.json`, 'https://cyclingbuddysg.com/handoff.json'];
    let answered = 0;
    await context.route('**/handoff.json', route => {
      answered += 1;
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600' },
        body: '{"accept":true}'
      });
    });
    for (let round = 0; round < 2; round++) {
      for (const url of urls) {
        expect(await page.evaluate(u => fetch(u).then(r => r.json()).then(j => j.accept), url)).toBe(true);
      }
    }
    expect(answered).toBe(4);                                         // every request reached the network
    expect(await page.evaluate(async list => {
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const url of list) if (await cache.match(url, { ignoreSearch: true })) return `${name}: ${url}`;
      }
      return null;
    }, urls)).toBeNull();

    await context.unroute('**/handoff.json');
    await context.setOffline(true);
    try {
      for (const url of urls) {
        expect(await page.evaluate(u => fetch(u, { cache: 'no-store' }).then(() => 'answered', () => 'failed'), url)).toBe('failed');
      }
    } finally {
      await context.setOffline(false);
    }
  });

  test('serves the What we collect page as itself and keeps it working offline after one online view', async ({ page, context }) => {
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => window.registrationReady);
    await page.reload();
    await page.evaluate(() => navigator.serviceWorker.ready);
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    await page.goto(`${origin}/what-we-collect.html`, { waitUntil: 'load' });
    await expect(page.locator('h1')).toHaveText('What we collect');   // the page, not the map shell
    await expect.poll(() => page.evaluate(async () => Boolean(await caches.match('/what-we-collect.html')))).toBe(true);
    await expect.poll(() => page.evaluate(async () => Boolean(await caches.match('/what-we-collect.css')))).toBe(true);

    await context.setOffline(true);
    try {
      await page.reload({ waitUntil: 'load' });
      await expect(page.locator('h1')).toHaveText('What we collect');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');            // page script from cache
      expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(233, 237, 231)'); // tokens from cache
      await page.goto(`${origin}/feedback.html`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('h1')).toHaveText('Feedback');                               // precached document page unchanged
    } finally {
      await context.setOffline(false);
    }
  });
});
