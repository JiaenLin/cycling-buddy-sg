/* © 2026 Lin Jiaen · All rights reserved
   Cycling Buddy SG — weekly-active and four-week-retention counting. Definitions and how to read
   them: docs/data/METRICS.md. A device is active in an ISO week (Asia/Singapore) the first time it
   plans a route or starts/saves a ride that week, and then sends GoatCounter event NAMES only:
   active-week (once per week), first-active (once, in its first active week) and retained-w4 (once,
   in the week exactly 4 weeks after that). The device keeps two ISO-week strings in localStorage —
   no identifier, no location, nothing else. Browser: window.CbsgMetrics; Node: module.exports. */
(function(global){
  'use strict';
  const DAY = 864e5, WEEK = 7 * DAY;
  const SGT = 8 * 36e5;   // Singapore is UTC+8 all year (no daylight saving)
  const pad = n => (n < 10 ? '0' : '') + n;

  // ISO-8601 week label ("2026-W49") of the calendar day starting at UTC-midnight `day`.
  function weekOfDay(day){
    const thu = day + (3 - (new Date(day).getUTCDay() + 6) % 7) * DAY;   // that week's Thursday decides the ISO year
    const year = new Date(thu).getUTCFullYear();
    return year + '-W' + pad(1 + Math.floor((thu - Date.UTC(year, 0, 1)) / WEEK));
  }
  // ISO week of an instant (ms since epoch) on Singapore's calendar, whatever the device time zone.
  function isoWeek(ms){
    const d = new Date(ms + SGT);
    return weekOfDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }
  // Monday of a week label as a UTC-midnight timestamp; NaN unless it is a real ISO week.
  function weekStart(label){
    const m = /^(\d{4})-W(\d{2})$/.exec(typeof label === 'string' ? label : '');
    if(!m) return NaN;
    const jan4 = Date.UTC(+m[1], 0, 4);   // 4 January is always in week 1
    const mon = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY + (m[2] - 1) * WEEK;
    return weekOfDay(mon) === label ? mon : NaN;   // rejects W00, W54, and W53 in 52-week years
  }
  const valid = label => !isNaN(weekStart(label));
  function weeksBetween(from, to){ return Math.round((weekStart(to) - weekStart(from)) / WEEK); }

  // Pure decision for one qualifying action, given the stored {last, first}. Returns the events to
  // send and the state to store, or null when this week was already reported.
  function decide(stored, week){
    const last = stored && valid(stored.last) ? stored.last : null;
    const first = stored && valid(stored.first) ? stored.first : null;
    if(!valid(week) || week === last) return null;
    const events = ['active-week'];
    if(!first) events.push('first-active');
    // "last < week" keeps retained-w4 once-ever even if the device clock is moved back and forth.
    else if(weeksBetween(first, week) === 4 && (!last || weeksBetween(last, week) > 0)) events.push('retained-w4');
    return { events, state: { last: week, first: first || week } };
  }

  // Same channel rule as sw.js and index.html (preview host, or the old preview sub-path, where preview
  // shares production's origin and app.js keys the stored weeks with storeKey()). Preview events get a
  // "preview/" prefix: production rows in GoatCounter stay clean while preview can still verify them.
  function channelOf(pathname, hostname){
    return hostname === 'preview.cyclingbuddysg.com' || String(pathname || '').indexOf('/cycling-buddy-sg-preview/') !== -1 ? 'preview' : 'prod';
  }
  function eventPath(name, channel){ return (channel === 'preview' ? 'preview/' : '') + name; }

  // Run on each qualifying action: env = {load, save, gc, now, pathname, host, online}, where load() and
  // save(text) read and write this channel's stored weeks. Never throws; any obstacle (counter
  // missing/blocked/opted out, offline, storage unreadable or unwritable) sends nothing and stores
  // nothing, so the next qualifying action that week simply tries again — no queue, no timer. State
  // is stored BEFORE sending: unstorable state must not send, or every action would re-send. A ping
  // lost in flight is not retried (accepted undercount).
  function noteActive(env){
    try{
      const gc = env.gc;
      if(!gc || typeof gc.count !== 'function' || env.online === false) return [];
      if(typeof gc.filter === 'function' && gc.filter()) return [];   // localhost, #toggle-goatcounter …
      const raw = env.load();   // blocked storage throws → outer catch → send nothing
      let stored = null; try{ stored = JSON.parse(raw); }catch(e){}   // corrupt value → start afresh
      const next = decide(stored, isoWeek(env.now));
      if(!next) return [];
      env.save(JSON.stringify(next.state));
      const channel = channelOf(env.pathname, env.host);
      for(const name of next.events){
        const path = eventPath(name, channel);
        gc.count({ path, title: path, event: true, referrer: '', no_session: true });
      }
      return next.events;
    }catch(e){ return []; }
  }

  const CbsgMetrics = { isoWeek, weekStart, weeksBetween, decide, channelOf, eventPath, noteActive };
  if(typeof module !== 'undefined' && module.exports) module.exports = CbsgMetrics; else global.CbsgMetrics = CbsgMetrics;
})(typeof self !== 'undefined' ? self : this);
