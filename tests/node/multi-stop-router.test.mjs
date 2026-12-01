import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

// Multi-stop routing (router.js routeThree with vias). Each candidate is a whole start → stops → end
// trip routed at ONE non-cycling penalty, and Best / Balanced / Fastest are picked and gated on the
// whole trip — so the labels hold for the trip overall and a two-point plan is exactly as before.

const require = createRequire(import.meta.url);
const routerPath = require.resolve('../../router.js');
const freshRouter = () => { delete require.cache[routerPath]; return require(routerPath); };

// Synthetic graph: a cycleway A–B–C along the equator-ish line, and a residential spur B–D to the north.
const A = [103.800, 1.300], B = [103.805, 1.300], C = [103.810, 1.300], D = [103.805, 1.305];
const SYNTHETIC = { nodes: [A, B, C, D], edges: [[0, 1, 0, 0, []], [1, 2, 0, 0, []], [1, 3, 4, 0, []]] };

test('a plan without stops is identical to the two-point planner', () => {
  const Router = freshRouter();
  Router.load(SYNTHETIC);
  assert.deepEqual(Router.routeThree(A, C, []), Router.routeThree(A, C));
  assert.deepEqual(Router.routeThree(A, C, undefined), Router.routeThree(A, C));
  assert.equal(Router.routeThree(A, C)[0].route.stops, undefined, 'a two-point route carries no stops');
});

test('legs join into one trip: geometry, segments, metrics, directions and the stop record', () => {
  const Router = freshRouter();
  Router.load(SYNTHETIC);
  const [best] = Router.routeThree(A, C, [D]);       // out along the spur to D and back: A → B → D → B → C
  const r = best.route, leg1 = Router.route(A, D), leg2 = Router.route(D, C);
  assert.deepEqual(r.coords, [A, B, D, B, C]);
  for (const field of ['meters', 'pcnMeters', 'cyclingMeters', 'roadMeters', 'footMeters', 'quietRoadMeters', 'busyRoadMeters']) {
    assert.ok(Math.abs(r[field] - (leg1[field] + leg2[field])) < 1e-6, `${field} is the sum of the legs`);
  }
  assert.ok(Math.abs(r.cyclingPct - r.cyclingMeters / r.meters) < 1e-12);
  assert.equal(r.hasCarWay, true);
  // same-kind segments merge across the join (road B→D then road D→B is one road stretch)
  assert.deepEqual(r.legs.map(segment => segment.kind), ['cycling', 'road', 'cycling']);
  assert.deepEqual(r.stops, [{ at: 2, ll: D }]);
  assert.deepEqual(r.coords[r.stops[0].at], D, 'the stop index points at the stop in the joined geometry');
  const types = r.directions.map(step => step.type);
  assert.equal(types.filter(type => type === 'waypoint').length, 1);
  assert.equal(types.filter(type => type === 'arrive').length, 1);
  assert.equal(types.at(-1), 'arrive');
  assert.equal(types[0], 'start');
  const wp = types.indexOf('waypoint');
  assert.equal(r.directions[wp].text, 'Stop 1');
  assert.equal(types[wp + 1], 'start', 'the leg after a stop opens with its own heading');
  assert.equal(r.snapStart.i, 0);
  assert.equal(r.snapEnd.i, 2);
});

test('two stops give two ordered waypoints, deterministically', () => {
  const Router = freshRouter();
  Router.load(SYNTHETIC);
  const before = JSON.stringify(Router.routeThree(A, C, [D, B]));
  assert.equal(JSON.stringify(Router.routeThree(A, C, [D, B])), before, 'routing the same plan twice gives the same trip');
  const trip = JSON.parse(before)[0].route;
  assert.equal(trip.stops.length, 2);
  assert.deepEqual(trip.directions.filter(step => step.type === 'waypoint').map(step => step.text), ['Stop 1', 'Stop 2']);
});

test('a stop on the same node as the point before it does not fail the plan', () => {
  const Router = freshRouter();
  Router.load(SYNTHETIC);
  const list = Router.routeThree(A, C, [[103.80001, 1.30001]]);   // snaps to A, the start
  assert.ok(list, 'a zero-length leg is allowed');
  const r = list[0].route;
  assert.ok(Math.abs(r.meters - Router.route(A, C).meters) < 1e-6);
  assert.equal(r.stops.length, 1);
  assert.equal(r.directions.at(-1).type, 'arrive');
  // ...including when the destination itself repeats the last stop (directions still arrive)
  const tail = Router.routeThree(A, C, [C]);
  assert.ok(tail);
  assert.equal(tail[0].route.directions.at(-1).type, 'arrive');
});

test('a stop with no routable path nearby fails the whole plan', () => {
  const Router = freshRouter();
  Router.load(SYNTHETIC);
  assert.equal(Router.routeThree(A, C, [[103.9, 1.4]]), null);
});

test('on the real network, Best / Balanced / Fastest compare whole trips', () => {
  const Router = freshRouter();
  Router.load(JSON.parse(fs.readFileSync(new URL('../../data/graph.json', import.meta.url), 'utf8')));
  const woodlands = [103.7859, 1.4370], baySouth = [103.86283, 1.28569], punggol = [103.9040, 1.4043];
  const plans = [
    [woodlands, punggol, [baySouth]],
    [woodlands, woodlands, [baySouth, punggol]]          // a loop ride: destination = start
  ];
  for (const [start, end, vias] of plans) {
    const list = Router.routeThree(start, end, vias);
    assert.ok(list && list.length >= 1);
    assert.equal(list[0].key, 'best');
    const best = list[0].route, fastest = list.find(option => option.key === 'fastest');
    for (const { route } of list) {
      assert.equal(route.stops.length, vias.length);
      assert.ok(best.cyclingPct >= route.cyclingPct - 1e-9, 'Best coverage has the highest path share of the whole trip');
      if (fastest) assert.ok(fastest.route.meters <= route.meters + 1e-6, 'Fastest is the shortest whole trip');
      route.stops.forEach(stop => assert.deepEqual(route.coords[stop.at], stop.ll));
      assert.ok(route.stops.every((stop, index) => index === 0 || stop.at > route.stops[index - 1].at), 'stops in order');
    }
    if (fastest) assert.ok(best.meters - fastest.route.meters > Math.max(200, best.meters * 0.08), 'Fastest gate applies to the whole trip');
    const balanced = list.find(option => option.key === 'balanced');
    if (balanced) assert.ok(balanced.route.cyclingPct >= 0.70);
  }
});
