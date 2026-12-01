import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { evaluateHealth, updateLoopCount } from './health-evaluator.mjs';
import { releaseAssetsAtCommit } from './release-manifest.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const after = flag => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : null;
};
const production = JSON.parse(fs.readFileSync(path.join(root, 'release', 'channels.json'), 'utf8')).channels.production;
// Production has two surfaces while the old address lives on: https://cyclingbuddysg.com/ and the legacy
// https://jiaenlin.github.io/cycling-buddy-sg/ (same commit; docs/operations/DOMAIN_MOVE.md). Both are
// checked by default; --url / HEALTH_URL checks one deployment only.
const explicitUrl = after('--url') || process.env.HEALTH_URL;
const surfaces = (explicitUrl ? [{ name: 'production', url: explicitUrl }]
  : [{ name: 'production', url: production.url }, ...(production.legacy ? [{ name: 'legacy', url: production.legacy.url }] : [])])
  .map(surface => {
    const baseUrl = new URL(surface.url);
    if (!baseUrl.pathname.endsWith('/')) baseUrl.pathname += '/';
    return { ...surface, baseUrl };
  });
const output = path.resolve(after('--output') || path.join(root, '.artifacts', 'production-health.json'));
const channel = after('--channel') || process.env.HEALTH_CHANNEL || 'stable';
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const statusClass = status => `${Math.floor(status / 100)}xx`;
const rounded = value => Math.max(0, Math.round(value / 10) * 10);
const git = command => execFileSync('git', ['-C', root, ...command], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
}).trim();

// The exact commit currently on the production branch, asked of the remote each run so neither a
// stale local ref nor a hand-pinned baseline can drift from what was actually promoted.
function productionBranchCommit() {
  const remote = `https://github.com/${production.repository}.git`;
  const ref = `refs/heads/${production.branch}`;
  const commit = git(['ls-remote', remote, ref]).split(/\s+/)[0];
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`could not resolve ${production.repository} ${ref}`);
  try {
    git(['cat-file', '-e', `${commit}^{commit}`]);
  } catch {
    // CI checks out a shallow clone; only deepen a repository that is already shallow.
    const shallow = git(['rev-parse', '--is-shallow-repository']) === 'true';
    git(['fetch', '--quiet', '--no-tags', ...(shallow ? ['--depth=1'] : []), remote, ref]);
  }
  return commit;
}

// Expected assets: by default the release manifest of the production-branch commit. --commit (or
// HEALTH_COMMIT) checks a deployment against another exact SHA, e.g. a preview candidate;
// --baseline still accepts an approved manifest file from release/baselines/.
function expectedRelease() {
  const baselineFile = after('--baseline');
  if (baselineFile) {
    const manifest = JSON.parse(fs.readFileSync(path.resolve(baselineFile), 'utf8'));
    return { id: manifest.release.id, commit: manifest.release.candidateCommit, assets: manifest.assets };
  }
  const commit = after('--commit') || process.env.HEALTH_COMMIT || productionBranchCommit();
  return releaseAssetsAtCommit(commit);
}

const expected = expectedRelease();
process.stderr.write(`Expected release ${expected.id} @ ${expected.commit}: ${Object.keys(expected.assets).length} assets\n`);

const observedAt = new Date().toISOString();
const newReport = () => ({
  schemaVersion: 1,
  observedAt,
  release: expected.id,
  channel,
  checks: {
    appLoad: { ok: false, durationMs: null },
    requiredAssets: { ok: false, expected: Object.keys(expected.assets).length, available: 0, hashMismatches: 0 },
    serviceWorker: { ok: false, installed: false, updateLoops: 0 },
    routing: { ok: false, durationMs: null },
    clientErrors: { ok: true, count: 0, codes: [] },
    liveDependencies: { ok: false, failures: 0, statusClasses: [] }
  }
});

async function fetchWithTimeout(url, timeoutMs = 20000) {
  return fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
}

async function checkAssets(report, baseUrl) {
  let available = 0;
  let hashMismatches = 0;
  for (const [file, asset] of Object.entries(expected.assets)) {
    try {
      const response = await fetchWithTimeout(new URL(file, baseUrl));
      if (!response.ok) {
        process.stderr.write(`ASSET_MISSING  ${file} (${statusClass(response.status)})\n`);
        continue;
      }
      available += 1;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (sha256(bytes) !== asset.sha256) {
        hashMismatches += 1;
        process.stderr.write(`ASSET_HASH_MISMATCH  ${file}\n`);
      }
    } catch {
      process.stderr.write(`ASSET_MISSING  ${file} (network-error)\n`);
    }
  }
  // Public asset paths go to the log only; the finite aggregate below is the persisted signal.
  Object.assign(report.checks.requiredAssets, {
    ok: available === report.checks.requiredAssets.expected && hashMismatches === 0,
    available,
    hashMismatches
  });
}

async function checkLiveDependencies(report) {
  const endpoints = [
    'https://tiles.openfreemap.org/styles/positron',
    'https://api-open.data.gov.sg/v2/real-time/api/two-hr-forecast'
  ];
  const statuses = [];
  let failures = 0;
  for (const endpoint of endpoints) {
    try {
      const response = await fetchWithTimeout(endpoint);
      statuses.push(statusClass(response.status));
      if (!response.ok) failures += 1;
    } catch {
      statuses.push('network-error');
      failures += 1;
    }
  }
  Object.assign(report.checks.liveDependencies, { ok: failures === 0, failures, statusClasses: statuses });
}

async function checkBrowser(report, baseUrl, legacy) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    serviceWorkers: 'allow',
    geolocation: { longitude: 103.85, latitude: 1.30 },
    permissions: ['geolocation'],
    colorScheme: 'light'
  });
  const page = await context.newPage();
  const errorCodes = [];
  page.on('pageerror', () => errorCodes.push('PAGE_ERROR'));
  page.on('console', message => { if (message.type() === 'error') errorCodes.push('CONSOLE_ERROR'); });

  const deterministicStyle = {
    version: 8,
    name: 'Synthetic health style',
    sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e9ede7' } }]
  };
  const deterministicWeather = {
    code: 0,
    data: {
      area_metadata: [{ name: 'Marina South', label_location: { latitude: 1.28, longitude: 103.86 } }],
      items: [{ valid_period: { text: 'synthetic' }, forecasts: [{ area: 'Marina South', forecast: 'Fair' }] }]
    }
  };
  await page.route('https://tiles.openfreemap.org/styles/**', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(deterministicStyle)
  }));
  await page.route('https://api-open.data.gov.sg/**', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(deterministicWeather)
  }));
  await page.route('https://gc.zgo.at/**', route => route.fulfill({ status: 204, body: '' }));
  await page.route('https://*.goatcounter.com/**', route => route.fulfill({ status: 204, body: '' }));
  // The legacy address is checked as the app it still is: never let it hand the synthetic browser on
  // to the new address (handoff.js also stays put for automated browsers).
  if (legacy) await page.route('https://cyclingbuddysg.com/handoff.json', route => route.abort());

  try {
    const loadStarted = performance.now();
    await page.goto(baseUrl.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => typeof map !== 'undefined' && Boolean(map.getLayer('closed-marker')), null, { timeout: 20000 });
    Object.assign(report.checks.appLoad, { ok: true, durationMs: rounded(performance.now() - loadStarted) });

    const workerObservation = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) {
        return { installed: false, hadControllerAtObservationStart: false, controllerChanges: 0 };
      }
      const registration = await navigator.serviceWorker.ready;
      const hadControllerAtObservationStart = Boolean(navigator.serviceWorker.controller);
      let controllerChanges = 0;
      navigator.serviceWorker.addEventListener('controllerchange', () => { controllerChanges += 1; });
      await registration.update();
      await registration.update();
      await new Promise(resolve => setTimeout(resolve, 1500));
      return { installed: Boolean(registration.active), hadControllerAtObservationStart, controllerChanges };
    });
    const worker = {
      installed: workerObservation.installed,
      updateLoops: updateLoopCount(
        workerObservation.hadControllerAtObservationStart,
        workerObservation.controllerChanges
      )
    };
    Object.assign(report.checks.serviceWorker, { ok: worker.installed && worker.updateLoops === 0, ...worker });

    const routeStarted = performance.now();
    await page.getByRole('button', { name: 'Plan a ride' }).click();
    await page.evaluate(() => {
      handleRouteClick([103.7859, 1.4370]);
      handleRouteClick([103.9040, 1.4043]);
    });
    await page.locator('#rtDirs').waitFor({ state: 'visible', timeout: 30000 });
    Object.assign(report.checks.routing, { ok: true, durationMs: rounded(performance.now() - routeStarted) });
  } catch {
    if (!report.checks.appLoad.ok) errorCodes.push('APP_LOAD_ERROR');
    else if (!report.checks.routing.ok) errorCodes.push('ROUTING_ERROR');
  } finally {
    const uniqueCodes = [...new Set(errorCodes)].sort();
    Object.assign(report.checks.clientErrors, { ok: uniqueCodes.length === 0, count: uniqueCodes.length, codes: uniqueCodes });
    await context.close();
    await browser.close();
  }
}

const results = [];
for (const surface of surfaces) {
  const report = newReport();
  await Promise.all([checkAssets(report, surface.baseUrl), checkLiveDependencies(report),
    checkBrowser(report, surface.baseUrl, surface.name === 'legacy')]);
  results.push({ name: surface.name, url: surface.baseUrl.href, report, evaluation: evaluateHealth(report) });
}
// The top level stays one report (the first surface) so health-evaluator.mjs reads it as before; the
// evaluation covers every surface, so the legacy address failing fails the run.
const rank = { pass: 0, warning: 1, critical: 2 };
const union = key => [...new Set(results.flatMap(result => result.evaluation[key] || []))];
const worst = results.reduce((a, b) => (rank[b.evaluation.status] > rank[a.evaluation.status] ? b : a)).evaluation;
const evaluation = { ...worst, releaseFreeze: results.some(result => result.evaluation.releaseFreeze),
  reasons: union('reasons'), critical: union('critical'), warnings: union('warnings') };
const result = { ...results[0].report, evaluation,
  surfaces: results.map(({ name, url, report, evaluation: own }) => ({ name, url, checks: report.checks, evaluation: own })) };
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
if (evaluation.status !== 'pass') process.exitCode = 1;
