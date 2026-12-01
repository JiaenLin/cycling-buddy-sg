// Feedback Worker (worker/index.mjs) — offline tests. The handler is imported directly and given a
// D1-shaped adapter over node:sqlite, so the real schema.sql/migration SQL and the Worker's real
// queries run against SQLite (D1's engine) with no network, Cloudflare account or wrangler.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import worker, { ALLOWED_ORIGINS, clientNetwork, LIMITS, RATE_LIMITS, sameSecret } from '../../worker/index.mjs';

const read = file => fs.readFileSync(new URL(`../../worker/${file}`, import.meta.url), 'utf8');
const SCHEMA = read('schema.sql');
const MIGRATION = read('migrations/0001_rate_limit.sql');
const ORIGIN = 'https://jiaenlin.github.io';
const ADMIN_KEY = 'test-admin-key-5f1c0e9a7b3d4e2f8a6c1b0d9e7f3a2c';
const T0 = Date.UTC(2026, 11, 1, 2, 10, 0);          // 02:10 UTC: 50 min left in the hourly window
const HOUR = 3_600_000, DAY = 86_400_000;
const PATH = {
  kind: 'path', note: 'New canal connector, not on the map yet', rating: 4,
  contributor: 'KallangRider', appVersion: 'cbsg-v49',
  geometry: { type: 'LineString', coordinates: [[103.85, 1.3], [103.86, 1.31]] },
};
const DEVICE = '3f2b8c1e-9d4a-4e7b-a1c2-5d6e7f8a9b0c';

// Minimal D1 adapter: prepare().bind().first()/all()/run() with D1's result shapes.
function d1(db) {
  const plain = row => (row ? { ...row } : null);
  const statement = (sql, args = []) => ({
    bind: (...values) => statement(sql, values),
    first: async column => { const row = plain(db.prepare(sql).get(...args)); return row && column ? row[column] : row; },
    all: async () => ({ success: true, results: db.prepare(sql).all(...args).map(plain), meta: {} }),
    run: async () => ({ success: true, meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { prepare: sql => statement(sql) };
}

function setup(overrides = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(SCHEMA);
  return { db, env: { DB: d1(db), ADMIN_KEY, ...overrides } };
}

// Sends the site's Origin by default, like the feedback page; pass origin: null to act like curl.
async function call(env, path, { method = 'GET', body, ip = '203.0.113.7', origin = ORIGIN, headers = {} } = {}) {
  const init = { method, headers: { 'cf-connecting-ip': ip, ...(origin ? { origin } : {}), ...headers } };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
    if (!('content-type' in init.headers)) init.headers['content-type'] = 'application/json';
  }
  const response = await worker.fetch(new Request(`https://cbsg-feedback.test${path}`, init), env);
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
}

const submit = (env, body = PATH, ip) => call(env, '/api/feedback', { method: 'POST', body, ip });
const asAdmin = (env, path, options = {}) => call(env, path, { ...options, headers: { authorization: `Bearer ${ADMIN_KEY}`, ...options.headers } });
const count = (db, sql) => db.prepare(sql).get().n;
const insertApproved = (db, id, status = 'approved') => db.prepare(
  "INSERT INTO feedback (id,created_at,kind,geometry,note,status) VALUES (?,?,'comment',NULL,'seed',?)"
).run(id, T0, status);

test('schema.sql and migration 0001 build the same rate_limit table, and both are re-runnable', () => {
  const columns = db => db.prepare("SELECT name, type, \"notnull\", pk FROM pragma_table_info('rate_limit') ORDER BY cid")
    .all().map(row => ({ ...row }));
  const fresh = new DatabaseSync(':memory:');
  fresh.exec(SCHEMA); fresh.exec(MIGRATION); fresh.exec(SCHEMA);
  const upgraded = new DatabaseSync(':memory:');
  upgraded.exec(MIGRATION); upgraded.exec(MIGRATION);
  assert.deepEqual(columns(fresh).map(column => column.name), ['bucket', 'expires_at', 'count']);
  assert.deepEqual(columns(upgraded), columns(fresh));
  for (const rule of Object.values(RATE_LIMITS)) {
    assert.equal(DAY / 1000 % rule.windowSec, 0, `${rule.scope}: window must divide a day (daily hash re-key)`);
  }
});

test('a valid path is stored pending with normalised geometry and stays out of the public feed', async () => {
  const { db, env } = setup();
  const geometry = { type: 'LineString', coordinates: [[103.8500004, 1.3], [103.86, 1.31]], properties: { injected: 'x'.repeat(50) } };
  const response = await submit(env, { ...PATH, id: 'client-chosen-id', geometry, note: `  ${'x'.repeat(LIMITS.maxNote)}\u0007 ` });
  assert.equal(response.status, 201);
  assert.equal(response.body.status, 'pending');
  assert.equal(response.headers.get('access-control-allow-origin'), ORIGIN);
  const row = db.prepare('SELECT * FROM feedback').get();
  assert.notEqual(row.id, 'client-chosen-id');
  assert.equal(row.id, response.body.id);
  assert.equal(row.status, 'pending');
  assert.equal(row.note.length, LIMITS.maxNote);                   // trimmed, control character stripped
  assert.deepEqual(JSON.parse(row.geometry), { type: 'LineString', coordinates: [[103.85, 1.3], [103.86, 1.31]] });
  assert.equal(row.contributor, 'KallangRider');
  assert.equal(row.app_version, 'cbsg-v49');
  assert.deepEqual((await call(env, '/api/feedback')).body.items, []);

  const pin = await submit(env, { kind: 'pin', note: 'Hazard', geometry: { type: 'Point', coordinates: [103.9, 1.35] }, appVersion: '<script>' });
  assert.equal(pin.status, 201);
  const comment = await submit(env, { kind: 'comment', note: 'Love it', geometry: { type: 'Point', coordinates: [0, 0] }, contributor: '' });
  assert.equal(comment.status, 201);
  const rows = db.prepare('SELECT kind, geometry, app_version, contributor FROM feedback WHERE kind != ? ORDER BY kind').all('path');
  assert.deepEqual(rows.map(r => ({ ...r })), [
    { kind: 'comment', geometry: null, app_version: '', contributor: null },
    { kind: 'pin', geometry: '{"type":"Point","coordinates":[103.9,1.35]}', app_version: '', contributor: null },
  ]);
});

test('invalid submissions are rejected with a reason and cost no D1 writes', async () => {
  const { db, env } = setup();
  const pin = coordinates => ({ kind: 'pin', note: 'x', geometry: { type: 'Point', coordinates } });
  const cases = [
    ['unknown kind', { ...PATH, kind: 'polygon' }, 400, 'bad_kind'],
    ['blank note', { ...PATH, note: '   ' }, 400, 'note_required'],
    ['non-string note', { ...PATH, note: { text: 'x' } }, 400, 'note_required'],
    ['note over the limit', { ...PATH, note: 'x'.repeat(LIMITS.maxNote + 1) }, 400, 'note_too_long'],
    ['path without geometry', { ...PATH, geometry: null }, 400, 'bad_geometry'],
    ['path with one point', { ...PATH, geometry: { type: 'LineString', coordinates: [[103.85, 1.3]] } }, 400, 'bad_geometry'],
    ['path over the vertex cap', { ...PATH, geometry: { type: 'LineString', coordinates: Array.from({ length: LIMITS.maxVertices + 1 }, (_, i) => [103.8 + i * 1e-4, 1.3]) } }, 400, 'geometry_too_large'],
    ['pin sent as a polygon', { kind: 'pin', note: 'x', geometry: { type: 'Polygon', coordinates: [] } }, 400, 'bad_geometry'],
    ['pin outside Singapore', pin([100.5, 13.75]), 400, 'outside_singapore'],
    ['latitude/longitude swapped', pin([1.3, 103.85]), 400, 'outside_singapore'],
    ['string coordinate', pin(['103.85', 1.3]), 400, 'bad_geometry'],
    ['three-dimensional coordinate', pin([103.85, 1.3, 12]), 400, 'bad_geometry'],
    ['infinite coordinate', '{"kind":"pin","note":"x","geometry":{"type":"Point","coordinates":[1e999,1.3]}}', 400, 'bad_geometry'],
    ['non-string contributor', { ...PATH, contributor: ['a'] }, 400, 'bad_contributor'],
    ['JSON array body', [], 400, 'bad_json'],
    ['malformed JSON', '{"kind":', 400, 'bad_json'],
    ['oversized body', { ...PATH, padding: 'x'.repeat(LIMITS.maxBodyBytes) }, 413, 'too_large'],
  ];
  for (const [name, body, status, error] of cases) {
    const response = await submit(env, body);
    assert.equal(response.status, status, name);
    assert.equal(response.body.error, error, name);
    assert.equal(typeof response.body.message, 'string', `${name}: friendly message`);
  }
  const form = await call(env, '/api/feedback', { method: 'POST', body: 'kind=comment&note=x', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  assert.equal(form.status, 415);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM feedback'), 0);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM rate_limit'), 0);
});

test('submissions are rate-limited per network with a friendly 429 and Retry-After', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const { db, env } = setup();
  const { limit } = RATE_LIMITS.submitPerNetwork;
  for (let i = 0; i < limit; i += 1) assert.equal((await submit(env)).status, 201);
  const limited = await submit(env);
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error, 'rate_limited');
  assert.equal(limited.body.message, 'Too many submissions from your network right now. Please try again in about 50 minutes.');
  assert.equal(limited.body.retryAfter, 3000);
  assert.equal(limited.headers.get('retry-after'), '3000');
  assert.equal(limited.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM feedback'), limit);
  assert.equal(count(db, "SELECT count AS n FROM rate_limit WHERE bucket LIKE 'submit:%'"), limit, 'a refused request writes nothing');

  assert.equal((await submit(env, PATH, '198.51.100.20')).status, 201, 'another network is unaffected');
  t.mock.timers.setTime(T0 + 50 * 60_000);                       // the next hourly window
  assert.equal((await submit(env)).status, 201);
});

test('rate-limit buckets hold a truncated keyed hash, never the IP, and re-key every UTC day', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const { db, env } = setup();
  await submit(env, PATH, '203.0.113.7');
  await submit(env, PATH, '2001:db8:abcd:12::1');
  t.mock.timers.setTime(T0 + DAY);
  await submit(env, PATH, '203.0.113.7');
  const rows = db.prepare('SELECT * FROM rate_limit').all();
  const dump = JSON.stringify(rows);
  for (const fragment of ['203.0.113', '2001:db8', 'abcd:12']) assert.ok(!dump.includes(fragment), `stored ${fragment}`);
  const perNetwork = rows.map(row => row.bucket).filter(bucket => bucket.startsWith('submit:'));
  assert.equal(perNetwork.length, 3, 'same IP on the next day gets an unlinkable bucket');
  for (const bucket of perNetwork) assert.match(bucket, /^submit:[0-9a-f]{16}$/);
  assert.equal(new Set(perNetwork).size, 3);
});

test('IPv6 clients are grouped by /64 so rotating the interface id does not reset the limit', async () => {
  assert.equal(clientNetwork('2001:db8:abcd:12::1'), '2001:db8:abcd:12::/64');
  assert.equal(clientNetwork('2001:DB8:ABCD:0012:ffff:1:2:3'), '2001:db8:abcd:12::/64');
  assert.equal(clientNetwork('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(clientNetwork('::ffff:198.51.100.4'), '198.51.100.4');
  assert.equal(clientNetwork('198.51.100.4'), '198.51.100.4');
  assert.equal(clientNetwork(null), 'unknown');

  const { env } = setup();
  const { limit } = RATE_LIMITS.submitPerNetwork;
  for (let i = 0; i < limit; i += 1) assert.equal((await submit(env, PATH, `2001:db8:abcd:12::${(i + 1).toString(16)}`)).status, 201);
  assert.equal((await submit(env, PATH, '2001:db8:abcd:12:9999::1')).status, 429);
  assert.equal((await submit(env, PATH, '2001:db8:abcd:13::1')).status, 201);
});

test('a global daily cap stops a distributed flood from filling the moderation queue', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const { db, env } = setup();
  const { limit } = RATE_LIMITS.submitGlobal;
  for (let i = 0; i < limit; i += 1) {
    assert.equal((await submit(env, PATH, `198.51.${Math.floor(i / 250)}.${i % 250}`)).status, 201);
  }
  const limited = await submit(env, PATH, '192.0.2.200');
  assert.equal(limited.status, 429);
  assert.equal(limited.body.message, "We've had a lot of submissions today. Please try again in about 22 hours.");
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM feedback'), limit);
});

test('rate limiting fails closed without a secret, and RATE_LIMIT_SALT alone is enough', async t => {
  t.mock.method(console, 'error', () => {});
  const missing = setup({ ADMIN_KEY: undefined });
  const response = await submit(missing.env);
  assert.equal(response.status, 503);
  assert.equal(response.body.error, 'not_configured');
  assert.equal(count(missing.db, 'SELECT COUNT(*) AS n FROM feedback'), 0);
  const vote = await call(missing.env, '/api/feedback/abc/vote', { method: 'POST', body: { device: DEVICE } });
  assert.equal(vote.status, 503);

  const salted = setup({ ADMIN_KEY: undefined, RATE_LIMIT_SALT: 'independent-salt-value' });
  assert.equal((await submit(salted.env)).status, 201);
});

test('votes are validated, deduplicated per device and rate-limited', async () => {
  const { db, env } = setup();
  insertApproved(db, 'approved-1');
  insertApproved(db, 'pending-1', 'pending');
  const vote = (id, body, ip) => call(env, `/api/feedback/${id}/vote`, { method: 'POST', body, ip });
  assert.equal((await vote('approved-1', { device: DEVICE })).status, 200);
  assert.equal((await vote('approved-1', { device: DEVICE })).status, 200);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM vote'), 1, 'one vote per device');
  assert.equal((await vote('pending-1', { device: DEVICE })).status, 404, 'only approved items take votes');
  assert.equal((await vote('missing', { device: DEVICE })).status, 404);
  assert.equal((await vote('bad$id', { device: DEVICE })).status, 404);
  assert.equal((await vote('approved-1', { device: 'x' })).status, 400);
  assert.equal((await vote('approved-1', { device: 'y'.repeat(65) })).status, 400);
  assert.equal((await vote('approved-1', { device: DEVICE, pad: 'x'.repeat(LIMITS.maxVoteBodyBytes) })).status, 413);

  const { limit } = RATE_LIMITS.votePerNetwork;
  for (let i = 0; i < limit; i += 1) {
    assert.equal((await vote('approved-1', { device: `device-${String(i).padStart(4, '0')}` }, '192.0.2.9')).status, 200);
  }
  const limited = await vote('approved-1', { device: 'device-overflow' }, '192.0.2.9');
  assert.equal(limited.status, 429);
  assert.match(limited.body.message, /^Too many votes from your network right now\./);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM vote WHERE device = 'device-overflow'"), 0);
});

test('an admin key in the URL is refused, even when it is correct', async () => {
  const { env } = setup();
  for (const response of [
    await call(env, `/api/admin/feedback?key=${ADMIN_KEY}`),
    await asAdmin(env, `/api/admin/feedback?key=${ADMIN_KEY}`),
    await call(env, '/api/admin/feedback/abc?key=x', { method: 'POST', body: { action: 'delete' } }),
  ]) {
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'key_in_url');
    assert.match(response.body.message, /Authorization: Bearer/);
    assert.match(response.body.message, /rotate/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});

test('admin endpoints require the exact bearer token', async () => {
  const { db, env } = setup();
  insertApproved(db, 'approved-1');
  for (const authorization of [undefined, 'Bearer wrong', `Bearer ${ADMIN_KEY.slice(0, -1)}`, `Bearer ${ADMIN_KEY}x`, `Basic ${ADMIN_KEY}`, ADMIN_KEY, 'Bearer ']) {
    const response = await call(env, '/api/admin/feedback', { headers: authorization ? { authorization } : {} });
    assert.equal(response.status, 401, String(authorization));
    assert.equal(response.headers.get('www-authenticate'), 'Bearer realm="cbsg-admin"');
  }
  const unset = setup({ ADMIN_KEY: undefined });
  assert.equal((await call(unset.env, '/api/admin/feedback', { headers: { authorization: 'Bearer undefined' } })).status, 401);

  const listed = await asAdmin(env, '/api/admin/feedback');
  assert.equal(listed.status, 200);
  assert.equal(listed.headers.get('cache-control'), 'no-store');
  assert.equal(listed.body.items[0].id, 'approved-1');
  assert.equal((await call(env, '/api/admin/feedback', { headers: { authorization: `bearer   ${ADMIN_KEY}  ` } })).status, 200);
});

test('moderation: approve publishes, reject hides, delete removes the item and its votes', async () => {
  const { db, env } = setup();
  const { id } = (await submit(env)).body;
  const pending = (await asAdmin(env, '/api/admin/feedback')).body.items[0];
  assert.equal(pending.status, 'pending');
  assert.equal(pending.votes, 0);

  const moderate = action => asAdmin(env, `/api/admin/feedback/${id}`, { method: 'POST', body: { action } });
  assert.equal((await moderate('approve')).status, 200);
  const [item] = (await call(env, '/api/feedback')).body.items;
  assert.deepEqual(Object.keys(item).sort(), ['contributor', 'createdAt', 'geometry', 'id', 'kind', 'note', 'rating']);
  assert.deepEqual(item.geometry, PATH.geometry);
  assert.equal((await call(env, `/api/feedback/${id}/vote`, { method: 'POST', body: { device: DEVICE } })).status, 200);
  assert.equal((await asAdmin(env, '/api/admin/feedback')).body.items[0].votes, 1);

  assert.equal((await moderate('reject')).status, 200);
  assert.deepEqual((await call(env, '/api/feedback')).body.items, []);
  assert.equal((await moderate('publish')).status, 400);
  assert.equal((await moderate('delete')).status, 200);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM feedback'), 0);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM vote'), 0);
});

const preflight = (env, path, origin) => worker.fetch(new Request(`https://cbsg-feedback.test${path}`, {
  method: 'OPTIONS',
  headers: { ...(origin ? { origin } : {}), 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' },
}), env);

test('CORS allowlist is exactly the three site origins', () => {
  assert.deepEqual([...ALLOWED_ORIGINS], ['https://jiaenlin.github.io', 'https://cyclingbuddysg.com', 'https://preview.cyclingbuddysg.com']);
  assert.ok(ALLOWED_ORIGINS.every(origin => /^https:\/\/[a-z0-9.-]+$/.test(origin)), 'https, exact host, no wildcard, path or port');
});

test('each allowed origin gets its own origin echoed on preflight, feed and submission', async () => {
  const { env } = setup();
  for (const origin of ALLOWED_ORIGINS) {
    const options = await preflight(env, '/api/feedback', origin);
    assert.equal(options.status, 204, origin);
    assert.equal(options.headers.get('access-control-allow-origin'), origin);
    assert.equal(options.headers.get('access-control-allow-headers'), 'content-type', 'never authorization');
    assert.match(options.headers.get('vary'), /Origin/);
    const feed = await call(env, '/api/feedback', { origin });
    assert.equal(feed.status, 200);
    assert.equal(feed.headers.get('access-control-allow-origin'), origin);
    const sent = await call(env, '/api/feedback', { method: 'POST', body: PATH, origin });
    assert.equal(sent.status, 201);
    assert.equal(sent.headers.get('access-control-allow-origin'), origin);
  }
});

test('other browser origins are refused with 403 before any D1 access; curl (no Origin) still works', async () => {
  const { db, env } = setup({ ALLOW_ORIGIN: '*' });                // a stale legacy var must not widen the list
  const rejected = [
    'https://evil.example', 'https://cyclingbuddysg.com.evil.example', 'https://evilcyclingbuddysg.com',
    'https://www.cyclingbuddysg.com', 'https://staging.cyclingbuddysg.com', 'http://cyclingbuddysg.com',
    'https://cyclingbuddysg.com:8443', 'https://jiaenlin.github.io.evil.example', 'https://JIAENLIN.github.io',
    'http://localhost:4173', 'http://127.0.0.1:4173', 'null',
  ];
  for (const origin of rejected) {
    const options = await preflight(env, '/api/feedback', origin);
    assert.equal(options.status, 403, origin);
    assert.equal(options.headers.get('access-control-allow-origin'), null, origin);
    for (const response of [
      await call(env, '/api/feedback', { origin }),
      await call(env, '/api/feedback', { method: 'POST', body: PATH, origin }),
      await call(env, `/api/feedback/x/vote`, { method: 'POST', body: { device: DEVICE }, origin }),
    ]) {
      assert.equal(response.status, 403, origin);
      assert.equal(response.body.error, 'origin_not_allowed');
      assert.equal(response.headers.get('access-control-allow-origin'), null);
    }
  }
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM feedback'), 0);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM rate_limit'), 0);

  const curl = await call(env, '/api/feedback', { method: 'POST', body: PATH, origin: null });
  assert.equal(curl.status, 201);
  assert.equal(curl.headers.get('access-control-allow-origin'), null);
  assert.equal((await preflight(env, '/api/feedback', null)).headers.get('access-control-allow-origin'), null);
});

test('the cron trigger purges only expired rate-limit counters', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const { db, env } = setup();
  const insert = db.prepare('INSERT INTO rate_limit (bucket, expires_at, count) VALUES (?, ?, 1)');
  insert.run('submit:old', T0 - HOUR);
  insert.run('submit:edge', T0);
  insert.run('submit:live', T0 + 1);
  const pending = [];
  await worker.scheduled({ cron: '17 * * * *', scheduledTime: T0 }, env, { waitUntil: promise => pending.push(promise) });
  await Promise.all(pending);
  assert.deepEqual(db.prepare('SELECT bucket FROM rate_limit').all().map(row => row.bucket), ['submit:live']);
});

test('an unexpected database failure returns a generic 500 without internal detail', async t => {
  t.mock.method(console, 'error', () => {});
  const env = { ADMIN_KEY, DB: { prepare() { throw new Error('D1_ERROR: secret internals'); } } };
  const response = await call(env, '/api/feedback');
  assert.equal(response.status, 500);
  assert.deepEqual(response.body, { error: 'server error' });
});

test('sameSecret compares exactly, including length', async () => {
  assert.equal(await sameSecret('abc', 'abc'), true);
  assert.equal(await sameSecret('abc', 'abd'), false);
  assert.equal(await sameSecret('abc', 'abcd'), false);
  assert.equal(await sameSecret('', 'abc'), false);
});
