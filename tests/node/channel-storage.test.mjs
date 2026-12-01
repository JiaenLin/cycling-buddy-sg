// Per-channel storage keys. Production (/cycling-buddy-sg/) and preview (/cycling-buddy-sg-preview/)
// share the jiaenlin.github.io origin and therefore ONE localStorage. app.js, feedback.js and
// what-we-collect.js carry an identical two-line helper (no build step, separate pages) that leaves every production key exactly
// as it was and prefixes every preview key with 'preview:'. These tests pin that contract.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { readShellContract } from '../../scripts/verify.mjs';

const read = file => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const PREVIEW_SEGMENT = '/cycling-buddy-sg-preview/';
// Every key the first-party runtime stores today (docs/operations/RELEASE_CHANNELS.md inventory).
const PRODUCTION_KEYS = ['theme', 'wx', 'env', 'rec', 'cbsg.saved', 'cbsg.recent', 'cbsg.active',
  'cbsg.device', 'cbsg.handle', 'cbsg.fbqueue', 'cbsg.voted'];
// Every first-party page script that touches localStorage carries the helper (handoff.js: the domain
// move sender, which runs only on the old production path, where the helper leaves keys bare).
const HELPER_FILES = ['app.js', 'feedback.js', 'what-we-collect.js', 'handoff.js'];

function helperSource(file) {
  const source = read(file);
  const ns = source.match(/^const STORE_NS = .*;$/m)?.[0];
  const key = source.match(/^const storeKey = .*;$/m)?.[0];
  assert.ok(ns && key, `${file}: per-channel storage helper (STORE_NS / storeKey) missing`);
  return `${ns}\n${key}`;
}

function loadHelper(pathname, file = 'app.js') {
  return vm.runInNewContext(`${helperSource(file)}\n({ STORE_NS, storeKey })`, { location: { pathname } });
}

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  const writes = [];
  return {
    data, writes,
    getItem: k => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { writes.push(k); data.set(k, String(v)); },
    removeItem: k => { writes.push(k); data.delete(k); }
  };
}

function runSeed(pathname, initial) {
  const seed = read('app.js').match(/^if\(STORE_NS\)\{.*\}$/m)?.[0];
  assert.ok(seed, 'app.js: preview saved-places seed line missing');
  const localStorage = fakeStorage(initial);
  vm.runInNewContext(`${helperSource('app.js')}\n${seed}`, { location: { pathname }, localStorage });
  return localStorage;
}

test('app.js, feedback.js and what-we-collect.js carry the identical helper', () => {
  for (const file of HELPER_FILES) assert.equal(helperSource(file), helperSource('app.js'), file);
});

test('production keys are byte-for-byte unchanged (no migration for existing riders)', () => {
  for (const pathname of ['/cycling-buddy-sg/', '/cycling-buddy-sg/index.html', '/cycling-buddy-sg/feedback.html']) {
    const { STORE_NS, storeKey } = loadHelper(pathname);
    assert.equal(STORE_NS, '', pathname);
    for (const key of PRODUCTION_KEYS) assert.equal(storeKey(key), key, `${pathname} ${key}`);
  }
});

test('a local dev server behaves like production unless served on the preview path', () => {
  for (const pathname of ['/', '/index.html', '/feedback.html', '/cycling-buddy-sg-preview-old/', '/x/cycling-buddy-sg-previewx/']) {
    assert.equal(loadHelper(pathname).STORE_NS, '', pathname);
  }
  assert.equal(loadHelper('/cycling-buddy-sg-preview/').STORE_NS, 'preview:');
});

test('the new hosts are separate origins: bare keys on cyclingbuddysg.com and preview.cyclingbuddysg.com', () => {
  // Both new hosts serve the tree at '/', so STORE_NS is '' on each; their storage is isolated by origin.
  for (const file of HELPER_FILES) {
    const { STORE_NS, storeKey } = loadHelper('/', file);
    assert.equal(STORE_NS, '', file);
    for (const key of PRODUCTION_KEYS) assert.equal(storeKey(key), key);
  }
  const { channels, channelSignal } = JSON.parse(read('release/channels.json'));
  const origins = [channels.production.url, channels.previewCanary.url, channels.production.legacy.url].map(url => new URL(url).origin);
  assert.equal(new Set(origins).size, 3, 'production, preview and the legacy address are three origins');
  for (const url of [channels.production.url, channels.previewCanary.url]) assert.equal(new URL(url).pathname, '/');
  assert.equal(channelSignal.previewHost, new URL(channels.previewCanary.url).hostname);
  assert.equal(channelSignal.previewPath, PREVIEW_SEGMENT);
  assert.ok(read('sw.js').includes(`self.location.hostname === '${channelSignal.previewHost}'`), 'sw.js CHANNEL host signal');
  assert.ok(read('index.html').includes(`L.hostname==='${channelSignal.previewHost}'`), 'index.html preview host signal');
  assert.ok(read('metrics.js').includes(`hostname === '${channelSignal.previewHost}'`), 'metrics.js channelOf host signal');
});

test('every preview key is prefixed and can never equal a production key', () => {
  for (const file of HELPER_FILES) {
    for (const pathname of ['/cycling-buddy-sg-preview/', '/cycling-buddy-sg-preview/index.html', '/cycling-buddy-sg-preview/feedback.html']) {
      const { storeKey } = loadHelper(pathname, file);
      for (const key of PRODUCTION_KEYS) {
        assert.equal(storeKey(key), `preview:${key}`);
        assert.ok(!PRODUCTION_KEYS.includes(storeKey(key)));
      }
    }
  }
  assert.ok(PRODUCTION_KEYS.every(key => !key.startsWith('preview:')), 'production keys must not use the preview prefix');
});

test('channel detection uses the same path signal as sw.js and the index.html manifest swap', () => {
  assert.ok(helperSource('app.js').includes(`'${PREVIEW_SEGMENT}'`));
  assert.ok(read('sw.js').includes(`'${PREVIEW_SEGMENT}'`), 'sw.js CHANNEL signal changed');
  assert.ok(read('index.html').includes(`'${PREVIEW_SEGMENT}'`), 'index.html manifest-swap signal changed');
});

test('release/channels.json states the shared origin and matches the code', () => {
  // After the domain move the shared jiaenlin.github.io origin is the legacy production address (and the
  // old preview sub-path until it redirects); the rules for it are unchanged.
  const { sharedOrigin } = JSON.parse(read('release/channels.json'));
  assert.equal(sharedOrigin.origin, new URL(JSON.parse(read('release/preview.json')).legacyProductionUrl).origin);
  assert.equal(sharedOrigin.origin, new URL(JSON.parse(read('release/channels.json')).channels.production.legacy.url).origin);
  assert.equal(sharedOrigin.channelSignal, PREVIEW_SEGMENT);
  assert.equal(sharedOrigin.securityBoundary, false);
  assert.equal(sharedOrigin.localStorage.productionKeyPrefix, loadHelper('/cycling-buddy-sg/').STORE_NS);
  assert.equal(sharedOrigin.localStorage.previewKeyPrefix, loadHelper(PREVIEW_SEGMENT).STORE_NS);
});

test('first preview visit copies production saved places without touching production', () => {
  const places = JSON.stringify([{ name: 'Home', rk: 'postcode', rv: '018956' }]);
  const seeded = runSeed('/cycling-buddy-sg-preview/', { 'cbsg.saved': places });
  assert.equal(seeded.getItem('preview:cbsg.saved'), places);
  assert.equal(seeded.getItem('cbsg.saved'), places);
  assert.deepEqual(seeded.writes, ['preview:cbsg.saved']);

  const existing = runSeed('/cycling-buddy-sg-preview/', { 'cbsg.saved': places, 'preview:cbsg.saved': '[]' });
  assert.equal(existing.getItem('preview:cbsg.saved'), '[]', 'an existing (even empty) preview list is never re-seeded');
  assert.deepEqual(existing.writes, []);

  assert.deepEqual(runSeed('/cycling-buddy-sg-preview/', {}).writes, [], 'nothing to copy');
  assert.deepEqual(runSeed('/cycling-buddy-sg/', { 'cbsg.saved': places }).writes, [], 'production never seeds');
  assert.deepEqual(runSeed('/', { 'cbsg.saved': places }).writes, [], 'local dev never seeds');
});

test('every first-party storage access goes through storeKey()', () => {
  const { assets } = readShellContract();
  // The eager shell plus the hashed supplemental pages (e.g. what-we-collect.html/.js), which are
  // first-party code on the same origin even though they are cached lazily.
  const supplemental = JSON.parse(read('release/deployment-assets.json')).supplementalRuntimeAssets;
  const files = [...new Set(['sw.js', ...assets.map(asset => (asset === './' ? 'index.html' : asset)), ...supplemental])]
    .filter(file => /\.(?:js|html)$/.test(file) && !file.startsWith('vendor/'));
  for (const file of HELPER_FILES) assert.ok(files.includes(file), `${file} must be scanned`);
  // The single deliberate cross-channel access: the preview seed READS the production saved list.
  const allowed = [{ file: 'app.js', call: "localStorage.getItem('cbsg.saved'" }];
  const seen = [];
  for (const file of files) {
    const source = read(file);
    assert.doesNotMatch(source, /\bsessionStorage\b|\bindexedDB\b|document\.cookie/,
      `${file}: new storage API — route its keys/names through storeKey() and document it`);
    assert.doesNotMatch(source, /\blocalStorage\s*\[|\blocalStorage\s*\.\s*(?:clear|key)\b/,
      `${file}: bracket/clear/key() access bypasses the per-channel namespace`);
    for (const match of source.matchAll(/\blocalStorage\s*\.\s*(\w+)\s*\(\s*([^,)]*)/g)) {
      const call = `localStorage.${match[1]}(${match[2].trim()}`;
      if (allowed.some(entry => entry.file === file && entry.call === call)) { seen.push(call); continue; }
      assert.match(match[1], /^(?:getItem|setItem|removeItem)$/, `${file}: unexpected ${call}`);
      assert.match(match[2].trim(), /^storeKey\(/, `${file}: ${call}) must use storeKey()`);
    }
  }
  assert.equal(seen.length, 1, 'the preview seed must remain the only raw production-key read');
});
