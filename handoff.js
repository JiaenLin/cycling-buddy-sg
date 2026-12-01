/* © 2026 Lin Jiaen · All rights reserved
   Cycling Buddy SG — domain-move sender (docs/operations/DOMAIN_MOVE.md).

   The app moves from https://jiaenlin.github.io/cycling-buddy-sg/ to https://cyclingbuddysg.com/. Browser
   storage belongs to one origin, so on the OLD address this script carries a rider's saved places and a
   few settings to the new one inside the URL fragment, #cbsg-handoff=v1.<base64url JSON>. A fragment never
   reaches a server or CDN log, a Referer header or GoatCounter. The receiver is the small inline script at
   the top of index.html: it merges, whitelisted and existing-entries-first, before app.js reads storage.

   Loaded async after app.js and kept out of the eager service-worker shell (a handoff needs the network
   anyway). Nothing depends on it: if this file is missing or offline, the app is unchanged.

   The old address hands off only when ALL of these hold: it is the old production address; the visitor is
   not a crawler or automated browser (navigator.webdriver, or a known bot user agent: search ranking rests
   on the old address staying an ordinary, indexable 200 page with no redirect for bots); the device is
   online; no ride was started in the last 24 h (a ride can exceed 100 KB, so it moves on the next open,
   after Stop); and https://cyclingbuddysg.com/handoff.json answers {"accept":true} within 3 s. That file is
   the kill switch and doubles as a check that the new site is up; ?handoff=force skips its accept value,
   never the check. Installed apps, and riders who already tapped something, get a "We've moved" sheet
   instead of an automatic redirect. Queued feedback is sent first when that is quick. Old data is never
   deleted, so a later handoff simply merges again.

   On the new address, once the move is live, About offers "Bring your saved places over" (a round trip
   through the old address with ?handoff=1) and "Paste a transfer link" (for an installed app, which keeps
   its own storage). Browser: window.CbsgHandoff. Node: module.exports (tests/node/handoff.test.mjs). */
(function(global){
'use strict';
// Per-channel storage keys, identical to app.js (the old production address uses the bare keys).
const STORE_NS = location.pathname.indexOf('/cycling-buddy-sg-preview/') === -1 ? '' : 'preview:';
const storeKey = k => STORE_NS + k;

const OLD_HOST = 'jiaenlin.github.io', OLD_PATH = '/cycling-buddy-sg/', OLD_URL = 'https://jiaenlin.github.io/cycling-buddy-sg/';
const NEW_HOST = 'cyclingbuddysg.com', NEW_URL = 'https://cyclingbuddysg.com/';
const PROBE_URL = NEW_URL + 'handoff.json';
const FEEDBACK_API = 'https://cbsg-feedback.jiaenlin999.workers.dev';   // the same Worker as feedback.js
const PREFIX = 'cbsg-handoff=v1.';
const CAP = 8192;                    // fragment characters at most (votes, then recent places are shed)
const DAY = 864e5, PROBE_MS = 3000, FLUSH_MS = 2500;

// The whitelist. The receiver in index.html applies the same rules to whatever arrives.
const TEXT = /^[^\x00-\x1f<>]{1,80}$/, HANDLE = /^[^\x00-\x1f<>]{1,40}$/, DEVICE = /^[\w-]{8,64}$/,
  VOTE = /^[\w-]{1,64}$/, WEEK = /^\d{4}-W\d{2}$/;
const ok = (v, re) => typeof v === 'string' && re.test(v);
function parse(raw){ try{ return JSON.parse(raw); }catch(_){ return null; } }
const isPlace = e => !!e && ok(e.name, TEXT) && ok(e.rk, /^(poi|postcode)$/) && ok(e.rv, TEXT);
function places(raw, n){
  const list = parse(raw);
  return (Array.isArray(list) ? list : []).filter(isPlace).slice(0, n).map(e => ({ name: e.name, rk: e.rk, rv: e.rv }));
}

// What the old address carries, from read(key) -> stored string or null. Never wx or env (caches that
// refill), rec (a ride in progress) or cbsg.fbqueue (sent first instead, see flushFeedback).
//   s saved places (12) · r recent places (6) · t theme · d feedback vote code · h name to credit
//   v reports liked (newest 200) · a weekly-count record {last, first}: two ISO-week labels, so a moved
//   rider is not counted again as a new first-active rider and keeps their four-week retention week.
function collect(read){
  const p = { s: places(read('cbsg.saved'), 12), r: places(read('cbsg.recent'), 6) };
  const t = read('theme'), d = read('cbsg.device'), h = read('cbsg.handle');
  const v = parse(read('cbsg.voted')), a = parse(read('cbsg.active'));
  if(t === 'dark' || t === 'light') p.t = t;
  if(ok(d, DEVICE)) p.d = d;
  if(ok(h, HANDLE)) p.h = h;
  p.v = (Array.isArray(v) ? v.filter(id => ok(id, VOTE)) : []).slice(-200);
  if(a && ok(a.first, WEEK) && ok(a.last, WEEK) && a.first <= a.last) p.a = { last: a.last, first: a.first };
  return p;
}

const b64url = text => btoa(unescape(encodeURIComponent(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// The fragment (without '#') for a payload, at most `cap` characters. Sheds the oldest votes first, then
// the oldest recent places, and never a saved place: if saved places alone cannot fit, null (no handoff,
// the rider stays on the old address with everything intact).
function encode(payload, cap = CAP){
  const p = Object.assign({}, payload, { v: (payload.v || []).slice(), r: (payload.r || []).slice() });
  for(;;){
    const fragment = PREFIX + b64url(JSON.stringify(p));
    if(fragment.length <= cap) return fragment;
    if(p.v.length) p.v.splice(0, Math.ceil(p.v.length / 8));
    else if(p.r.length) p.r.pop();
    else return null;
  }
}

// Crawlers, link-preview fetchers and automated browsers never hand off: Googlebot and friends must keep
// seeing the old address as an ordinary indexable page (its canonical link names the new one). Specific
// names plus "bot/" so a phone model such as "Cubot X30" is not mistaken for a bot.
const BOT_UA = /googlebot|google-inspectiontool|storebot|bingbot|bingpreview|duckduckbot|applebot|yandex|baiduspider|slurp|petalbot|gptbot|chatgpt-user|oai-searchbot|perplexitybot|perplexity-user|claudebot|claude-user|claude-searchbot|ccbot|facebookexternalhit|twitterbot|slackbot|discordbot|telegrambot|whatsapp|linkedinbot|embedly|lighthouse|headlesschrome|bot\/|crawler|spider/i;
const isBot = (ua, webdriver) => webdriver === true || BOT_UA.test(String(ua || ''));

// A ride started in the last 24 h is still in progress (app.js resumes it after a reload).
function rideActive(read, now){
  const rec = parse(read('rec'));
  return !!rec && typeof rec === 'object' && now - (Number(rec.recStartEpoch) || 0) < DAY;
}

// The pure decision. accept: true / false from handoff.json, null when it did not answer in time.
// 'go' redirects now, 'sheet' offers the move, 'stay' does nothing.
function decide(s){
  if(!s.oldSite || s.bot || !s.online || s.rideActive || s.accept == null || !(s.accept || s.force)) return 'stay';
  return s.standalone || (s.interacted && !s.explicit) ? 'sheet' : 'go';
}

const api = { PREFIX, CAP, OLD_URL, NEW_URL, PROBE_URL, FEEDBACK_API, collect, encode, rideActive, isBot, decide };
if(typeof module !== 'undefined' && module.exports){ module.exports = api; return; }
global.CbsgHandoff = api;

// ---------- browser ----------
const read = k => { try{ return localStorage.getItem(storeKey(k)); }catch(_){ return null; } };
const onOldSite = location.hostname === OLD_HOST && location.pathname.indexOf(OLD_PATH) === 0;
const onNewSite = location.hostname === NEW_HOST || location.hostname === 'preview.' + NEW_HOST;
const param = new URLSearchParams(location.search).get('handoff');
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// app.js state, read defensively: this file must keep working (and never throw) whatever app.js does.
const recordingNow = () => { try{ return !!recording; }catch(_){ return false; } };   // eslint-disable-line no-undef
const say = msg => { try{ toast(msg); }catch(_){} };                                   // eslint-disable-line no-undef
let interacted = false;
for(const type of ['pointerdown', 'keydown']) document.addEventListener(type, () => { interacted = true; }, { capture: true, passive: true });

function within(ms){ const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; }
async function probe(url){
  try{
    const r = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: within(PROBE_MS) });
    if(!r.ok) return null;
    const answer = await r.json();
    return !!answer && answer.accept === true;
  }catch(_){ return null; }
}

// GoatCounter event, name only, like app.js ping(); the names are listed in release/health-privacy.json.
function ping(name){
  try{
    const gc = global.goatcounter;
    if(gc && gc.count && global.CbsgMetrics){
      const p = CbsgMetrics.eventPath(name, CbsgMetrics.channelOf(location.pathname, location.hostname));
      gc.count({ path: p, title: p, event: true, referrer: '' });
    }
  }catch(_){}
}
const counterReady = ms => new Promise(done => {
  const until = Date.now() + ms;
  (function wait(){ const gc = global.goatcounter; if((gc && gc.count) || Date.now() > until) done(); else setTimeout(wait, 100); })();
});

// Send queued feedback before leaving (as feedback.js flushQueue does, within a short deadline): the queue
// is not carried. Sent and rejected reports leave the queue; anything else stays for the next attempt.
async function flushFeedback(deadline){
  const queue = parse(read('cbsg.fbqueue'));
  if(!Array.isArray(queue) || !queue.length || !navigator.onLine) return;
  const keep = [];
  for(let i = 0; i < queue.length; i++){
    const left = deadline - Date.now();
    if(left <= 0){ keep.push(...queue.slice(i)); break; }
    try{
      const r = await fetch(FEEDBACK_API + '/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(queue[i]), signal: within(left) });
      if(r.status === 429){ keep.push(...queue.slice(i)); break; }
      if(!r.ok && r.status !== 400 && r.status !== 413 && r.status !== 415) keep.push(queue[i]);
    }catch(_){ keep.push(queue[i]); }
  }
  try{ localStorage.setItem(storeKey('cbsg.fbqueue'), JSON.stringify(keep)); }catch(_){}
}

// Leave for the new address: automatic (replace) or because the rider tapped Open (assign). An automatic
// move that the rider did not ask for (explicit) becomes the sheet if they started using the page meanwhile.
async function leave(auto, explicit){
  if(!encode(collect(read))) return 'stay';
  await Promise.all([flushFeedback(Date.now() + FLUSH_MS), counterReady(1000)]);
  if(rideActive(read, Date.now()) || recordingNow()){ if(!auto) say('Stop your ride first, then open the new address'); return 'stay'; }
  if(auto && interacted && !explicit) return showSheet();
  const fragment = encode(collect(read));             // read again: places may have changed meanwhile
  if(!fragment) return 'stay';
  ping('handoff-out');
  // Leaving cancels the app's in-flight loads (map data, weather): their rejections are expected now, not
  // errors, so they are not reported from the page being left. Nothing else is silenced.
  addEventListener('unhandledrejection', e => {
    const r = e.reason || {};
    if(r.name === 'AbortError' || (r.name === 'TypeError' && /fetch|network|load failed/i.test(r.message))) e.preventDefault();
  });
  if(auto) location.replace(NEW_URL + '#' + fragment);   // no window.stop(): it would fail the app's in-flight loads first
  else location.assign(NEW_URL + '#' + fragment);
  return 'go';
}

async function copyLink(){
  const fragment = encode(collect(read));
  if(!fragment) return;
  const url = NEW_URL + '#' + fragment;
  ping('handoff-out');
  try{ await navigator.clipboard.writeText(url); say('Transfer link copied — open it in your browser, or paste it in the new app'); }
  catch(_){ try{ prompt('Copy this transfer link:', url); }catch(__){} }
}

function showModal(el){
  if(typeof openModal === 'function') openModal(el);                                    // eslint-disable-line no-undef
  else { el.classList.add('open'); el.inert = false; el.setAttribute('aria-hidden', 'false'); }
}
function hideModal(){
  if(typeof closeModal === 'function') closeModal();                                    // eslint-disable-line no-undef
  else { const el = document.getElementById('movedSheet'); if(el){ el.classList.remove('open'); el.inert = true; el.setAttribute('aria-hidden', 'true'); } }
}
function showSheet(){
  let el = document.getElementById('movedSheet');
  if(!el){
    el = document.createElement('div');
    el.className = 'sheet'; el.id = 'movedSheet'; el.inert = true;
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'movedTitle'); el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div class="grip"></div><h3 id="movedTitle">We’ve moved</h3>'
      + '<p>Cycling Buddy SG now lives at <b>cyclingbuddysg.com</b>. Open it to bring your saved places along, then add it to your Home Screen. This app keeps working meanwhile.</p>'
      + '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px">'
      + '<button type="button" class="btn primary" id="movedOpen">Open cyclingbuddysg.com</button>'
      + '<button type="button" class="btn" id="movedCopy">Copy transfer link</button>'
      + '<button type="button" class="btn" id="movedLater">Not now</button></div>'
      + '<p class="fine">The transfer link carries your saved places. Open it in Safari or Chrome, or paste it in the new app under About.</p>';
    const about = document.getElementById('sheet');
    (about ? about.parentNode : document.body).appendChild(el);
    el.querySelector('#movedOpen').addEventListener('click', () => { leave(false); });
    el.querySelector('#movedCopy').addEventListener('click', copyLink);
    el.querySelector('#movedLater').addEventListener('click', hideModal);
  }
  showModal(el);
  return 'sheet';
}

let busy = false;
async function run(opts){
  if(busy || !onOldSite) return 'stay';
  busy = true;
  try{
    const s = { oldSite: true, bot: isBot(navigator.userAgent, navigator.webdriver), online: navigator.onLine !== false, rideActive: rideActive(read, Date.now()) || recordingNow(),
      force: !!opts.force, explicit: !!opts.explicit, standalone: standalone(), accept: null };
    if(!s.bot && s.online && !s.rideActive) s.accept = await probe(PROBE_URL);
    s.interacted = interacted;
    const decision = decide(s);
    if(decision === 'sheet') return showSheet();
    if(decision === 'go') return await leave(true, s.explicit);
    return 'stay';
  }finally{ busy = false; }
}

// Go-live test on a phone where no URL can be typed (an installed app): tap "version" in About 5 times
// within 4 s. On the old address that runs the handoff as ?handoff=force does (it can only offer or make
// the move); on the new address it shows the "paste a transfer link" row before the move is live.
function onFiveTaps(action){
  const version = [...document.querySelectorAll('#sheet .fine b')].find(b => /^version\b/.test(b.textContent));
  if(!version) return;
  let taps = [];
  version.addEventListener('click', () => {
    const now = Date.now();
    taps = taps.filter(t => now - t < 4000).concat(now);
    if(taps.length < 5) return;
    taps = [];
    action();
  });
}

// New address, About sheet: once the move is live, a way back for riders whose places are still on the
// old address — a round trip through it, or a transfer link copied in the old (installed) app.
async function pasteLink(){
  let text = '';
  try{ text = await navigator.clipboard.readText(); }catch(_){}
  if(!/cbsg-handoff=v1\./.test(text || '')){ try{ text = prompt('Paste your transfer link:') || ''; }catch(_){ text = ''; } }
  const m = /cbsg-handoff=v1\.[\w-]+/.exec(text);
  if(!m){ if(text) say('That is not a Cycling Buddy transfer link'); return; }
  location.replace(location.pathname + location.search + '#' + m[0]);   // the receiver imports it on reload
  location.reload();
}
function showMovedRow(){
  const about = document.getElementById('sheet');
  if(!about || document.getElementById('movedFrom')) return;
  const row = document.createElement('p');
  row.className = 'fine'; row.id = 'movedFrom';
  row.innerHTML = 'Used the old address, jiaenlin.github.io? '
    + (location.hostname === NEW_HOST ? '<a href="' + OLD_URL + '?handoff=1">Bring your saved places over</a> or ' : '')
    + '<button type="button" id="movedPaste" style="background:none;border:0;padding:0;font:inherit;color:var(--accent-text);text-decoration:underline;cursor:pointer">paste a transfer link</button>.';
  about.insertBefore(row, about.querySelector('.fine'));
  row.querySelector('#movedPaste').addEventListener('click', pasteLink);
}
function armNewSite(){
  const info = document.getElementById('infoBtn');
  if(info) info.addEventListener('click', async () => {
    if(document.getElementById('movedFrom')) return;
    if(param === 'force' || await probe('handoff.json') === true) showMovedRow();   // same origin; never cached
  });
  onFiveTaps(showMovedRow);
}

if(onOldSite){
  onFiveTaps(() => { hideModal(); api.ready = run({ force: true, explicit: true }); });
  api.ready = run({ force: param === 'force', explicit: param === '1' });
} else {
  if(onNewSite) armNewSite();
  api.ready = Promise.resolve('stay');
}
})(typeof self !== 'undefined' ? self : this);
