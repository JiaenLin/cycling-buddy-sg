// Cycling Buddy SG — feedback Worker (Cloudflare Workers + D1)
//
// A tiny, owned backend for Phase 1 community feedback. It receives drawn paths / dropped pins /
// comments, serves the moderation-approved ones as a public feed, and records per-device thumbs-up
// whose counts only the owner sees. Deploy: see worker/README.md. Threat model:
// docs/security/THREAT_MODEL.md ("Community feedback Worker").
//
// Endpoints (JSON):
//   POST /api/feedback            {kind,geometry?,note,rating?,contributor?,appVersion} -> 201 {id}
//   GET  /api/feedback            -> {items:[{id,kind,geometry,note,rating,contributor,createdAt}]}   (approved only)
//   POST /api/feedback/:id/vote   {device} -> {ok}                                                     (deduped per device)
//   GET  /api/admin/feedback                 -> all rows incl. status + vote counts (owner)
//   POST /api/admin/feedback/:id  {action:'approve'|'reject'|'delete'} -> {ok}
// Admin requests authenticate with `Authorization: Bearer <ADMIN_KEY>`. A `?key=` query parameter is
// refused (URLs end up in logs, shell history and referrers).
//
// Abuse controls: request-size cap; strict schema (Singapore-bounded geometry, note/handle limits);
// per-network and global fixed-window rate limits counted in D1 under a salted, truncated, daily-
// rotating HMAC of the client IP (never the IP itself); moderation before anything is public.
//
// CORS: an exact-match allowlist of the site origins (ALLOWED_ORIGINS below). A browser request from
// any other origin is refused with 403 before touching D1; requests without an Origin header (curl,
// scripts) are served without CORS headers. CORS is not authentication: the rate limits still apply.
//
// Config (wrangler.toml / secrets): DB (D1 binding), ADMIN_KEY (secret), RATE_LIMIT_SALT (optional
// secret; when unset the rate-limit hash is keyed with ADMIN_KEY).

// Exact matches only, no wildcards. Changing this list is a reviewed code change plus a Worker deploy.
export const ALLOWED_ORIGINS = Object.freeze([
  'https://jiaenlin.github.io',            // GitHub Pages: production and the /cycling-buddy-sg-preview/ channel
  'https://cyclingbuddysg.com',            // production
  'https://preview.cyclingbuddysg.com',    // preview
]);

export const LIMITS = Object.freeze({
  maxBodyBytes: 32 * 1024,       // a 400-vertex path + 2000-char note is well under 20 KiB
  maxVoteBodyBytes: 1024,
  maxNote: 2000,
  maxContributor: 40,
  maxVertices: 400,
  feedLimit: 100,
});

// Singapore guard box [minLng, minLat, maxLng, maxLat] — the same box scripts/verify.mjs uses.
export const SG_BOUNDS = Object.freeze([103.5, 1.1, 104.2, 1.6]);

// Fixed windows aligned to the epoch. Per-network windows must divide a day, because the IP hash is
// re-keyed every UTC day (see networkBucket) and a window must never straddle two keys.
export const RATE_LIMITS = Object.freeze({
  submitPerNetwork: Object.freeze({ scope: 'submit', limit: 10, windowSec: 3600 }),
  submitGlobal: Object.freeze({ scope: 'submit-all', limit: 300, windowSec: 86400, global: true }),
  votePerNetwork: Object.freeze({ scope: 'vote', limit: 60, windowSec: 3600 }),
});

const DAY_MS = 86_400_000;
const ID_RE = /^[A-Za-z0-9-]{1,64}$/;          // server ids are crypto.randomUUID()
const DEVICE_RE = /^[A-Za-z0-9-]{8,64}$/;      // client device token is a uuid (or its fallback)
const APP_VERSION_RE = /^[A-Za-z0-9._-]{1,32}$/;

// `origin` is an allowlisted request origin, or null (no Origin header): then no allow-origin is sent.
const cors = origin => ({
  ...(origin ? { 'access-control-allow-origin': origin } : {}),
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  // Deliberately NOT `authorization`: the admin API is for curl/scripts, never a browser page.
  'access-control-allow-headers': 'content-type',
  vary: 'Origin',
});
const json = (obj, status, origin, extra) => new Response(JSON.stringify(obj), {
  status: status || 200,
  headers: { 'content-type': 'application/json', ...cors(origin), ...extra },
});
const fail = (status, error, message) => ({ status, body: { error, message } });

// ---------- request body ----------
// Reads at most maxBytes from the stream (a missing/lying content-length cannot force a big buffer).
async function readCapped(request, maxBytes) {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

async function readJsonObject(request, maxBytes) {
  const type = (request.headers.get('content-type') || '').toLowerCase();
  if (!type.startsWith('application/json')) return fail(415, 'unsupported_media_type', 'Send JSON with content-type: application/json.');
  const tooLarge = fail(413, 'too_large', 'That feedback is too large to send. Shorten the note or the drawn path.');
  if (Number(request.headers.get('content-length')) > maxBytes) return tooLarge;
  const bytes = await readCapped(request, maxBytes);
  if (!bytes) return tooLarge;
  let value;
  try { value = JSON.parse(new TextDecoder().decode(bytes)); } catch { value = undefined; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(400, 'bad_json', 'The request body must be a JSON object.');
  return { value };
}

// ---------- validation ----------
// Strip control characters (keep newline/tab), normalise line endings, trim.
function cleanText(value) {
  return value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

function position(value) {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [lng, lat] = value;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  if (lng < SG_BOUNDS[0] || lng > SG_BOUNDS[2] || lat < SG_BOUNDS[1] || lat > SG_BOUNDS[3]) return 'outside';
  return [Math.round(lng * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6];   // ~0.1 m; matches the client
}

// Returns a normalised {type, coordinates} (nothing else from the client is stored) or an error.
function validGeometry(kind, geometry) {
  const wanted = kind === 'pin' ? 'Point' : 'LineString';
  if (!geometry || typeof geometry !== 'object' || geometry.type !== wanted) {
    return fail(400, 'bad_geometry', kind === 'pin' ? 'Drop a pin on the map.' : 'Draw a path with at least two points.');
  }
  const raw = wanted === 'Point' ? [geometry.coordinates] : geometry.coordinates;
  if (!Array.isArray(raw) || (wanted === 'LineString' && raw.length < 2)) return fail(400, 'bad_geometry', 'Draw a path with at least two points.');
  if (raw.length > LIMITS.maxVertices) return fail(400, 'geometry_too_large', `Keep the path under ${LIMITS.maxVertices} points.`);
  const coordinates = [];
  for (const item of raw) {
    const p = position(item);
    if (p === 'outside') return fail(400, 'outside_singapore', 'That location is outside Singapore. Please draw within Singapore.');
    if (!p) return fail(400, 'bad_geometry', 'The drawing has an invalid coordinate.');
    coordinates.push(p);
  }
  return { geometry: { type: wanted, coordinates: wanted === 'Point' ? coordinates[0] : coordinates } };
}

export function validateSubmission(b) {
  if (b.kind !== 'path' && b.kind !== 'pin' && b.kind !== 'comment') return fail(400, 'bad_kind', 'Choose a path, a pin or a comment.');
  if (typeof b.note !== 'string') return fail(400, 'note_required', 'Add a short note.');
  const note = cleanText(b.note);
  if (!note) return fail(400, 'note_required', 'Add a short note.');
  if (note.length > LIMITS.maxNote) return fail(400, 'note_too_long', `Keep the note under ${LIMITS.maxNote} characters.`);
  let geometry = null;
  if (b.kind !== 'comment') {
    const checked = validGeometry(b.kind, b.geometry);
    if (checked.status) return checked;
    geometry = checked.geometry;
  }
  if (b.contributor != null && typeof b.contributor !== 'string') return fail(400, 'bad_contributor', 'The name to credit must be text.');
  const contributor = b.contributor ? cleanText(b.contributor).replace(/\s+/g, ' ').slice(0, LIMITS.maxContributor) || null : null;
  const rating = Number.isInteger(b.rating) && b.rating >= 1 && b.rating <= 5 ? b.rating : null;
  const appVersion = typeof b.appVersion === 'string' && APP_VERSION_RE.test(b.appVersion) ? b.appVersion : '';
  return { value: { kind: b.kind, geometry, note, rating, contributor, appVersion } };
}

// ---------- crypto helpers ----------
const enc = new TextEncoder();
const hex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

// Constant-time comparison: compare fixed-length SHA-256 digests so neither content nor length leaks.
export async function sameSecret(given, expected) {
  const [a, b] = await Promise.all([given, expected].map(s => crypto.subtle.digest('SHA-256', enc.encode(s))));
  const x = new Uint8Array(a), y = new Uint8Array(b);
  if (typeof crypto.subtle.timingSafeEqual === 'function') return crypto.subtle.timingSafeEqual(x, y); // Workers runtime
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

function bearerToken(request) {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') || '');
  return match ? match[1].trim() : '';
}

// ---------- rate limiting (D1 fixed window) ----------
// The client's network: a whole IPv4 address, or the /64 prefix of an IPv6 address (one subscriber
// normally controls a whole /64, so per-address limits would be trivial to rotate around).
export function clientNetwork(raw) {
  const ip = String(raw || '').trim().toLowerCase();
  if (!ip) return 'unknown';
  if (!ip.includes(':')) return ip;
  const mapped = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (mapped) return mapped[1];                                  // ::ffff:a.b.c.d
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${groups.slice(0, 4).map(g => (parseInt(g, 16) || 0).toString(16)).join(':')}::/64`;
}

// Bucket id: scope + first 64 bits of HMAC-SHA256(secret, scope|UTC day|network). The raw IP is never
// stored or logged, and the daily re-key means the same network cannot be linked across days.
async function networkBucket(secret, rule, request, now) {
  const day = Math.floor(now / DAY_MS);
  const network = clientNetwork(request.headers.get('cf-connecting-ip'));
  const digest = await hmacHex(secret, `cbsg-rate-limit-v1|${rule.scope}|${day}|${network}`);
  return `${rule.scope}:${digest.slice(0, 16)}`;
}

// One atomic statement: start/reset the window, or count one more request while under the limit.
// When the limit is reached the WHERE clause makes it a no-op that returns no row, so a client that
// keeps hammering a closed window costs no D1 writes.
const TAKE_SQL = `INSERT INTO rate_limit (bucket, expires_at, count) VALUES (?1, ?2, 1)
ON CONFLICT(bucket) DO UPDATE SET
  count = CASE WHEN rate_limit.expires_at <= ?3 THEN 1 ELSE rate_limit.count + 1 END,
  expires_at = CASE WHEN rate_limit.expires_at <= ?3 THEN excluded.expires_at ELSE rate_limit.expires_at END
WHERE rate_limit.expires_at <= ?3 OR rate_limit.count < ?4
RETURNING count`;

async function take(env, bucket, rule, now) {
  const windowMs = rule.windowSec * 1000;
  const windowEnd = (Math.floor(now / windowMs) + 1) * windowMs;
  const row = await env.DB.prepare(TAKE_SQL).bind(bucket, windowEnd, now, rule.limit).first();
  return row ? null : Math.max(1, Math.ceil((windowEnd - now) / 1000));
}

function waitText(seconds) {
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `about ${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.ceil(minutes / 60);
  return `about ${hours} hour${hours === 1 ? '' : 's'}`;
}

// Returns a 429/503 Response when the request must stop, or null to proceed.
async function enforce(env, request, rules, now, origin, noun) {
  const secret = env.RATE_LIMIT_SALT || env.ADMIN_KEY;
  if (!secret) {
    // Without a secret the IP hash would be a brute-forceable plain hash; fail closed instead.
    console.error('rate limiting is not configured: set ADMIN_KEY or RATE_LIMIT_SALT');
    return json({ error: 'not_configured', message: 'The feedback service is not ready yet. Please try again later.' }, 503, origin);
  }
  for (const rule of rules) {
    const bucket = rule.global ? `${rule.scope}:all` : await networkBucket(secret, rule, request, now);
    const retryAfter = await take(env, bucket, rule, now);
    if (retryAfter) {
      const message = rule.global
        ? `We've had a lot of ${noun} today. Please try again in ${waitText(retryAfter)}.`
        : `Too many ${noun} from your network right now. Please try again in ${waitText(retryAfter)}.`;
      return json({ error: 'rate_limited', message, retryAfter }, 429, origin, { 'retry-after': String(retryAfter) });
    }
  }
  return null;
}

// Expired counters carry no value; the cron trigger removes them (see wrangler.toml [triggers]).
export async function purgeExpired(env, now = Date.now()) {
  return env.DB.prepare('DELETE FROM rate_limit WHERE expires_at <= ?').bind(now).run();
}

// ---------- handlers ----------
async function submitFeedback(request, env, origin, now) {
  const body = await readJsonObject(request, LIMITS.maxBodyBytes);
  if (body.status) return json(body.body, body.status, origin);
  const checked = validateSubmission(body.value);
  if (checked.status) return json(checked.body, checked.status, origin);
  const limited = await enforce(env, request, [RATE_LIMITS.submitPerNetwork, RATE_LIMITS.submitGlobal], now, origin, 'submissions');
  if (limited) return limited;
  const f = checked.value, id = crypto.randomUUID();
  await env.DB.prepare(
    'INSERT INTO feedback (id,created_at,kind,geometry,note,rating,contributor,app_version,status) VALUES (?,?,?,?,?,?,?,?,?)'
  ).bind(id, now, f.kind, f.geometry ? JSON.stringify(f.geometry) : null, f.note, f.rating, f.contributor, f.appVersion, 'pending').run();
  return json({ id, ok: true, status: 'pending' }, 201, origin);
}

async function vote(request, env, origin, now, id) {
  if (!ID_RE.test(id || '')) return json({ error: 'not_found' }, 404, origin);
  const body = await readJsonObject(request, LIMITS.maxVoteBodyBytes);
  if (body.status) return json(body.body, body.status, origin);
  const device = typeof body.value.device === 'string' && DEVICE_RE.test(body.value.device) ? body.value.device : '';
  if (!device) return json({ error: 'no_device', message: 'Missing device token.' }, 400, origin);
  const limited = await enforce(env, request, [RATE_LIMITS.votePerNetwork], now, origin, 'votes');
  if (limited) return limited;
  const exists = await env.DB.prepare("SELECT 1 AS found FROM feedback WHERE id=? AND status='approved'").bind(id).first();
  if (!exists) return json({ error: 'not_found' }, 404, origin);
  await env.DB.prepare('INSERT OR IGNORE INTO vote (feedback_id,device,created_at) VALUES (?,?,?)').bind(id, device, now).run();
  return json({ ok: true }, 200, origin);
}

async function admin(request, env, origin, url, parts) {
  const noStore = { 'cache-control': 'no-store' };
  if (url.searchParams.has('key')) {
    return json({
      error: 'key_in_url',
      message: 'Send the admin key in an "Authorization: Bearer <key>" header, never in the URL. '
        + 'A key that has appeared in a URL may be in logs or shell history: rotate it with `wrangler secret put ADMIN_KEY`.',
    }, 400, origin, noStore);
  }
  const token = bearerToken(request);
  if (!env.ADMIN_KEY || !token || !(await sameSecret(token, env.ADMIN_KEY))) {
    return json({ error: 'unauthorized' }, 401, origin, { ...noStore, 'www-authenticate': 'Bearer realm="cbsg-admin"' });
  }
  if (parts[2] !== 'feedback') return json({ error: 'not_found' }, 404, origin, noStore);
  if (request.method === 'GET' && parts.length === 3) {
    const rows = await env.DB.prepare(
      'SELECT f.*, (SELECT COUNT(*) FROM vote v WHERE v.feedback_id=f.id) AS votes FROM feedback f ORDER BY f.created_at DESC LIMIT 500'
    ).all();
    return json({ items: rows.results || [] }, 200, origin, noStore);
  }
  if (request.method === 'POST' && parts.length === 4) {
    const id = parts[3], b = await request.json().catch(() => ({})), action = b && b.action;
    if (!ID_RE.test(id)) return json({ error: 'not_found' }, 404, origin, noStore);
    if (action === 'approve' || action === 'reject') {
      await env.DB.prepare('UPDATE feedback SET status=? WHERE id=?').bind(action === 'approve' ? 'approved' : 'rejected', id).run();
      return json({ ok: true }, 200, origin, noStore);
    }
    if (action === 'delete') {
      await env.DB.prepare('DELETE FROM vote WHERE feedback_id=?').bind(id).run();
      await env.DB.prepare('DELETE FROM feedback WHERE id=?').bind(id).run();
      return json({ ok: true }, 200, origin, noStore);
    }
    return json({ error: 'bad_action' }, 400, origin, noStore);
  }
  return json({ error: 'not_found' }, 404, origin, noStore);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const requestOrigin = request.headers.get('origin');
    const origin = requestOrigin && ALLOWED_ORIGINS.includes(requestOrigin) ? requestOrigin : null;
    if (requestOrigin && !origin) return json({ error: 'origin_not_allowed' }, 403, null);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    const parts = url.pathname.replace(/\/+$/, '').split('/').filter(Boolean); // ['api','feedback',...]
    const now = Date.now();

    try {
      if (parts[0] === 'api' && parts[1] === 'feedback') {
        if (request.method === 'POST' && parts.length === 2) return await submitFeedback(request, env, origin, now);
        if (request.method === 'POST' && parts.length === 4 && parts[3] === 'vote') return await vote(request, env, origin, now, parts[2]);
        if (request.method === 'GET' && parts.length === 2) {
          const rows = await env.DB.prepare(
            "SELECT id,created_at,kind,geometry,note,rating,contributor FROM feedback WHERE status='approved' ORDER BY created_at DESC LIMIT ?"
          ).bind(LIMITS.feedLimit).all();
          const items = (rows.results || []).map(r => ({
            id: r.id, createdAt: r.created_at, kind: r.kind,
            geometry: r.geometry ? JSON.parse(r.geometry) : null,
            note: r.note, rating: r.rating, contributor: r.contributor,
          }));
          return json({ items }, 200, origin);
        }
      }
      if (parts[0] === 'api' && parts[1] === 'admin') return await admin(request, env, origin, url, parts);
      return json({ error: 'not found' }, 404, origin);
    } catch (err) {
      console.error(err);                              // logged server-side (wrangler tail); never returned to the client
      return json({ error: 'server error' }, 500, origin);
    }
  },

  // Cron Trigger (wrangler.toml [triggers]): drop expired rate-limit counters.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(purgeExpired(env));
  },
};
