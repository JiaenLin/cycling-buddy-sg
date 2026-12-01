// Build the mountain-bike layer: data/mtb.lines.geojson + data/mtb.meta.json.
//
// Only NParks-DESIGNATED mountain-bike trails are shown. Riding off designated trails in nature
// reserves is not allowed, so the layer is an explicit whitelist of designated areas, not "every
// OSM way that carries an MTB tag":
//   - Chestnut Nature Park (North and South loops) — area = the park's own polygon in
//     data/parks.polys.geojson (NParks via data.gov.sg).
//     https://www.nparks.gov.sg/visit/parks/chestnut-nature-park/activities/mountain-biking
//   - Ketam Mountain Bike Park, Pulau Ubin — a tight box around the park's graded trails.
//     https://pulau-ubin.nparks.gov.sg/activities/cycling/
// A feature is kept only if at least 90 % of its length lies inside one designated area (the 10 %
// absorbs the park polygon's simplification); everything else is dropped, including route=mtb
// relations that merely touch a designated park (Gangsa Loop / Trail, Dairy Farm).
//
// Difficulty is never guessed. Ketam's official IMBA grades are part of each trail's signed name
// (Blue Square / Black Diamond / Double Black Diamond Grade Trail); NParks does not publish a grade
// per Chestnut trail (only "easy to extremely difficult" across the park), so Chestnut sections and
// any other unnamed or unsigned section get grade null = unknown. OSM mtb:scale / mtb:scale:imba
// tags are NOT used for grades.
//
// Usage:
//   node build/build_mtb.mjs                                  live Overpass fetch (needs network;
//                                                             a new snapshot needs review)
//   node build/build_mtb.mjs --snapshot data/mtb.lines.geojson re-derive from a reviewed snapshot,
//                                                             offline and byte-for-byte deterministic
// OSM data © OpenStreetMap contributors, ODbL 1.0.

import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BBOX = [1.20, 103.60, 1.48, 104.05];   // Singapore (+ Ubin), matches the crossings builder
export const DESIGNATION_URL = 'https://www.nparks.gov.sg/visit/activities/mountain-biking';
export const KETAM_BOX = [103.9424, 1.4067, 103.9551, 1.4161];   // [minLng, minLat, maxLng, maxLat]
const KEEP_SHARE = 0.9;
const EPS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter',
             'https://overpass.private.coffee/api/interpreter'];

function overpass(query) {
  const body = 'data=' + encodeURIComponent(query);
  const attempt = ep => new Promise((res, rej) => {
    const u = new URL(ep);
    const req = https.request({ hostname: u.hostname, path: u.pathname, method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body), 'User-Agent': 'cbsg-mtb/1.0' } },
      r => { let d = ''; r.on('data', c => d += c); r.on('end', () => { if (d[0] !== '{') return rej(new Error('non-json: ' + d.slice(0, 60))); try { res(JSON.parse(d)); } catch (e) { rej(e); } }); });
    req.on('error', rej); req.write(body); req.end();
  });
  return (async () => {
    for (let round = 0; round < 4; round++) {
      for (const ep of EPS) {
        try { process.stdout.write(`  overpass ${ep.split('/')[2]} … `); const d = await attempt(ep); console.log('ok'); return d; }
        catch (e) { console.log('fail:', e.message.slice(0, 40)); }
      }
      const wait = 15000 * (round + 1); console.log(`  all busy — waiting ${wait / 1000}s`); await new Promise(r => setTimeout(r, wait));
    }
    throw new Error('all overpass endpoints failed');
  })();
}

const r5 = n => +n.toFixed(5);
const r2 = n => +n.toFixed(2);
// Douglas–Peucker simplification at the project's display tolerance (data-sources.json transform:
// simplifyToleranceDegrees 0.00002 ≈ 2.2 m). Live mode only: a snapshot is already simplified.
const SIMPLIFY_EPS = 0.00002;
function perp(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)); }
function dp(pts, eps) { if (pts.length < 3) return pts;
  let idx = 0, dmax = 0;
  for (let i = 1; i < pts.length - 1; i++) { const d = perp(pts[i], pts[0], pts[pts.length - 1]); if (d > dmax) { dmax = d; idx = i; } }
  if (dmax > eps) return dp(pts.slice(0, idx + 1), eps).slice(0, -1).concat(dp(pts.slice(idx), eps));
  return [pts[0], pts[pts.length - 1]]; }
function simplify(geom) { const ls = (geom.type === 'LineString' ? [geom.coordinates] : geom.coordinates).map(l => dp(l, SIMPLIFY_EPS));
  return geom.type === 'LineString' ? { type: 'LineString', coordinates: ls[0] } : { type: 'MultiLineString', coordinates: ls }; }
const linesOf = g => (g.type === 'LineString' ? [g.coordinates] : g.coordinates);
function segKm(a, b) { const rad = Math.PI / 180, dLa = (b[1] - a[1]) * rad, dLo = (b[0] - a[0]) * rad;
  const q = Math.sin(dLa / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLo / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(q)); }
const geomKm = g => linesOf(g).reduce((s, l) => s + l.slice(1).reduce((t, c, i) => t + segKm(l[i], c), 0), 0);

function inRing(pt, ring) { let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c; }
  return c; }
const inPolygon = (pt, poly) => inRing(pt, poly[0]) && !poly.slice(1).some(hole => inRing(pt, hole));

// The designated areas, each with a point test. Chestnut comes from the repository's NParks park
// polygons, so the whitelist itself is reproducible from the repo.
export function designatedAreas(parks = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'parks.polys.geojson'), 'utf8'))) {
  const chestnut = parks.features.find(f => f.properties.name === 'Chestnut Nature Park');
  if (!chestnut) throw new Error('parks.polys.geojson: Chestnut Nature Park polygon missing');
  const polys = chestnut.geometry.type === 'Polygon' ? [chestnut.geometry.coordinates] : chestnut.geometry.coordinates;
  const [w, s, e, n] = KETAM_BOX;
  return [
    { park: 'chestnut', name: 'Chestnut Nature Park', contains: pt => polys.some(p => inPolygon(pt, p)) },
    { park: 'ketam', name: 'Ketam Mountain Bike Park', contains: pt => pt[0] >= w && pt[0] <= e && pt[1] >= s && pt[1] <= n }
  ];
}

// Ketam signs its trails with their IMBA grade; anything else is unknown (null), never guessed.
export function officialGrade(park, name) {
  if (park !== 'ketam' || !name) return null;
  if (/double black diamond/i.test(name)) return 'double-black';
  if (/black diamond/i.test(name)) return 'black';
  if (/blue square/i.test(name)) return 'blue';
  return null;
}

// The designated area holding at least KEEP_SHARE of a feature's length, or null.
function areaOf(geometry, areas) {
  const inside = new Map(); let total = 0;
  for (const l of linesOf(geometry)) for (let i = 1; i < l.length; i++) {
    const km = segKm(l[i - 1], l[i]), mid = [(l[i - 1][0] + l[i][0]) / 2, (l[i - 1][1] + l[i][1]) / 2];
    total += km;
    const area = areas.find(a => a.contains(mid)); if (area) inside.set(area, (inside.get(area) || 0) + km);
  }
  for (const [area, km] of inside) if (total > 0 && km / total >= KEEP_SHARE) return area;
  return null;
}

// Candidates [{kind, name, osm, geometry}] (already simplified) -> {collection, meta}. Pure and
// order-independent, so re-deriving from its own output reproduces it byte for byte.
export function deriveLayer(candidates, areas = designatedAreas()) {
  const features = [];
  for (const c of candidates) {
    const area = areaOf(c.geometry, areas);
    if (!area) continue;
    features.push({ type: 'Feature', properties: {
      kind: c.kind, name: c.name || null, park: area.park, grade: officialGrade(area.park, c.name),
      km: r2(geomKm(c.geometry)), osm: c.osm
    }, geometry: c.geometry });
  }
  const order = f => [f.properties.kind === 'route' ? 0 : 1, -f.properties.km, f.properties.osm];
  features.sort((a, b) => { const x = order(a), y = order(b); return x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0); });
  const routes = features.filter(f => f.properties.kind === 'route'), trails = features.filter(f => f.properties.kind === 'trail');
  if (!features.length) throw new Error('no designated mountain-bike trails left — refusing to write an empty layer');
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of features) for (const l of linesOf(f.geometry)) for (const [lng, lat] of l) {
    bounds[0] = Math.min(bounds[0], lng); bounds[1] = Math.min(bounds[1], lat); bounds[2] = Math.max(bounds[2], lng); bounds[3] = Math.max(bounds[3], lat); }
  const sumKm = list => list.reduce((s, f) => s + geomKm(f.geometry), 0);
  const meta = {
    source: 'OpenStreetMap contributors (ODbL)',
    designation: 'NParks-designated mountain-bike trails only: Chestnut Nature Park and Ketam Mountain Bike Park',
    designationUrl: DESIGNATION_URL,
    total_km: +sumKm(features).toFixed(1), route_km: +sumKm(routes).toFixed(1), trail_km: +sumKm(trails).toFixed(1),
    count: features.length, route_count: routes.length, trail_count: trails.length,
    bounds: bounds.map(r5),
    routes: routes.map(f => ({ name: f.properties.name, km: f.properties.km })),
    areas: Object.fromEntries(areas.map(a => [a.name, +sumKm(features.filter(f => f.properties.park === a.park)).toFixed(1)])),
    grades: Object.fromEntries(['blue', 'black', 'double-black', 'unknown'].map(g => [g, features.filter(f => (f.properties.grade || 'unknown') === g).length]))
  };
  return { collection: { type: 'FeatureCollection', features }, meta };
}

// Overpass elements -> candidates (live mode).
function candidatesFromOverpass(data) {
  const out = [];
  for (const el of data.elements) {
    if (el.type === 'relation') {
      const coords = [];
      for (const m of el.members || []) if (m.type === 'way' && Array.isArray(m.geometry)) {
        const c = m.geometry.map(g => [r5(g.lon), r5(g.lat)]); if (c.length >= 2) coords.push(c); }
      if (coords.length) out.push({ kind: 'route', name: el.tags?.name || null, osm: 'r' + el.id, geometry: simplify({ type: 'MultiLineString', coordinates: coords }) });
    } else if (el.type === 'way' && Array.isArray(el.geometry)) {
      const c = el.geometry.map(g => [r5(g.lon), r5(g.lat)]);
      if (c.length >= 2) out.push({ kind: 'trail', name: el.tags?.name || null, osm: 'w' + el.id, geometry: simplify({ type: 'LineString', coordinates: c }) });
    }
  }
  return out;
}
const candidatesFromSnapshot = collection => collection.features.map(f => ({
  kind: f.properties.kind, name: f.properties.name || null, osm: f.properties.osm, geometry: f.geometry }));

export function write({ collection, meta }, root = ROOT) {
  fs.writeFileSync(path.join(root, 'data', 'mtb.lines.geojson'), JSON.stringify(collection));
  fs.writeFileSync(path.join(root, 'data', 'mtb.meta.json'), JSON.stringify(meta, null, 2) + '\n');
}

async function main() {
  const at = process.argv.indexOf('--snapshot');
  let candidates;
  if (at > 0) {
    const file = path.resolve(process.argv[at + 1] || path.join(ROOT, 'data', 'mtb.lines.geojson'));
    console.log(`re-deriving from snapshot ${path.relative(ROOT, file)} (offline, deterministic)…`);
    candidates = candidatesFromSnapshot(JSON.parse(fs.readFileSync(file, 'utf8')));
  } else {
    console.log('fetching route=mtb relations + mtb:scale / mtb:scale:imba ways in Singapore…');
    candidates = candidatesFromOverpass(await overpass(`[out:json][timeout:120];(relation["route"="mtb"](${BBOX.join(',')});way["mtb:scale"](${BBOX.join(',')});way["mtb:scale:imba"](${BBOX.join(',')}););out geom;`));
  }
  const layer = deriveLayer(candidates);
  write(layer);
  const { meta } = layer;
  console.log(`\n=== Singapore MTB layer (designated only) ===\nkept ${meta.count} of ${candidates.length} candidates`);
  console.log('km by area:', JSON.stringify(meta.areas), '| grades:', JSON.stringify(meta.grades));
  console.log(`totals: ${meta.route_count} routes ${meta.route_km} km + ${meta.trail_count} trails ${meta.trail_km} km = ${meta.total_km} km`);
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(e => { console.error(e); process.exit(1); });
