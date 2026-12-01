import { expect, test } from '@playwright/test';
import { openArtifact, TEST_STYLE } from '../helpers/app-fixture.mjs';

// The feedback page is a separate document; set up the same deterministic basemap and open it.
async function openFeedback(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.route('https://tiles.openfreemap.org/styles/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(TEST_STYLE) }));
  await page.route('**/favicon.ico', route => route.fulfill({ status: 204, body: '' }));
  await page.goto('/feedback.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => { try { return Boolean(map.getSource('draw')); } catch { return false; } });
  return errors;
}

test('loads all critical layers, supports visibility controls, and restores them after a theme change', async ({ page }) => {
  const errors = await openArtifact(page);
  const requiredLayers = [
    'parks-fill', 'cpn-line', 'rail-open', 'pcn-line', 'risk-glow', 'closed-marker',
    'route-line', 'track-line', 'wx-zone-fill', 'racks-pt', 'mtb-route', 'mtb-trail'
  ];
  await expect.poll(() => page.evaluate(ids => ids.every(id => Boolean(map.getLayer(id))), requiredLayers)).toBe(true);

  const cyclingToggle = page.getByRole('button', { name: 'Toggle Cycling paths' });
  if (await page.locator('#legend').evaluate(element => element.classList.contains('collapsed'))) {
    await page.locator('#lgHead').click();
  }
  await expect(cyclingToggle).toBeVisible();
  await cyclingToggle.click();
  await expect.poll(() => page.evaluate(() => map.getLayoutProperty('cpn-line', 'visibility'))).toBe('none');

  await page.getByRole('button', { name: 'Switch light or dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(() => page.evaluate(ids => ids.every(id => Boolean(map.getLayer(id))), requiredLayers)).toBe(true);
  await expect.poll(() => page.evaluate(() => map.getLayoutProperty('cpn-line', 'visibility'))).toBe('none');
  expect(errors).toEqual([]);
});

test('shows deterministic weather and fails closed when the live API is unavailable', async ({ page, browser }) => {
  const errors = await openArtifact(page);
  await page.evaluate(() => loadWeather(true));
  await expect(page.locator('#wxRow')).toBeVisible();
  await expect(page.locator('#wxMain')).toHaveText('Thundery Showers');
  // severity colours the left rail; the rain window folds into the header sub-line (no repeated verdict)
  await expect(page.locator('#wxRow')).toHaveAttribute('data-sev', 'storm');
  await expect(page.locator('#wxSub')).toContainText('til 8:00 PM');
  expect(errors).toEqual([]);

  const context = await browser.newContext({ serviceWorkers: 'block', colorScheme: 'light' });
  const failurePage = await context.newPage();
  const failureResponses = [];
  failurePage.on('response', response => {
    if (response.url().startsWith('https://api-open.data.gov.sg/')) {
      failureResponses.push(response.status());
    }
  });
  await openArtifact(failurePage, { weatherFailure: true });
  await failurePage.evaluate(() => loadWeather(true));
  await expect(failurePage.locator('#wxRow')).toBeHidden();   // no forecast → the whole merged row (verdict included) stays hidden
  expect(failureResponses).toContain(503);
  await context.close();
});

test('weather row leads with live temperature and shows UV + PM2.5 as colour-coded stats', async ({ page }) => {
  const errors = await openArtifact(page);
  await expect(page.locator('#wxRow')).toBeVisible();
  // override the fixture's forecast wildcard for the three real-time endpoints with realistic shapes.
  // air-temperature stations carry coords under `location` (not `labelLocation`, which only pm25 uses).
  await page.route('**/air-temperature', route => route.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ code: 0, data: { stations: [{ id: 'S1', location: { latitude: 1.30, longitude: 103.85 } }], readings: [{ data: [{ stationId: 'S1', value: 31 }] }] } }) }));
  await page.route('**/uv', route => route.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ code: 0, data: { records: [{ index: [{ hour: 'now', value: 9 }] }] } }) }));
  await page.route('**/pm25', route => route.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ code: 0, data: { regionMetadata: [{ name: 'central', labelLocation: { latitude: 1.30, longitude: 103.85 } }], items: [{ readings: { pm25_one_hourly: { central: 70 } } }] } }) }));
  await page.evaluate(() => loadEnv(true));
  await expect(page.locator('#wxTemp')).toContainText('31°');                                                            // temp leads the header
  await expect(page.locator('#wxStats .wx-stat[data-tone="bad"]').filter({ hasText: 'UV' })).toContainText('9');         // UV 9 = very high
  await expect(page.locator('#wxStats .wx-stat[data-tone="warn"]').filter({ hasText: 'PM2.5' })).toContainText('70');    // 70 µg/m³ = elevated
  expect(errors).toEqual([]);
});

test('a stale NEA forecast shows a delayed state instead of an old window, keeping temp and PM2.5 live', async ({ page }) => {
  const errors = await openArtifact(page);
  // a forecast fetched just now, but whose NEA update timestamp is 10 h old (the feed has frozen)
  await page.evaluate(() => {
    WX = { areas: [{ area: 'Bishan', forecast: 'Cloudy', lat: 1.35, lng: 103.84 }], validText: '2.00 am to 4.00 am', upd: Date.now() - 10 * 3600 * 1000, at: Date.now() };
    ENV = { temp: [{ lat: 1.35, lng: 103.84, value: 31 }], pm25: [{ lat: 1.35, lng: 103.84, value: 20 }], at: Date.now() };
    updateWxUI();
  });
  await expect(page.locator('#wxMain')).toHaveText('Rain forecast delayed');
  await expect(page.locator('#wxSub')).toContainText('NEA feed not updating');
  await expect(page.locator('#wxRow')).toHaveAttribute('data-sev', 'delayed');   // neutral rail, no fake verdict
  await expect(page.locator('#wxTemp')).toContainText('31°');                     // temperature stays live
  await expect(page.locator('#wxStats')).toContainText('PM2.5');                  // air-quality stat stays
  // once NEA's data is current again, the normal forecast returns
  await page.evaluate(() => { WX.upd = Date.now(); WX.validText = '12.00 pm to 2.00 pm'; updateWxUI(); });
  await expect(page.locator('#wxMain')).toHaveText('Cloudy');
  await expect(page.locator('#wxRow')).not.toHaveAttribute('data-sev', 'delayed');
  expect(errors).toEqual([]);
});

test('route bridge/underpass markers hide on a zoomed-out overview and appear when zoomed in, named on tap', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.waitForFunction(() => typeof CROSS !== 'undefined' && CROSS && CROSS.bridge.length > 0);
  // drive a route through a named bridge and an underpass, then sit at a zoomed-out overview
  const info = await page.evaluate(() => {
    const namedBridge = CROSS.bridge.find(b => b[4]);            // span format: [lng1,lat1,lng2,lat2,name]
    const underpass = CROSS.underpass[0];
    routeResult = { coords: [[namedBridge[0], namedBridge[1]], [underpass[0], underpass[1]]], directions: [], hasCarWay: false };
    renderRouteCrossings();
    map.jumpTo({ center: [namedBridge[0], namedBridge[1]], zoom: 11 }); updateCrossVisibility();
    return { count: crossMarkers.length, name: namedBridge[4] };
  });
  expect(info.count).toBeGreaterThan(0);
  // overview (zoom 11): markers hidden so the whole-route view stays clean
  await expect(page.locator('.cross-mk.cross-bridge').first()).toBeHidden();
  // zoom in: the markers appear
  await page.evaluate(() => { map.jumpTo({ zoom: 16 }); updateCrossVisibility(); });   // recompute now, not on the async zoom event (flaky)
  await expect(page.locator('.cross-mk.cross-bridge').first()).toBeVisible();
  await expect(page.locator('.cross-mk.cross-underpass').first()).toBeVisible();
  // tapping the named bridge marker reveals its waterway name
  const named = page.locator(`.cross-mk[aria-label="Bridge over ${info.name}"]`).first();
  await expect(named).toBeVisible();
  await named.dispatchEvent('click');   // dispatch, not pointer-click: a tiny marker isn't reliably hittable
  await expect(page.locator('.cross-pop')).toContainText('Bridge over ' + info.name);
  expect(errors).toEqual([]);
});

test('a route crossing icon sits at the entrance you approach and flips with route direction', async ({ page }) => {
  const errors = await openArtifact(page);
  const geom = await page.evaluate(() => {
    // a bridge SPAN: west end 103.80 -> east end 103.82, at lat 1.30 (like a real 170 m structure)
    CROSS = { bridge: [[103.80, 1.30, 103.82, 1.30, 'Test Canal']], underpass: [] };
    const wE = routeCrossings([[103.795, 1.30], [103.825, 1.30]])[0];   // riding west -> east
    const eW = routeCrossings([[103.825, 1.30], [103.795, 1.30]])[0];   // riding east -> west
    return { westEast: wE.lng, eastWest: eW.lng };
  });
  expect(geom.westEast).toBeCloseTo(103.80, 4);    // W->E enters at the WEST end of the span
  expect(geom.eastWest).toBeCloseTo(103.82, 4);    // E->W enters at the EAST end — flipped, not the far end
  // a nav notice fires once when the entrance is within range ahead
  const notice = await page.evaluate(() => {
    routeResult = { coords: [[103.795, 1.30], [103.825, 1.30]], directions: [] };
    renderRouteCrossings();
    navActive = true; routeCross.forEach(c => c.announced = false);
    user = { lat: 1.30, lng: 103.7994, speed: 5, heading: 90 };   // just west of the 103.80 entrance
    liveGuidance();
    return document.getElementById('toast').textContent;
  });
  expect(notice).toContain('ahead');
  expect(errors).toEqual([]);
});

test('plans a fixed route, exposes the road warning, and reports missing routing data', async ({ page, browser }) => {
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => {
    handleRouteClick([103.7859, 1.4370]);
    handleRouteClick([103.9040, 1.4043]);
  });
  await expect(page.locator('#rtOptions')).toBeVisible();
  await expect(page.locator('#rtOptions .rt-rec')).toHaveCount(1);
  await expect(page.locator('#rtOptions .rt-rec-eyebrow')).toContainText('Recommended');
  await expect(page.locator('#rtDirs')).toBeVisible();
  await expect(page.locator('#rtDirs .rt-step').last()).toContainText('Arrive at destination');
  await expect(page.locator('#rtNotice')).toBeVisible();
  await expect(page.locator('#rtNotice')).toContainText('Uses roads');
  expect(errors).toEqual([]);

  const context = await browser.newContext({ serviceWorkers: 'block', colorScheme: 'light' });
  const failurePage = await context.newPage();
  const failureResponses = [];
  failurePage.on('response', response => {
    if (new URL(response.url()).pathname.endsWith('/data/graph.json')) {
      failureResponses.push(response.status());
    }
  });
  await openArtifact(failurePage, { graphFailure: true });
  await failurePage.getByRole('button', { name: 'Plan a ride' }).click();
  await expect(failurePage.locator('#toast')).toContainText('Routing data isn’t available yet');
  expect(failureResponses).toContain(503);
  await context.close();
});

test('multi-stop: Add stop turns the destination into a stop; the whole trip is one plan with consistent options', async ({ page }) => {
  const errors = await openArtifact(page);
  const planned = () => page.evaluate(() => window.__gc.filter(hit => hit.path === 'route-planned').length);
  await page.evaluate(() => { window.__gc = []; window.goatcounter = { count: hit => window.__gc.push(hit) }; });
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  // A → B (Woodlands → a routable southern node)
  await page.evaluate(() => { handleRouteClick([103.7859, 1.4370]); handleRouteClick([103.86283, 1.28569]); });
  await expect(page.locator('#rtOptions')).toBeVisible();
  await expect.poll(planned).toBe(1);
  await expect(page.locator('#rtSearch')).toHaveValue('Dropped pin');   // a map-tapped destination is labelled like the start

  // Add stop: B becomes Stop 1, the destination clears, and the stale A → B route (and its GO) goes away.
  await page.getByRole('button', { name: 'Add stop' }).click();
  await expect(page.locator('#rtVias .rt-via')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Remove stop 1' })).toBeVisible();
  await expect(page.locator('.via-pin')).toHaveAttribute('aria-label', 'Stop 1 marker — drag to move');
  expect(await page.evaluate(() => [routeEnd, routeResult, routeVias.length])).toEqual([null, null, 1]);
  await expect(page.locator('#rtActionBar')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Add stop' })).toBeHidden();
  await expect(page.locator('#rtSearch')).toHaveValue('');

  // Set the new final destination C → one A → B → C plan: one Router call, ONE route-planned ping (not one per leg).
  await page.evaluate(() => { window.__gc.length = 0; handleRouteClick([103.9040, 1.4043]); });
  await expect.poll(() => page.evaluate(() => Boolean(routeResult && routeResult.stops && routeResult.stops.length === 1))).toBe(true);
  expect(await planned()).toBe(1);
  await expect(page.locator('#rtDirs .rt-step-stop')).toHaveText(/Stop 1 · Dropped pin/);
  await expect(page.locator('#rtDirs .rt-step').last()).toContainText('Arrive at destination');
  await expect(page.locator('#rtOptions .rt-rec-eyebrow')).toContainText('Best coverage');
  await expect(page.locator('#rtSwapBtn')).toBeHidden();               // swap is for a plain two-point trip
  await expect(page.getByRole('button', { name: 'Add stop' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => map.querySourceFeatures('route').length)).toBeGreaterThan(0);

  // Best / Balanced / Fastest compare WHOLE trips, so each label holds for the trip overall, and every
  // option passes through the stop (its joined geometry meets the stop's on-route point).
  const opts = await page.evaluate(() => routeOptions.map(o => ({
    key: o.key, meters: o.route.meters, pct: o.route.cyclingPct, stops: o.route.stops.length,
    joined: o.route.coords[o.route.stops[0].at].join() === o.route.stops[0].ll.join()
  })));
  expect(opts[0].key).toBe('best');
  for (const o of opts) {
    expect(o.stops).toBe(1);
    expect(o.joined).toBe(true);
    expect(opts[0].pct).toBeGreaterThanOrEqual(o.pct - 1e-9);
  }
  const fastest = opts.find(o => o.key === 'fastest');
  if (fastest) for (const o of opts) expect(fastest.meters).toBeLessThanOrEqual(o.meters);
  if (opts.length > 1) {   // an alternative selects and stays a multi-stop trip
    await page.locator('#rtOptions .rt-alt-toggle').click();
    await page.locator(`#rtOptions .rt-alt[data-k="${opts[1].key}"]`).click();
    await expect.poll(() => page.evaluate(() => routeSel !== 'best' && routeResult.stops.length === 1)).toBe(true);
  }

  // Remove the stop → a plain two-point trip again (A → C); focus moves to the next control, not the page.
  await page.getByRole('button', { name: 'Remove stop 1' }).click();
  await expect.poll(() => page.evaluate(() => Boolean(routeResult) && !routeResult.stops)).toBe(true);
  await expect(page.locator('#rtVias .rt-via')).toHaveCount(0);
  await expect(page.locator('.via-pin')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add stop' })).toBeFocused();
  expect(errors).toEqual([]);
});

test('multi-stop: stops reorder by keyboard and a loop ride navigates stop by stop before it arrives', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  const A = [103.7859, 1.4370], B = [103.86283, 1.28569], C = [103.9040, 1.4043];
  await page.evaluate(([a, b]) => { handleRouteClick(a); handleRouteClick(b); }, [A, B]);
  await expect(page.locator('#rtOptions')).toBeVisible();
  // keyboard activation of Add stop carries focus into the destination field (the button hides itself)
  await page.getByRole('button', { name: 'Add stop' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#rtSearch')).toBeFocused();
  await page.evaluate(c => handleRouteClick(c), C);
  await expect.poll(() => page.evaluate(() => Boolean(routeResult && routeResult.stops))).toBe(true);
  await page.getByRole('button', { name: 'Add stop' }).click();
  await page.evaluate(a => handleRouteClick(a), A);        // destination = start: a loop ride A → B → C → A
  await expect.poll(() => page.evaluate(() => routeResult && routeResult.stops && routeResult.stops.length)).toBe(2);
  expect(await page.evaluate(() => routeVias.map(v => v.ll[1]))).toEqual([B[1], C[1]]);

  // Reorder from the keyboard: "Move stop 1 later" swaps the stops, re-plans, and keeps focus on the moved stop.
  await page.getByRole('button', { name: 'Move stop 1 later' }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => routeVias.map(v => v.ll[1]))).toEqual([C[1], B[1]]);
  await expect(page.getByRole('button', { name: 'Move stop 2 earlier' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Move stop 1 earlier' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Move stop 2 later' })).toBeDisabled();
  await expect.poll(() => page.evaluate(() => routeResult.directions.filter(d => d.type === 'waypoint').map(d => d.text.slice(0, 6))))
    .toEqual(['Stop 1', 'Stop 2']);

  // GO at the start of a loop must not "arrive" on the spot; stops are reached in order, then the finish.
  const at = ll => page.evaluate(p => { user = { lng: p[0], lat: p[1], acc: 5 }; liveGuidance(); return [navActive, document.querySelector('#navBanner .nav-main').textContent]; }, ll);
  await page.evaluate(a => { user = { lng: a[0], lat: a[1], acc: 5 }; startNav(); }, A);
  await expect(page.getByRole('button', { name: 'Add stop' })).toBeHidden();      // no editing the trip shape mid-ride
  expect((await at(A))[0]).toBe(true);
  const stops = await page.evaluate(() => routeResult.stops.map(s => s.ll));
  await at(stops[1]);                                   // passing Stop 2 first doesn't tick it off out of order
  expect(await page.evaluate(() => routeResult.stops.map(s => Boolean(s.reached)))).toEqual([false, false]);
  await at(stops[0]);
  await expect(page.locator('#toast')).toContainText('Stop 1 · ');
  await at(stops[1]);
  await expect(page.locator('#toast')).toContainText('Stop 2 · ');
  const [active, banner] = await at(A);
  expect(active).toBe(false);
  expect(banner).toContain('arrived');
  expect(errors).toEqual([]);
});

test('keeps a planned route through stray taps and drag-edits, clears on Clear and on exit', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => {
    handleRouteClick([103.7859, 1.4370]);
    handleRouteClick([103.9040, 1.4043]);
  });
  await expect(page.locator('#rtOptions')).toBeVisible();
  const planned = await page.evaluate(() => routeResult && routeResult.meters);
  expect(planned).toBeGreaterThan(0);

  // 1. A stray tap on the map must not wipe the planned route.
  await page.evaluate(() => onMapClick({ lngLat: { lng: 103.8500, lat: 1.4200 }, point: map.project([103.8500, 1.4200]) }));
  await expect(page.locator('#rtOptions')).toBeVisible();
  expect(await page.evaluate(() => routeResult && routeResult.meters)).toBe(planned);

  // 2. Dragging the destination marker recomputes in place; the route never disappears.
  await page.evaluate(() => { mkEnd.setLngLat([103.8730, 1.4180]); mkEnd.fire('dragend'); });
  await expect.poll(() => page.evaluate(() => routeEnd && Math.abs(routeEnd[0] - 103.8730) < 1e-6)).toBe(true);
  await expect.poll(() => page.evaluate(() => Boolean(routeResult) && routeResult.meters > 0)).toBe(true);
  await expect(page.locator('#rtOptions')).toBeVisible();

  // 3. Clear route resets the plan while the planner stays open.
  await page.getByRole('button', { name: 'Clear route' }).click();
  expect(await page.evaluate(() => routeResult)).toBeNull();
  await expect.poll(() => page.evaluate(() => map.querySourceFeatures('route').length)).toBe(0);

  // 4. Toggling the planner off wipes the route and returns to the map (v26: "off" = clean map).
  await page.evaluate(() => { handleRouteClick([103.7859, 1.4370]); handleRouteClick([103.9040, 1.4043]); });
  await expect.poll(() => page.evaluate(() => Boolean(routeResult))).toBe(true);
  await page.getByRole('button', { name: 'Exit route planning' }).click();
  expect(await page.evaluate(() => routeResult)).toBeNull();
  await expect.poll(() => page.evaluate(() => map.querySourceFeatures('route').length)).toBe(0);
  expect(errors).toEqual([]);
});

test('hides route controls until a route exists and reports no nearby path for far taps', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  // The action bar, Clear, GPX, the road notice and the route options must not leak before a route exists.
  for (const id of ['#rtActionBar', '#rtClrBtn', '#rtGpxBtn', '#rtNotice', '#rtOptions'])
    await expect(page.locator(id)).toBeHidden();
  // A tap far from any routable path reports no nearby path, not a misleading route.
  await page.evaluate(() => { handleRouteClick([103.8000, 1.3000]); handleRouteClick([104.6000, 1.2000]); });
  await expect(page.locator('#toast')).toContainText('No cycling path near there', { timeout: 40000 });
  expect(errors).toEqual([]);
});

test('navigation overview reveals route direction arrows on demand', async ({ page }) => {
  const errors = await openArtifact(page);
  await expect.poll(() => page.evaluate(() => Boolean(map.getLayer('route-arrows')))).toBe(true);
  await expect.poll(() => page.evaluate(() => map.getLayoutProperty('route-arrows', 'visibility'))).toBe('none');
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => { handleRouteClick([103.7859, 1.4370]); handleRouteClick([103.9040, 1.4043]); });
  await expect.poll(() => page.evaluate(() => Boolean(routeResult))).toBe(true);
  await page.evaluate(() => setNavArrows(true));
  await expect.poll(() => page.evaluate(() => map.getLayoutProperty('route-arrows', 'visibility'))).toBe('visible');
  await page.evaluate(() => setNavArrows(false));
  await expect.poll(() => page.evaluate(() => map.getLayoutProperty('route-arrows', 'visibility'))).toBe('none');
  expect(errors).toEqual([]);
});

test('records location updates and generates a local GPX file', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.waitForFunction(() => document.querySelectorAll('#lgBody .lrow').length >= 7);
  const gpx = await page.evaluate(() => {
    setLocActive(true);
    startRec();
    onPos({ coords: { latitude: 1.3000, longitude: 103.8000, accuracy: 5, heading: 90, speed: 4 }, timestamp: 1_000 });
    onPos({ coords: { latitude: 1.3001, longitude: 103.8001, accuracy: 5, heading: 90, speed: 4 }, timestamp: 2_000 });
    stopRec();
    return buildGPX();
  });
  await expect(page.locator('#viewSum')).toBeVisible();
  await expect(page.locator('#sumDist')).not.toHaveText('0.00');
  expect(gpx).toContain('<gpx version="1.1"');
  expect(gpx.match(/<trkpt /g)).toHaveLength(2);
  expect(gpx).toContain('lat="1.300100" lon="103.800100"');
  expect(gpx).toMatch(/<name>PCN ride \d{4}-\d{2}-\d{2}<\/name>/);
  // the planned-route export shares the builder: same document, its own name and points
  const route = await page.evaluate(() => buildGPX([[103.8, 1.3], [103.81, 1.31], [103.82, 1.32]], 'route'));
  expect(route).toMatch(/<name>PCN route \d{4}-\d{2}-\d{2}<\/name>/);
  expect(route.match(/<trkpt /g)).toHaveLength(3);
  expect(route).toContain('lat="1.320000" lon="103.820000"');
  expect(errors).toEqual([]);
});

test('map errors are still logged, except MapLibre aborts and loads cancelled while the rider leaves the page', async ({ page }) => {
  const errors = await openArtifact(page);
  const logged = await page.evaluate(() => {
    const seen = [], original = console.error;
    console.error = error => seen.push(String((error && error.message) || error));
    try {
      map.fire('error', { error: new Error('AbortError') });            // MapLibre's own cancellation
      map.fire('error', { error: new Error('real failure') });
      dispatchEvent(new Event('pagehide'));                                  // leaving: the browser cancels loads
      map.fire('error', { error: new TypeError('Load failed') });
      dispatchEvent(new Event('pageshow'));                                  // back (e.g. from the bfcache)
      map.fire('error', { error: new Error('after return') });
    } finally { console.error = original; }
    return seen;
  });
  expect(logged).toEqual(['real failure', 'after return']);
  expect(errors).toEqual([]);
});

test('live navigation guides along a route and reroutes when off it', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => { handleRouteClick([103.7859, 1.4370]); handleRouteClick([103.9040, 1.4043]); });
  await expect.poll(() => page.evaluate(() => Boolean(routeResult))).toBe(true);
  // start nav and feed a position on the route -> the guidance banner appears
  await page.evaluate(() => {
    setLocActive(true); startNav();
    const c = routeResult.coords[Math.floor(routeResult.coords.length / 3)];
    onPos({ coords: { latitude: c[1], longitude: c[0], accuracy: 5, speed: 4 }, timestamp: 1_000 });
  });
  await expect(page.locator('#navBanner')).toBeVisible();
  // feed positions well off the route -> after a few, it reroutes from the current position
  await page.evaluate(async () => {
    await ensureGraph();
    for (let k = 0; k < 4; k++) onPos({ coords: { latitude: 1.3200, longitude: 103.8300, accuracy: 5, speed: 4 }, timestamp: 2_000 + k });
  });
  await expect.poll(() => page.evaluate(() => Math.abs(routeStart[0] - 103.83) < 0.02)).toBe(true);
  await page.evaluate(() => stopNav());
  await expect(page.locator('#navBanner')).toBeHidden();
  expect(errors).toEqual([]);
});

test('offline POI search sets a route destination by name', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.waitForFunction(() => Array.isArray(POI) && POI.length > 50);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  const q = await page.evaluate(() => POI[0].name.slice(0, 4).toLowerCase());
  await page.fill('#rtSearch', q);
  await expect(page.locator('#rtResults .rt-result').first()).toBeVisible();
  await page.evaluate(() => handleRouteClick([103.8000, 1.3000]));  // set start by tap
  await page.locator('#rtResults .rt-result').first().click();       // pick a park as destination
  await expect.poll(() => page.evaluate(() => Boolean(routeEnd))).toBe(true);
  expect(errors).toEqual([]);
});

test('offline postcode search resolves a Singapore postcode to a destination', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  // the postcode index lazy-loads when the planner opens
  await page.waitForFunction(() => typeof POSTCODES !== 'undefined' && POSTCODES && POSTCODES.size > 1000);
  const pc = await page.evaluate(() => [...POSTCODES.keys()][0]);
  await page.fill('#rtSearch', pc);
  await expect(page.locator('#rtResults .rt-result').first()).toContainText(pc);
  await page.evaluate(() => handleRouteClick([103.8000, 1.3000]));  // set start by tap
  await page.locator('#rtResults .rt-result').first().click();       // postcode as destination
  await expect.poll(() => page.evaluate(() => Boolean(routeEnd))).toBe(true);
  // an unknown 6-digit code fails gracefully, it does not invent a destination
  await page.fill('#rtSearch', '000000');
  await expect(page.locator('#rtResults .rt-noresult')).toBeVisible();
  expect(errors).toEqual([]);
});

test('offers a recommended route plus labelled, expandable alternatives, and swaps endpoints', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => { handleRouteClick([103.7859, 1.4370]); handleRouteClick([103.9040, 1.4043]); });
  await expect(page.locator('#rtOptions .rt-rec-eyebrow')).toContainText('Best coverage');
  // alternatives start collapsed (the #rtAltList carries the hidden attribute) and expand on tap
  const toggle = page.getByRole('button', { name: /View \d+ alternative/ });
  await expect(toggle).toBeVisible();
  await expect(page.locator('#rtAltList')).toBeHidden();
  await toggle.click();
  await expect(page.locator('#rtAltList .rt-alt').first()).toBeVisible();
  // and fold back away on a second tap (regression: CSS [hidden] must beat display:flex)
  await toggle.click();
  await expect(page.locator('#rtAltList')).toBeHidden();
  await toggle.click();
  // choosing an alternative changes the active route
  const before = await page.evaluate(() => routeSel);
  await page.locator('#rtAltList .rt-alt').first().click();
  await expect.poll(() => page.evaluate(() => routeSel)).not.toBe(before);
  // swap flips start and destination and re-routes in place
  const startLng = await page.evaluate(() => routeStart[0]);
  await page.getByRole('button', { name: 'Swap start and destination' }).click();
  await expect.poll(() => page.evaluate((s) => Math.abs(routeStart[0] - s) > 1e-9, startLng)).toBe(true);
  await expect.poll(() => page.evaluate(() => Boolean(routeResult) && routeResult.meters > 0)).toBe(true);
  expect(errors).toEqual([]);
});

test('saved chips re-resolve a name reference to a destination and render stored names as text, never HTML', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.waitForFunction(() => Array.isArray(POI) && POI.length > 50);
  // Saved entries store a re-resolvable reference (name + kind + key), never coordinates.
  const rv = await page.evaluate(() => POI[0].name);
  await page.evaluate((rv) => localStorage.setItem('cbsg.saved',
    JSON.stringify([{ name: '<img src=x onerror=alert(1)>' + rv, rk: 'poi', rv }])), rv);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  const chip = page.locator('#rtChips .rt-chip').first();
  await expect(chip).toBeVisible();
  // the stored name is inserted as text (textContent), so no element is parsed out of it
  await expect(page.locator('#rtChips img')).toHaveCount(0);
  await expect(chip.locator('.t')).toContainText(rv);
  await chip.click();   // re-resolves the reference to coordinates and sets the destination
  await expect.poll(() => page.evaluate(() => Boolean(routeEnd))).toBe(true);
  expect(errors).toEqual([]);
});

test('the heading arrow mirrors the location dot: stays in background, hides when the dot is removed', async ({ page }) => {
  const errors = await openArtifact(page);
  // Stand in for the GeolocateControl dot marker; the arrow follows its DOM presence.
  await page.evaluate(() => {
    const dot = document.createElement('div');
    dot.className = 'maplibregl-user-location-dot';
    document.getElementById('map').appendChild(dot);
    dotEl = dot;                                   // prime the cached lookup
    user = { lat: 1.30, lng: 103.80, acc: 8, speed: 0, heading: null };
    deviceHeading = 90; deviceHeadingTs = performance.now();
    updateUserArrow();
  });
  await expect.poll(() => page.evaluate(() => userArrowEl && userArrowEl.style.display !== 'none')).toBe(true);
  // Background transition keeps the dot on the map (only active-lock ends) → the arrow must stay (item 1).
  await page.evaluate(() => { setLocActive(false); updateUserArrow(); });
  await expect.poll(() => page.evaluate(() => userArrowEl && userArrowEl.style.display !== 'none')).toBe(true);
  // Turning location off removes the dot marker → the arrow hides with it (item 4).
  await page.evaluate(() => { document.querySelector('.maplibregl-user-location-dot').remove(); updateUserArrow(); });
  await expect.poll(() => page.evaluate(() => userArrowEl && userArrowEl.style.display === 'none')).toBe(true);
  expect(errors).toEqual([]);
});

test('opening the planner does not auto-focus a field (no keyboard pop over the UI)', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await expect(page.locator('#rtFromRow')).toHaveClass(/glow/);   // glow guides instead of auto-focus
  const focusedId = await page.evaluate(() => document.activeElement && document.activeElement.id);
  expect(focusedId).not.toBe('rtFromSearch');
  expect(focusedId).not.toBe('rtSearch');
  expect(errors).toEqual([]);
});

test('the first ⌖ tap sets the start as soon as the location fix lands (no second tap)', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => { user = null; geo.trigger = () => true; });   // no fix yet; stub the real geolocation request
  await page.getByRole('button', { name: 'Use my current location as the start' }).click();
  await expect.poll(() => page.evaluate(() => pendingStartLoc)).toBe(true);
  expect(await page.evaluate(() => Boolean(routeStart))).toBe(false);       // armed, not yet set
  await page.evaluate(() => onPos({ coords: { latitude: 1.305, longitude: 103.82, accuracy: 8, speed: 0, heading: null }, timestamp: Date.now() }));
  await expect.poll(() => page.evaluate(() => Boolean(routeStart))).toBe(true);   // set automatically on the fix
  await expect.poll(() => page.evaluate(() => pendingStartLoc)).toBe(false);
  expect(errors).toEqual([]);
});

test('planner search inputs are ≥16px so iOS Safari does not zoom on focus', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  for (const id of ['#rtFromSearch', '#rtSearch']) {
    const size = await page.locator(id).evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    expect(size).toBeGreaterThanOrEqual(16);
  }
  expect(errors).toEqual([]);
});

test('GO folds the planner and auto-activates facing-direction (compass + heading arrow)', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.evaluate(() => {
    window.__oriStarted = false;
    startOrientation = () => { window.__oriStarted = true; };
    requestOrientation = () => Promise.resolve(true);
    geo.trigger = () => {};
  });
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => { handleRouteClick([103.7859, 1.4370]); handleRouteClick([103.9040, 1.4043]); });
  await expect.poll(() => page.evaluate(() => Boolean(routeResult))).toBe(true);
  await page.getByRole('button', { name: 'GO', exact: true }).click();
  await expect(page.locator('#dock')).toHaveClass(/collapsed/);            // planner folds to a peek
  await expect.poll(() => page.evaluate(() => navActive)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__oriStarted)).toBe(true);   // heading arrow armed on GO
  await expect.poll(() => page.evaluate(() => headingMode)).toBe(true);           // facing-direction (compass follow) activates automatically
  await expect(page.locator('#headingBtn')).toHaveClass(/active/);
  expect(errors).toEqual([]);
});

test('the FAB stack stays minimal until GO reveals Compass and Record', async ({ page }) => {
  const errors = await openArtifact(page);
  await expect(page.getByRole('button', { name: 'Find my location' })).toBeVisible();  // Locate stays
  await expect(page.locator('#fabStack #routeBtn')).toHaveCount(0);                     // route FAB moved into the dock
  await expect(page.locator('#headingBtn')).toBeHidden();                              // Compass + Record wait for GO
  await expect(page.locator('#recBtn')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Plan a ride' })).toBeVisible();        // the new dock CTA
  await page.evaluate(() => { startOrientation = () => {}; requestOrientation = () => Promise.resolve(false); geo.trigger = () => {}; });
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => { handleRouteClick([103.7859, 1.4370]); handleRouteClick([103.9040, 1.4043]); });
  await expect.poll(() => page.evaluate(() => Boolean(routeResult))).toBe(true);
  await page.getByRole('button', { name: 'GO', exact: true }).click();
  await expect(page.locator('#headingBtn')).toBeVisible();
  await expect(page.locator('#recBtn')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the locate FAB exits location mode in one tap, clearing the nearest line and proximity cards', async ({ page }) => {
  const errors = await openArtifact(page);
  const state = () => page.evaluate(() => geo._watchState);
  await page.getByRole('button', { name: 'Find my location' }).click();
  await expect.poll(state).toBe('ACTIVE_LOCK');                       // located and following
  await expect(page.locator('#connRow')).toBeVisible();              // nearest connector surfaces once located
  await expect.poll(() => page.evaluate(() => map.getSource('nearest')._data.features.length)).toBeGreaterThan(0); // dashed line drawn
  // simulate the rider panning away — MapLibre drops to BACKGROUND, where a tap used to only re-lock
  await page.evaluate(() => { geo._watchState = 'BACKGROUND'; });
  await page.getByRole('button', { name: 'Find my location' }).click();
  await expect.poll(state).toBe('OFF');                              // one tap fully exits, no re-lock loop
  await expect(page.locator('#locBtn')).not.toHaveClass(/active/);
  await expect(page.locator('#connRow')).toBeHidden();              // nearest-connector card cleared
  await expect(page.locator('#rackRow')).toBeHidden();              // nearest-rack card cleared
  expect(await page.evaluate(() => map.getSource('nearest')._data.features.length)).toBe(0); // dashed line removed
  expect(errors).toEqual([]);
});

test('a locate tapped before the first map fit keeps its lock and stays on the rider', async ({ page }) => {
  // The first fit waits for map load + pcn.meta.json. Hold that file until location is locked, so the
  // fit lands afterwards — on a slow cold start it used to drop ACTIVE_LOCK to BACKGROUND and jump the
  // camera back to the whole island (and made the locate-FAB test above flaky).
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/data/pcn.meta.json', async route => { await held; await route.continue(); });
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'Find my location' }).click();
  await expect.poll(() => page.evaluate(() => geo._watchState)).toBe('ACTIVE_LOCK');
  release();
  await expect.poll(() => page.evaluate(() => fitted)).toBe(true);
  await expect.poll(() => page.evaluate(() => geo._watchState)).toBe('ACTIVE_LOCK');
  await expect(page.locator('#locBtn')).toHaveClass(/active/);
  await expect.poll(() => page.evaluate(() => {
    const c = map.getCenter(); return Math.hypot(c.lng - 103.85, c.lat - 1.30) < 0.02 && map.getZoom() > 12;
  })).toBe(true);                                                    // still framed on the rider, not the island
  expect(errors).toEqual([]);
});

test('GO-mode facing direction auto-corrects toward the GPS course after sustained compass drift', async ({ page }) => {
  const errors = await openArtifact(page);
  // Following and moving due-east (GPS course 90°), but the compass reads 140° — a steady 50° drift.
  const drift = await page.evaluate(() => {
    headingMode = true; headingBias = 0; hdgCorrecting = false;
    user = { lat: 1.30, lng: 103.85, acc: 5, speed: 5, heading: 90 };
    deviceHeading = 140;
    hdgMismatchSince = performance.now() - 6000;   // the disagreement has already persisted past the hold
    const before = biasedHeading(deviceHeading);   // what the map faces now (140)
    for (let i = 0; i < 25; i++) { deviceHeadingTs = performance.now(); updateHeadingBias(); }
    return { before, after: biasedHeading(deviceHeading) };
  });
  expect(drift.before).toBeCloseTo(140, 0);
  expect(drift.after).toBeLessThan(115);            // eased a long way toward the true course...
  expect(drift.after).toBeGreaterThan(90);          // ...without overshooting past it
  // But it must NOT touch the heading when essentially stationary (GPS course is unreliable there).
  const stationary = await page.evaluate(() => {
    headingBias = 0; hdgCorrecting = false; hdgMismatchSince = performance.now() - 6000;
    user = { lat: 1.30, lng: 103.85, acc: 5, speed: 0.3, heading: 90 }; deviceHeading = 140;
    for (let i = 0; i < 25; i++) { deviceHeadingTs = performance.now(); updateHeadingBias(); }
    return headingBias;
  });
  expect(stationary).toBe(0);
  expect(errors).toEqual([]);
});

test('leaving the planner mid-ride warns instead of tearing navigation down', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.evaluate(() => { startOrientation = () => {}; requestOrientation = () => Promise.resolve(false); geo.trigger = () => {}; });
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => { handleRouteClick([103.7859, 1.4370]); handleRouteClick([103.9040, 1.4043]); });
  await expect.poll(() => page.evaluate(() => Boolean(routeResult))).toBe(true);
  await page.getByRole('button', { name: 'GO', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navActive)).toBe(true);
  // exiting the planner (its X) during a ride must warn, not exit — GO mode, route-mode and the route stay
  await page.evaluate(() => setDock(false));   // GO folds the dock; open it to reach the planner's close
  await page.getByRole('button', { name: 'Exit route planning' }).click();
  await expect(page.locator('#toast')).toContainText('End your ride first');
  expect(await page.evaluate(() => navActive)).toBe(true);
  expect(await page.evaluate(() => routeMode)).toBe(true);
  expect(await page.evaluate(() => Boolean(routeResult))).toBe(true);
  expect(errors).toEqual([]);
});

test('once located, the nearest park connector shows as its own informative row', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.waitForFunction(() => Array.isArray(PCN_FEATURES) && PCN_FEATURES.length > 0);
  await page.evaluate(() => geo.trigger());   // locate (the fixture feeds a fixed position)
  await expect(page.locator('#connRow')).toBeVisible();
  await expect(page.locator('#connMain')).toContainText('away');
  await expect(page.locator('#connSub')).toContainText('Nearest connector');
  expect(errors).toEqual([]);
});

test('tapping the collapsed dock handle expands it without ghost-starting a recording', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.evaluate(() => setDock(true));
  await expect(page.locator('#dock')).toHaveClass(/collapsed/);
  await page.locator('#dockHandle').click();
  await expect(page.locator('#dock')).not.toHaveClass(/collapsed/);   // tap expands…
  expect(await page.evaluate(() => recording)).toBe(false);           // …and must not start a ride
  expect(errors).toEqual([]);
});

test('the planner guides start→destination: the active field glows and From accepts search', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.waitForFunction(() => Array.isArray(POI) && POI.length > 50);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  // start is unset → From glows, destination waits (dimmed)
  await expect(page.locator('#rtFromRow')).toHaveClass(/glow/);
  await expect(page.locator('#rtToRow')).toHaveClass(/await/);
  // set the start by searching in the From field (search + tap + ⌖ all set the start)
  const park = await page.evaluate(() => POI.find(p => p.kind === 'park').name);
  await page.fill('#rtFromSearch', park.slice(0, 5).toLowerCase());
  await page.locator('#rtFromResults .rt-result').first().click();
  await expect.poll(() => page.evaluate(() => Boolean(routeStart))).toBe(true);
  // the glow moves to the now-active destination field
  await expect(page.locator('#rtFromRow')).not.toHaveClass(/glow/);
  await expect(page.locator('#rtToRow')).toHaveClass(/glow/);
  await expect(page.locator('#rtToRow')).not.toHaveClass(/await/);
  expect(errors).toEqual([]);
});

test('search includes MRT/LRT stations and labels the result scope', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.waitForFunction(() => Array.isArray(POI) && POI.some(p => p.kind === 'mrt'));
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  const station = await page.evaluate(() => POI.find(p => p.kind === 'mrt').name); // e.g. "Admiralty MRT"
  await page.fill('#rtSearch', station.replace(/ MRT$/, '').slice(0, 6).toLowerCase());
  const row = page.locator('#rtResults .rt-result', { hasText: 'MRT' }).first();
  await expect(row).toBeVisible();
  await expect(row.locator('.rk')).toContainText('MRT');
  await row.click();
  await expect.poll(() => page.evaluate(() => Boolean(routeEnd) && /MRT$/.test(routeEndName))).toBe(true);
  expect(errors).toEqual([]);
});

test('saving a searched destination persists a coordinate-free reference (fixes silent no-op save)', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.waitForFunction(() => Array.isArray(POI) && POI.length > 50);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => handleRouteClick([103.8000, 1.3000]));  // set start by tap
  const name = await page.evaluate(() => POI.find(p => p.kind === 'park').name);
  await page.fill('#rtSearch', name.slice(0, 5).toLowerCase());
  await page.locator('#rtResults .rt-result').first().click();
  await expect.poll(() => page.evaluate(() => Boolean(routeResult))).toBe(true);
  await page.getByRole('button', { name: 'More route actions' }).click();
  await page.getByRole('menuitem', { name: 'Save destination' }).click();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cbsg.saved') || '[]'));
  expect(saved.length).toBeGreaterThan(0);         // before the fix, savePlace bailed on the nameless ref and saved nothing
  expect(typeof saved[0].name).toBe('string');
  expect(saved[0].name.length).toBeGreaterThan(0);
  expect(saved[0].rk).toBeTruthy();
  expect('lat' in saved[0] || 'lng' in saved[0]).toBe(false);   // never persist coordinates (CodeQL clear-text-storage)
  expect(errors).toEqual([]);
});

test('adds the OSM rideable gap-fill layer, matching and toggling with the cycling paths', async ({ page }) => {
  const errors = await openArtifact(page);
  await expect.poll(() => page.evaluate(() => Boolean(map.getLayer('rideable-line') && map.getLayer('rideable-casing')))).toBe(true);
  // the supplemental data file ships the missing rideable paths
  const n = await page.evaluate(async () => (await (await fetch('data/rideable.lines.geojson')).json()).features.length);
  expect(n).toBeGreaterThan(500);
  // rendered in the same colour as the LTA cycling paths, and visible by default
  const [rideCol, cpnCol] = await page.evaluate(() => [map.getPaintProperty('rideable-line', 'line-color'), map.getPaintProperty('cpn-line', 'line-color')]);
  expect(rideCol).toEqual(cpnCol);
  expect(await page.evaluate(() => map.getLayoutProperty('rideable-line', 'visibility') ?? 'visible')).not.toBe('none');
  // the single "Cycling paths" toggle controls it together with the LTA layer (driven through the
  // legend button itself since v55, when the six extra-layer rows moved onto one shared builder)
  if (await page.locator('#legend').evaluate(el => el.classList.contains('collapsed'))) await page.locator('#lgHead').click();
  await page.getByRole('button', { name: 'Toggle cycling paths' }).click();
  await expect.poll(() => page.evaluate(() => map.getLayoutProperty('rideable-line', 'visibility'))).toBe('none');
  await expect.poll(() => page.evaluate(() => map.getLayoutProperty('cpn-line', 'visibility'))).toBe('none');
  expect(errors).toEqual([]);
});

test('adds the mountain-bike layer: NParks-designated trails only, off by default, its own legend toggle, tappable', async ({ page }) => {
  const mtbRequests = [];
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/data/mtb.lines.geojson')) mtbRequests.push(request.url()); });
  const errors = await openArtifact(page);
  await expect.poll(() => page.evaluate(() => ['mtb-casing', 'mtb-route', 'mtb-trail'].every(id => Boolean(map.getLayer(id))))).toBe(true);
  // cbsg-v56: the MTB lines are lazy. Off by default, so a start-up never downloads them.
  await expect.poll(() => page.evaluate(() => mapLoaded)).toBe(true);
  await page.waitForTimeout(300);
  expect(mtbRequests).toHaveLength(0);
  // the shipped layer is Chestnut Nature Park + Ketam Mountain Bike Park only; nothing at Gangsa or Dairy Farm
  const data = await page.evaluate(async () => (await (await fetch('data/mtb.lines.geojson')).json()).features
    .map(f => ({ kind: f.properties.kind, name: f.properties.name, park: f.properties.park, grade: f.properties.grade })));
  expect(data.length).toBeGreaterThanOrEqual(20);
  expect(data.every(f => f.park === 'chestnut' || f.park === 'ketam')).toBe(true);
  expect(data.some(f => /gangsa|dairy farm/i.test(f.name || ''))).toBe(false);
  expect(data.filter(f => f.grade !== null).every(f => f.park === 'ketam' && ['blue', 'black', 'double-black'].includes(f.grade))).toBe(true);
  expect(await page.evaluate(() => MTB_META.bounds[2])).toBeGreaterThan(103.9);   // reaches Ketam on Pulau Ubin
  // the line layers wear the MTB accent, distinct from the cycling-path grey
  const [routeCol, mtbVar, cpnCol] = await page.evaluate(() => [
    map.getPaintProperty('mtb-route', 'line-color'),
    getComputedStyle(document.documentElement).getPropertyValue('--mtb').trim(),
    map.getPaintProperty('cpn-line', 'line-color')
  ]);
  expect(routeCol).toBe(mtbVar);
  expect(routeCol).not.toBe(cpnCol);
  // OFF by default: hidden on the map, unpressed in Layers, until the rider turns it on
  for (const id of ['mtb-casing', 'mtb-route', 'mtb-trail']) expect(await page.evaluate(i => map.getLayoutProperty(i, 'visibility'), id)).toBe('none');
  if (await page.locator('#legend').evaluate(el => el.classList.contains('collapsed'))) await page.locator('#lgHead').click();
  const mtbToggle = page.getByRole('button', { name: 'Toggle mountain bike trails' });
  await expect(mtbToggle).toBeVisible();
  await expect(mtbToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.lrow-mtb')).toHaveClass(/\boff\b/);
  await expect(page.locator('.lrow-mtb .name')).toHaveText('NParks MTB trails');
  // the Layers row says the trails are NParks-designated and links riders to NParks for closures
  const rowLink = page.locator('.lrow-mtb a.lrow-note');
  await expect(rowLink).toContainText('Designated · check closures');
  await expect(rowLink).toHaveAttribute('href', 'https://www.nparks.gov.sg/visit/activities/mountain-biking');
  await expect(rowLink).toHaveAttribute('target', '_blank');
  await expect(rowLink).toHaveAttribute('rel', 'noopener');
  expect((await rowLink.boundingBox()).height).toBeGreaterThanOrEqual(24);
  const fetchedByTest = mtbRequests.length;                                     // the data checks above fetched it themselves
  await mtbToggle.click();
  await expect(mtbToggle).toHaveAttribute('aria-pressed', 'true');
  for (const id of ['mtb-casing', 'mtb-route', 'mtb-trail']) await expect.poll(() => page.evaluate(i => map.getLayoutProperty(i, 'visibility'), id)).toBe('visible');
  // turning it on loads the lines once (and the map draws them); turning it off and on again does not reload
  await expect.poll(() => mtbRequests.length).toBe(fetchedByTest + 1);
  await expect.poll(() => page.evaluate(() => map.isSourceLoaded('mtb') && map.querySourceFeatures('mtb').length > 0)).toBe(true);
  await mtbToggle.click();
  await expect.poll(() => page.evaluate(() => map.getLayoutProperty('mtb-trail', 'visibility'))).toBe('none');
  await mtbToggle.click();
  await expect(mtbToggle).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(300);
  expect(mtbRequests).toHaveLength(fetchedByTest + 1);
  await mtbToggle.click();
  // its legend row sits in rank order (after cycling paths, before parks) and the About sheet gets the length
  expect(await page.evaluate(() => [...document.querySelectorAll('#lgBody .lrow[data-rank]')].map(r => r.className.replace('lrow lrow-', '').replace(' off', ''))))
    .toEqual(['rail', 'cpn', 'mtb', 'parks', 'racks', 'closures']);
  expect(await page.locator('#sheetMtbKm').textContent()).toBe(String(await page.evaluate(() => MTB_META.total_km.toFixed(1))));
  // tap popup: OSM names escaped; Ketam shows its signed grade in NParks' words; Chestnut says no grade is
  // published (never a guess); every popup links to NParks to check closures
  const popups = await page.evaluate(() => [
    mtbPopupHtml({ properties: { kind: 'trail', name: '<img src=x onerror=alert(1)>', park: 'ketam', grade: 'double-black', km: 1.37 } }),
    mtbPopupHtml({ properties: { kind: 'trail', name: 'Black Crawler', park: 'chestnut', grade: null, km: 0.82 } }),
    mtbPopupHtml({ properties: { kind: 'trail', name: 'Blue Square Grade Trail', park: 'ketam', grade: 'blue', km: 0.5 } })
  ]);
  expect(popups[0]).not.toContain('<img');
  expect(popups[0]).toContain('NParks-designated · Ketam Mountain Bike Park · 1.4 km');
  expect(popups[0]).toContain('Double Black Diamond · for the pros');
  expect(popups[1]).toContain('NParks-designated · Chestnut Nature Park · 820 m');
  expect(popups[1]).toContain('Grade not published for this section (Chestnut: easy to extremely difficult)');
  expect(popups[1]).not.toMatch(/Blue Square|Black Diamond/);
  expect(popups[2]).toContain('Blue Square · for beginners');
  for (const html of popups) expect(html).toContain('href="https://www.nparks.gov.sg/visit/activities/mountain-biking" target="_blank" rel="noopener">Check NParks for closures before riding');
  expect(errors).toEqual([]);
});

test('renders a shareable route image (PNG)', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => { handleRouteClick([103.7859, 1.4370]); handleRouteClick([103.9040, 1.4043]); });
  await expect.poll(() => page.evaluate(() => Boolean(routeResult))).toBe(true);
  // Share/GPX/Save live in the ⋯ overflow menu now.
  await page.getByRole('button', { name: 'More route actions' }).click();
  await expect(page.locator('#rtImgBtn')).toBeVisible();
  const head = await page.evaluate(() => drawRideCard(routeResult.coords, { subtitle: 't', big: '21 km', line: 'test' }).toDataURL('image/png').slice(0, 22));
  expect(head).toContain('data:image/png');
  expect(errors).toEqual([]);
});

test('weekly-active counting: one active-week per device per week, event names only, no referrer', async ({ page }) => {
  const errors = await openArtifact(page);
  const sent = () => page.evaluate(() => window.__gc.map(hit => hit.path));
  await page.evaluate(() => {
    window.__gc = [];
    window.goatcounter = { count: hit => window.__gc.push(hit) };
    localStorage.removeItem(storeKey('cbsg.active'));
  });
  // a planned route is a qualifying action: the first one of the week also opens the device's cohort
  await page.getByRole('button', { name: 'Plan a ride' }).click();
  await page.evaluate(() => { handleRouteClick([103.7859, 1.4370]); handleRouteClick([103.9040, 1.4043]); });
  await expect.poll(sent).toEqual(['route-planned', 'active-week', 'first-active']);
  const hits = await page.evaluate(() => window.__gc);
  expect(hits[0]).toEqual({ path: 'route-planned', title: 'route-planned', event: true, referrer: '' });
  expect(hits[1]).toEqual({ path: 'active-week', title: 'active-week', event: true, referrer: '', no_session: true });
  // the fixed test clock (2026-07-18T10:00Z, Saturday 18:00 in Singapore) is ISO week 2026-W29
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem(storeKey('cbsg.active')))))
    .toEqual({ last: '2026-W29', first: '2026-W29' });
  // starting and saving a ride in the same week sends only the ride's own event
  await page.evaluate(() => {
    window.__gc.length = 0;
    setLocActive(true); startRec();
    onPos({ coords: { latitude: 1.3000, longitude: 103.8000, accuracy: 5, speed: 4 }, timestamp: 1_000 });
    onPos({ coords: { latitude: 1.3005, longitude: 103.8005, accuracy: 5, speed: 4 }, timestamp: 2_000 });
    stopRec();
  });
  expect(await sent()).toEqual(['ride-saved']);
  // on a device with no stored week, starting a ride on its own makes it active
  await page.evaluate(() => { window.__gc.length = 0; localStorage.removeItem(storeKey('cbsg.active')); startRec(); });
  expect(await sent()).toEqual(['active-week', 'first-active']);
  await page.evaluate(() => stopRec());
  expect(errors).toEqual([]);
});

test('an in-progress ride survives a reload (crash recovery)', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.evaluate(() => {
    setLocActive(true); startRec();
    onPos({ coords: { latitude: 1.3000, longitude: 103.8000, accuracy: 5, speed: 4 }, timestamp: 1_000 });
    onPos({ coords: { latitude: 1.3005, longitude: 103.8005, accuracy: 5, speed: 4 }, timestamp: 2_000 });
  });
  // the live track was persisted...
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('rec') || 'null')?.track.length)).toBeGreaterThanOrEqual(2);
  // ...so after losing in-memory state (a reload), resumeRec restores the ride instead of dropping it.
  await page.evaluate(() => { clearInterval(recTimer); recording = false; track = []; recDist = 0; resumeRec(); });
  await expect(page.locator('#viewRec')).toBeVisible();
  expect(await page.evaluate(() => recording)).toBe(true);
  expect(await page.evaluate(() => track.length)).toBeGreaterThanOrEqual(2);
  await page.evaluate(() => stopRec());
  expect(await page.evaluate(() => localStorage.getItem('rec'))).toBeNull();
  expect(errors).toEqual([]);
});

test('offers a waiting update only to an existing installation and never activates it automatically', async ({ page, browser }) => {
  const errors = await openArtifact(page, { serviceWorkerMode: 'waiting-update' });
  const pill = page.locator('#updatePill');
  await expect(pill).toBeVisible();
  expect(await page.evaluate(() => window.__swTest.messages)).toEqual([]);
  await pill.click();
  expect(await page.evaluate(() => window.__swTest.messages)).toEqual(['SKIP_WAITING']);
  expect(errors).toEqual([]);

  const context = await browser.newContext({ serviceWorkers: 'block', colorScheme: 'light' });
  const firstInstallPage = await context.newPage();
  const firstInstallErrors = await openArtifact(firstInstallPage, { serviceWorkerMode: 'first-install' });
  await expect(firstInstallPage.locator('#updatePill')).toBeHidden();
  expect(await firstInstallPage.evaluate(() => window.__swTest.messages)).toEqual([]);
  expect(firstInstallErrors).toEqual([]);
  await context.close();
});

test('defers an available update until an active ride recording has stopped', async ({ page }) => {
  await openArtifact(page, { serviceWorkerMode: 'waiting-update' });
  const pill = page.locator('#updatePill');
  await expect(pill).toBeVisible();
  await page.evaluate(() => startRec());
  await expect(pill).toBeHidden();
  expect(await page.evaluate(() => window.__swTest.messages)).toEqual([]);
  await page.evaluate(() => stopRec());
  await expect(pill).toBeVisible();
  expect(await page.evaluate(() => window.__swTest.messages)).toEqual([]);
});

test('keeps the responsive shell inside the viewport and keyboard-closes modal content', async ({ page }) => {
  const errors = await openArtifact(page);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'About this map' }).click();
  await expect(page.locator('#sheet')).toHaveClass(/open/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet')).not.toHaveClass(/open/);
  expect(errors).toEqual([]);
});

test('feedback page draws a path and submits it live for review, showing a contribution card', async ({ page }) => {
  const errors = await openFeedback(page);
  await expect(page.locator('h1')).toHaveText('Feedback');
  // the OpenFreeMap attribution starts folded so it doesn't cover the drawing guide (still expandable)
  await expect(page.locator('#fbmap .maplibregl-ctrl-attrib')).not.toHaveClass(/maplibregl-compact-show/);
  await page.route('**/api/feedback', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 201, contentType: 'application/json', body: '{"id":"srv1","ok":true,"status":"pending"}' })
    : route.fulfill({ status: 200, contentType: 'application/json', body: '{"items":[]}' }));
  await page.evaluate(() => { map.fire('click', { lngLat: { lng: 103.85, lat: 1.30 } }); map.fire('click', { lngLat: { lng: 103.86, lat: 1.31 } }); });
  await expect.poll(() => page.evaluate(() => pts.length)).toBe(2);
  await expect.poll(() => page.evaluate(() => map.getSource('draw')._data.features.length)).toBeGreaterThan(0);
  await page.fill('#fbNote', 'New canal connector, not on the map yet');
  await page.fill('#fbName', 'TestRider');
  await page.click('#fbSubmit');
  await expect(page.locator('#fbCard')).toBeVisible();
  await expect(page.locator('#fbStatus')).toContainText('Sent for review');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('cbsg.fbqueue') || '[]'))).toHaveLength(0); // sent, not queued
  await page.click('#fbCardDone');
  await expect(page.locator('#fbCard')).toBeHidden();
  expect(errors).toEqual([]);
});

test('feedback page queues a comment on the device when the service is unreachable', async ({ page }) => {
  await openFeedback(page);
  await page.route('**/api/feedback', route => route.request().method() === 'POST' ? route.abort()
    : route.fulfill({ status: 200, contentType: 'application/json', body: '{"items":[]}' }));
  await page.click('.fb-mode[data-mode="comment"]');
  await expect(page.locator('#fbMapWrap')).toHaveClass(/comment/);
  await page.fill('#fbNote', 'Love this map, thank you');
  await page.click('#fbSubmit');
  await expect(page.locator('#fbStatus')).toContainText('saved on your device');
  const queued = await page.evaluate(() => JSON.parse(localStorage.getItem('cbsg.fbqueue') || '[]'));
  expect(queued[0].kind).toBe('comment');
  expect(queued[0].geometry).toBeNull();
  expect('device' in queued[0]).toBe(false);
  // No console-error assertion here: this test deliberately fails the network request, and the
  // resulting console message is browser-specific noise. The queue behaviour above is the real check.
});

test('feedback page shows the rate-limit message, keeps a 429ed submission queued and lets a 429ed vote retry', async ({ page }) => {
  await openFeedback(page);
  const limited = message => ({ status: 429, contentType: 'application/json', headers: { 'retry-after': '3000' },
    body: JSON.stringify({ error: 'rate_limited', message, retryAfter: 3000 }) });
  const item = { id: 'f1', createdAt: Date.now() - 3600000, kind: 'comment', geometry: null, note: 'Shaded path', rating: null, contributor: null };
  await page.route('**/api/feedback', route => route.fulfill(route.request().method() === 'POST'
    ? limited('Too many submissions from your network right now. Please try again in about 50 minutes.')
    : { status: 200, contentType: 'application/json', body: JSON.stringify({ items: [item] }) }));
  await page.route('**/api/feedback/*/vote', route => route.fulfill(limited('Too many votes from your network right now. Please try again in about 50 minutes.')));
  await page.click('.fb-mode[data-mode="comment"]');
  await page.fill('#fbNote', 'Please add the new canal connector');
  await page.click('#fbSubmit');
  await expect(page.locator('#fbStatus')).toContainText('Too many submissions from your network');
  await expect(page.locator('#fbStatus')).toContainText('Saved on your device');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('cbsg.fbqueue') || '[]'))).toHaveLength(1);
  await page.click('#fbCardDone');
  await page.click('#tabFeed');
  const vote = page.locator('#fbList .fb-fcard .fb-vote').first();
  await vote.click();
  await expect(page.locator('#fbToast')).toContainText('Too many votes from your network');
  await expect(vote).toBeEnabled();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('cbsg.voted') || '[]'))).toEqual([]);
  // Deliberate 429 responses produce browser-specific console noise, so no console-error assertion.
});

test('feedback page keeps the draft and explains why when the service rejects a submission', async ({ page }) => {
  await openFeedback(page);
  await page.route('**/api/feedback', route => route.fulfill(route.request().method() === 'POST'
    ? { status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'outside_singapore', message: 'That location is outside Singapore. Please draw within Singapore.' }) }
    : { status: 200, contentType: 'application/json', body: '{"items":[]}' }));
  await page.click('.fb-mode[data-mode="pin"]');
  await page.evaluate(() => map.fire('click', { lngLat: { lng: 104.3, lat: 1.30 } }));
  await page.fill('#fbNote', 'Pin across the strait');
  await page.click('#fbSubmit');
  await expect(page.locator('#fbStatus')).toContainText('outside Singapore');
  await expect(page.locator('#fbStatus')).toHaveClass(/err/);
  await expect(page.locator('#fbNote')).toHaveValue('Pin across the strait');
  await expect(page.locator('#fbSubmit')).toBeEnabled();
  await expect(page.locator('#fbCard')).toBeHidden();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('cbsg.fbqueue') || '[]'))).toHaveLength(0);
});

test('community feed renders approved items as text (never HTML) and records a per-device vote', async ({ page }) => {
  const errors = await openFeedback(page);
  const item = { id: 'f1', createdAt: Date.now() - 3600000, kind: 'path', geometry: null, note: 'Nice <img src=x onerror=alert(1)> canal path', rating: null, contributor: '<b>Rider</b>' };
  await page.route('**/api/feedback', route => route.request().method() === 'GET'
    ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [item] }) })
    : route.fulfill({ status: 201, contentType: 'application/json', body: '{"ok":true}' }));
  let voteBody = null;
  await page.route('**/api/feedback/*/vote', route => { voteBody = route.request().postData(); route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
  await page.click('#tabFeed');
  const card = page.locator('#fbList .fb-fcard').first();
  await expect(card).toBeVisible();
  await expect(page.locator('#fbList img')).toHaveCount(0);         // stored text inserted via textContent → no element parsed out
  await expect(card.locator('.note')).toContainText('Nice');
  await expect(card.locator('.who')).toHaveText('<b>Rider</b>');    // handle shown literally, not as bold
  await card.locator('.fb-vote').click();
  await expect(card.locator('.fb-vote')).toContainText('Thanks');
  expect(voteBody).toContain('device');
  expect(errors).toEqual([]);
});

test('About links to the What we collect page: pledge, Chinese section, back to the map, no third-party requests', async ({ page }) => {
  const errors = await openArtifact(page);
  await page.getByRole('button', { name: 'About this map' }).click();
  // Telegram updates: a plain link that opens a new tab (no Telegram script or widget is loaded)
  const telegram = page.locator('#sheet').getByRole('link', { name: 'Get updates on Telegram (opens in a new tab)' });
  await expect(telegram).toBeVisible();
  await expect(telegram).toHaveAttribute('href', 'https://t.me/cyclingbuddysg');
  await expect(telegram).toHaveAttribute('target', '_blank');
  await expect(telegram).toHaveAttribute('rel', /\bnoopener\b/);
  await page.locator('#sheet').getByRole('link', { name: 'What we collect' }).click();
  await expect(page).toHaveURL(/\/what-we-collect\.html$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What we collect');
  await expect(page.locator('#pledge')).toContainText('no sign-in');
  for (const event of ['route-planned', 'ride-saved', 'gpx-export', 'share', 'share-image', 'install',
    'active-week', 'first-active', 'retained-w4']) {
    await expect(page.locator('#en code', { hasText: new RegExp(`^${event}$`) })).toHaveCount(1);
  }
  await expect(page.locator('#zh')).toHaveAttribute('lang', 'zh-Hans');
  await expect(page.locator('#zh h2')).toHaveText('我们收集什么');
  await expect(page.locator('#zh-pledge')).toContainText('不用登录');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  // The privacy page itself talks to nobody but the host serving the app (reload so the map's own
  // requests from before the navigation can't be counted).
  const requests = [];
  page.on('request', request => requests.push(request.url()));
  await page.reload({ waitUntil: 'load' });
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.filter(url => new URL(url).origin !== new URL(page.url()).origin)).toEqual([]);
  await page.getByRole('link', { name: 'Back to the map' }).first().click();
  await expect(page).toHaveURL(/\/index\.html$/);
  expect(errors).toEqual([]);
});

test('the feedback page background follows the theme (dark, not the light fallback)', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('theme', 'dark'); } catch {} });
  const errors = await openFeedback(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const backgrounds = () => page.evaluate(() => [document.body, document.querySelector('.fb-top')]
    .map(element => getComputedStyle(element).backgroundColor));
  await expect.poll(backgrounds).toEqual(['rgb(14, 22, 19)', 'rgb(14, 22, 19)']);   // dark --map
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  await expect.poll(backgrounds).toEqual(['rgb(246, 247, 245)', 'rgb(246, 247, 245)']); // light unchanged
  expect(errors).toEqual([]);
});

test('the What we collect page follows the theme saved in the map', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('theme', 'dark'); } catch {} });
  await page.goto('/what-we-collect.html', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(14, 22, 19)'); // dark --map
});
