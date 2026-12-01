import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { deriveLayer, designatedAreas, officialGrade, DESIGNATION_URL } from '../../build/build_mtb.mjs';

// The mountain-bike layer shows NParks-designated trails only (Chestnut Nature Park, Ketam Mountain
// Bike Park), with grades only where Ketam signs them. These tests re-derive the committed files
// from themselves and pin the whitelist, so neither can drift without a reviewed rebuild.

const read = rel => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const committed = JSON.parse(read('data/mtb.lines.geojson'));
const candidates = committed.features.map(f => ({ kind: f.properties.kind, name: f.properties.name, osm: f.properties.osm, geometry: f.geometry }));

test('the committed layer re-derives byte for byte (deterministic, offline)', () => {
  const { collection, meta } = deriveLayer(candidates);
  assert.equal(JSON.stringify(collection), read('data/mtb.lines.geojson'));
  assert.equal(JSON.stringify(meta, null, 2) + '\n', read('data/mtb.meta.json'));
  // ...and the input order does not matter
  assert.equal(JSON.stringify(deriveLayer([...candidates].reverse()).collection), read('data/mtb.lines.geojson'));
});

test('only designated areas: every feature lies in Chestnut Nature Park or Ketam Mountain Bike Park', () => {
  const areas = Object.fromEntries(designatedAreas().map(area => [area.park, area]));
  for (const { properties: p, geometry } of committed.features) {
    const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
    const points = lines.flat();
    const inside = points.filter(point => areas[p.park].contains(point)).length;
    assert.ok(inside / points.length >= 0.75, `${p.osm} (${p.name}) is not inside ${p.park}`);
  }
  const ids = new Set(committed.features.map(f => f.properties.osm));
  // Gangsa Loop / Trail (Zhenghua), the Dairy Farm Nature Park route, and unnamed sections east of Chestnut
  for (const dropped of ['r1994023', 'r1994006', 'r21066055', 'w48842970', 'w356589291', 'w48842969', 'w258513192', 'w488968899']) {
    assert.ok(!ids.has(dropped), `${dropped} is outside the designated areas and must not ship`);
  }
  assert.ok(!committed.features.some(f => /gangsa|dairy farm/i.test(f.properties.name || '')));
  const meta = JSON.parse(read('data/mtb.meta.json'));
  assert.deepEqual(Object.keys(meta.areas), ['Chestnut Nature Park', 'Ketam Mountain Bike Park']);
  assert.equal(meta.designationUrl, DESIGNATION_URL);
});

test('a feature mostly outside a designated area is dropped, even if it touches one', () => {
  const areas = designatedAreas();
  const inChestnut = [[103.7795, 1.3760], [103.7800, 1.3765]];
  const outside = [[103.7700, 1.3500], [103.7600, 1.3400]];        // Bukit Timah / Dairy Farm side
  const keep = deriveLayer([{ kind: 'trail', name: null, osm: 'w1', geometry: { type: 'LineString', coordinates: inChestnut } }], areas);
  assert.equal(keep.collection.features[0].properties.park, 'chestnut');
  assert.throws(() => deriveLayer([{ kind: 'route', name: 'Gangsa-like', osm: 'r1', geometry: { type: 'LineString', coordinates: [inChestnut[0], ...outside] } }], areas),
    /no designated mountain-bike trails/);
});

test('grades are never guessed: Ketam signs only, Chestnut and unsigned sections are unknown', () => {
  assert.equal(officialGrade('ketam', 'Double Black Diamond Grade Trail'), 'double-black');
  assert.equal(officialGrade('ketam', 'Black Diamond Grade Trail'), 'black');
  assert.equal(officialGrade('ketam', 'Blue Square Grade Trail'), 'blue');
  assert.equal(officialGrade('ketam', null), null);
  assert.equal(officialGrade('chestnut', 'Watchover Blue'), null, 'a name that merely sounds graded is not a grade');
  for (const { properties: p } of committed.features) {
    assert.equal(p.grade, officialGrade(p.park, p.name), `${p.osm}: grade must come from the official name only`);
    if (p.park === 'chestnut') assert.equal(p.grade, null);
  }
  // the source issue flagged in review: way 267000122 is signed Double Black Diamond and now says so
  assert.equal(committed.features.find(f => f.properties.osm === 'w267000122').properties.grade, 'double-black');
});
