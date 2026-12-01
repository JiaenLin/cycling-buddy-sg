/* Cycling Buddy SG PWA service worker — offline app shell + runtime basemap tile cache
   © 2026 Lin Jiaen · All rights reserved */
const VERSION = 'cbsg-v56';

// Preview and production are served from the SAME origin (jiaenlin.github.io) under different
// sub-paths (/cycling-buddy-sg/ and /cycling-buddy-sg-preview/). CacheStorage is per-ORIGIN, so
// without namespacing the two channels share cache buckets AND — worse — each channel's activate
// step used to delete every cache that was not the current version's, which meant a newer preview
// deploy would wipe the *production* app's offline shell on any browser that had visited both.
// Namespacing every cache by channel, scoping all cache reads to this channel's named caches, and
// only ever deleting this channel's own caches keeps the two installs completely independent.
const CHANNEL = self.location.pathname.includes('/cycling-buddy-sg-preview/') ? 'preview' : 'prod';
const SHELL = VERSION + '-' + CHANNEL + '-shell';
const TILES = VERSION + '-' + CHANNEL + '-tiles';
const TILE_MAX = 800; // cap runtime tile cache entries
// Matches only THIS channel's own shell/tiles caches, whatever the version token — never the other
// channel's (its name ends -<other>-shell/tiles), never legacy un-namespaced caches like
// cbsg-v42-shell (those carry no channel segment and are inert because reads are scoped by name).
const OWN_CACHE = new RegExp('^cbsg-.+-' + CHANNEL + '-(?:shell|tiles)$');

const SHELL_ASSETS = [
  './', 'index.html', 'style.css', 'app.js', 'router.js', 'metrics.js', 'manifest.webmanifest',
  'feedback.html', 'feedback.css', 'feedback.js',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/goatcounter-count.js',
  'data/pcn.lines.geojson', 'data/pcn.meta.json', 'data/cpn.meta.json',
  'data/rail.lines.geojson', 'data/rail.meta.json',
  'data/parks.polys.geojson', 'data/parks.meta.json',
  'data/mrt.json',
  'data/racks.points.geojson', 'data/racks.meta.json',
  'data/crossings.json',
  'data/closures.geojson', 'data/closures.meta.json', 'data/mtb.meta.json',
  'data/wx.zones.geojson',
  'icons/icon-192.png', 'icons/icon-512.png',
  'icons/icon-192-maskable.png', 'icons/icon-512-maskable.png',
  'icons/apple-touch-icon.png'
];
// Map data drawn at startup but not required by the shell (CPN is 1.3 MB). Install warms it best-effort,
// so one online visit leaves it offline-ready; else it is cached on first use, like graph.json and the
// MTB lines (loaded when that layer is turned on). A new VERSION refetches it: never stale.
const WARM = ['data/cpn.lines.geojson', 'data/rideable.lines.geojson'];

self.addEventListener('install', e => {
  // Precache and then WAIT (no auto-skipWaiting): the page shows an "update" pill and the user
  // chooses when to switch, so a new version never reloads someone mid-ride.
  // {cache:'no-cache'} revalidates every asset with the server (ETag) instead of trusting the HTTP
  // cache, so a version bump never precaches stale files; unchanged files come back 304, so a first
  // visit no longer downloads everything the page just loaded a second time.
  const fresh = u => new Request(u, {cache: 'no-cache'});
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_ASSETS.map(fresh))
    .then(() => Promise.all(WARM.map(u => c.add(fresh(u)).catch(() => {}))))));
});

// The page posts this when the user taps "refresh" on the update pill.
self.addEventListener('message', e => { if(e.data === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('activate', e => {
  // Only reap THIS channel's own older caches. Leaving the other channel's caches (and any legacy
  // un-namespaced ones) untouched is what stops a preview deploy from breaking production.
  e.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(k => OWN_CACHE.test(k) && k !== SHELL && k !== TILES).map(k => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

async function trimCache(name, max){
  const cache = await caches.open(name);
  const keys = await cache.keys();
  if(keys.length <= max) return;
  for(let i=0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if(req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;

  // Analytics beacon (GoatCounter) -> never cache; let the pixel/beacon hit the network directly
  // so counts always register and the tile cache stays clean. (gc.zgo.at kept for older clients.)
  if(url.hostname === 'gc.zgo.at' || url.hostname.endsWith('.goatcounter.com')) return;

  // App navigations -> serve the matching cached page (offline-first). The feedback and "What we
  // collect" pages are their own documents, so route them there; everything else is the main app
  // shell. Reads are scoped to this channel's SHELL cache so a stray same-origin cache from the other
  // channel can never be served. what-we-collect.html is kept out of the eager shell (offline-shell
  // byte budget), so it is cached the first time it opens online and then works offline too.
  if(req.mode === 'navigate'){
    const page = url.pathname.endsWith('/feedback.html') ? 'feedback.html'
      : url.pathname.endsWith('/what-we-collect.html') ? 'what-we-collect.html' : 'index.html';
    e.respondWith(caches.open(SHELL).then(c => c.match(page).then(r => r || fetch(req).then(res => {
      if(page === 'what-we-collect.html' && res && res.ok && !res.redirected) c.put(page, res.clone());
      return res;
    }))));
    return;
  }

  // Live weather (NEA 2-hr forecast) -> network-first, fall back to last cached response offline
  if(url.hostname === 'api-open.data.gov.sg'){
    e.respondWith(
      fetch(req).then(res => {
        if(res && res.ok){ const copy = res.clone(); caches.open(TILES).then(c => c.put(req, copy)); }
        return res;
      }).catch(() => caches.open(TILES).then(c => c.match(req)))
    );
    return;
  }

  // Same-origin static assets -> cache-first, scoped to this channel's SHELL cache. Only an ok response
  // is stored, so a 404/503 never stands in for CPN or the graph for the rest of a version.
  if(sameOrigin){
    e.respondWith(
      caches.open(SHELL).then(cache => cache.match(req).then(hit => hit || fetch(req).then(res => {
        if(res.ok) cache.put(req, res.clone());
        return res;
      }).catch(() => hit)))
    );
    return;
  }

  // Cross-origin (basemap tiles/glyphs/sprites) -> stale-while-revalidate
  e.respondWith(
    caches.open(TILES).then(async cache => {
      const hit = await cache.match(req);
      const net = fetch(req).then(res => {
        if(res && (res.ok || res.type === 'opaque')){ cache.put(req, res.clone()); trimCache(TILES, TILE_MAX); }
        return res;
      }).catch(() => null);
      return hit || net || fetch(req);
    })
  );
});
