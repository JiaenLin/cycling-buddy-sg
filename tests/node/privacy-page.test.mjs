import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

// Keeps the plain-language "What we collect" page (what-we-collect.html) true to the code. If the
// app starts counting a new event, contacting a new host, or storing a new key on the phone, one of
// these tests fails until the page (English AND 简体中文) says so and the change is reviewed here.

const read = rel => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const page = read('what-we-collect.html');
const section = id => {
  const match = page.match(new RegExp(`<article id="${id}"[\\s\\S]*?</article>`));
  assert.ok(match, `what-we-collect.html: <article id="${id}"> missing`);
  return match[0];
};
const english = section('en');
const chinese = section('zh');

test('every GoatCounter event the app sends is named in both languages', () => {
  const sources = ['app.js', 'feedback.js', 'router.js', 'metrics.js', 'handoff.js'].map(read).join('\n');
  // ping('name') calls plus the fixed list that metrics.test.mjs pins to metrics.js and app.js.
  const contract = JSON.parse(read('release/health-privacy.json')).productAnalytics.events;
  const events = new Set([
    ...[...sources.matchAll(/\bping\(\s*['"]([\w-]+)['"]/g)].map(match => match[1]),
    ...[...sources.matchAll(/goatcounter\.count\(\s*\{\s*path\s*:\s*['"]([\w-]+)['"]/g)].map(match => match[1]),
    ...contract
  ]);
  assert.ok(events.size >= 11, `expected the shipped events, found ${[...events].join(', ')}`);
  for (const event of ['handoff-out', 'handoff-in']) assert.ok(contract.includes(event), event);
  for (const event of events) {
    assert.ok(english.includes(`<code>${event}</code>`), `English section does not list event "${event}"`);
    assert.ok(chinese.includes(`<code>${event}</code>`), `Chinese section does not list event "${event}"`);
  }
  // The weekly-active / retention events ship in this release, so the page must describe them as
  // live (event name only, no device ID, no referrer, no session), not as coming soon.
  for (const event of ['active-week', 'first-active', 'retained-w4']) assert.ok(contract.includes(event), event);
  const counts = id => page.match(new RegExp(`<section aria-labelledby="${id}">[\\s\\S]*?</section>`))[0];
  assert.doesNotMatch(counts('en-counts'), /coming soon/i, 'English still calls the weekly counts "coming soon"');
  assert.doesNotMatch(counts('zh-counts'), /即将/, 'Chinese still calls the weekly counts upcoming');
  for (const phrase of ['no device ID', 'does not include the website that sent you here', 'without a GoatCounter session']) {
    assert.ok(counts('en-counts').includes(phrase), `English counts section must say "${phrase}"`);
  }
  for (const phrase of ['没有设备 ID', '不包括把你带到这里的网站', '不使用 GoatCounter 会话']) {
    assert.ok(counts('zh-counts').includes(phrase), `Chinese counts section must say "${phrase}"`);
  }
  // What GoatCounter derives on its servers with the founder's settings (Sessions, Referrer, User-Agent
  // and Screen size on; Country and Languages off) — release/health-privacy.json productAnalytics.
  const settings = JSON.parse(read('release/health-privacy.json')).productAnalytics.goatcounterSettings;
  assert.deepEqual(settings, { on: ['sessions', 'referrer', 'user-agent', 'screen-size'], off: ['country', 'languages'] },
    'GoatCounter data-collection settings changed: update the counts section of what-we-collect.html (both languages)');
  for (const phrase of ['browser and system name', 'does not store the User-Agent itself', 'an 8-hour session',
    'it is not a device ID, and your IP address is not stored', 'The three weekly counts below are sent without a session']) {
    assert.ok(counts('en-counts').includes(phrase), `English counts section must say "${phrase}"`);
  }
  for (const phrase of ['浏览器和系统名称', '不保存 User-Agent 本身', '8 小时的会话', '不是设备 ID，也不保存你的 IP 地址', '三项每周统计发送时不使用会话']) {
    assert.ok(counts('zh-counts').includes(phrase), `Chinese counts section must say "${phrase}"`);
  }
  // Country and language collection are off, so the page must not claim either is counted.
  assert.doesNotMatch(counts('en-counts'), /\bcountry\b|\blanguage/i, 'English counts section must not claim country or language');
  assert.doesNotMatch(counts('zh-counts'), /国家|语言/, 'Chinese counts section must not claim country or language');
  // ...because that is what the code does: every event goes out with an empty referrer.
  assert.match(read('app.js'), /function ping\(name\)\{[^\n]*referrer:''/, 'app.js ping() must send an empty referrer');
  assert.ok(read('metrics.js').includes("gc.count({ path, title: path, event: true, referrer: '', no_session: true })"),
    'metrics.js weekly events must send no referrer and no session');
});

test('every third-party service the runtime contacts is disclosed in both languages', () => {
  const disclosed = [
    [/^tiles\.openfreemap\.org$/, 'OpenFreeMap'],
    [/^api-open\.data\.gov\.sg$/, 'data.gov.sg'],
    [/(^|\.)goatcounter\.com$/, 'GoatCounter'],
    [/\.workers\.dev$/, 'Cloudflare'],
    [/^jiaenlin\.github\.io$/, 'GitHub Pages'],
    [/^(preview\.)?cyclingbuddysg\.com$/, 'GitHub Pages']   // the app's own address, hosted by GitHub Pages
  ];
  // In the code but never contacted in the background: XML/JSON-LD namespaces, and links that only
  // open when the rider taps them (covered by the page's "links to other websites" line). t.me is the
  // About "Get updates on Telegram" link: a plain link, no Telegram script or widget. www.nparks.gov.sg
  // is the mountain-biking page the MTB popup and Layers row link to (check closures): a plain link.
  const notContacted = new Set(['www.topografix.com', 'schema.org', 'github.com', 't.me', 'www.nparks.gov.sg']);
  const files = ['app.js', 'router.js', 'feedback.js', 'sw.js', 'index.html', 'feedback.html', 'what-we-collect.html', 'handoff.js'];
  const hosts = new Set(files.flatMap(file => [...read(file).matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map(match => match[1].toLowerCase())));
  for (const host of hosts) {
    if (notContacted.has(host)) continue;
    const entry = disclosed.find(([pattern]) => pattern.test(host));
    assert.ok(entry, `new third-party host ${host}: disclose it on what-we-collect.html and map it in this test`);
    assert.ok(english.includes(entry[1]) && chinese.includes(entry[1]), `${entry[1]} (${host}) is not named in both languages`);
  }
});

test('every key the app keeps on the phone has been reviewed against the page', () => {
  // key -> where the page discloses it ("What stays on your phone" unless noted).
  const reviewed = {
    'app.js': {
      theme: 'light or dark theme choice', wx: 'last weather forecast', env: 'air readings',
      rec: 'a ride while you record it', 'cbsg.recent': 'recent destinations', 'cbsg.saved': 'saved places',
      'cbsg.active': 'two week labels'
    },
    'feedback.js': {
      theme: 'light or dark theme choice', 'cbsg.device': 'the random vote code', 'cbsg.handle': 'the name to credit',
      'cbsg.fbqueue': 'reports waiting to send', 'cbsg.voted': 'which reports you liked'
    },
    'what-we-collect.js': { theme: 'light or dark theme choice' },
    // The domain move: the sender reads what it carries (and sends queued reports first); the receiver in
    // index.html writes the same keys on the new address, plus when the transfer happened.
    'handoff.js': {
      'cbsg.fbqueue': 'reports waiting to send are sent first', rec: 'A ride you are still recording',
      'cbsg.saved': 'your saved places and recent destinations', 'cbsg.recent': 'your saved places and recent destinations',
      theme: 'your theme choice', 'cbsg.device': 'the random vote code', 'cbsg.handle': 'the name to credit',
      'cbsg.voted': 'which reports you liked', 'cbsg.active': 'the two week labels'
    },
    'index.html': {
      'cbsg.saved': 'your saved places and recent destinations', 'cbsg.recent': 'your saved places and recent destinations',
      'cbsg.voted': 'which reports you liked', theme: 'your theme choice', 'cbsg.device': 'the random vote code',
      'cbsg.handle': 'the name to credit', 'cbsg.active': 'the two week labels',
      'cbsg.migrated': 'when your places were brought over from the old address'
    }
  };
  for (const [file, keys] of Object.entries(reviewed)) {
    const source = read(file);
    // Keys may be wrapped in the per-channel storeKey() helper (tests/node/channel-storage.test.mjs).
    const used = new Set([
      ...[...source.matchAll(/localStorage\.(?:getItem|setItem|removeItem)\(\s*(?:storeKey\(\s*)?['"]([^'"]+)['"]/g)].map(match => match[1]),
      ...[...source.matchAll(/\bls(?:Get|Set)\(\s*['"]([^'"]+)['"]/g)].map(match => match[1]),
      // handoff.js reads through read('key'); the index.html receiver through get/put/merge('key') and a settings list.
      ...(file === 'handoff.js' ? [...source.matchAll(/\bread\('([^']+)'\)/g)].map(match => match[1]) : []),
      ...(file === 'index.html' ? [...source.matchAll(/\b(?:get|put|merge)\('([^']+)'|\[\['([^']+)'|\],\['([^']+)'/g)]
        .map(match => match[1] || match[2] || match[3]) : [])
    ]);
    for (const key of used) {
      assert.ok(key in keys, `${file} stores new on-device key "${key}": disclose it on what-we-collect.html and review it here`);
      assert.ok(english.includes(keys[key]), `page no longer describes ${file} key "${key}" ("${keys[key]}")`);
    }
    for (const key of Object.keys(keys)) assert.ok(used.has(key), `${file}: reviewed key "${key}" not found; is the key scan still working?`);
  }
  assert.ok(chinese.includes('两个周标签'), 'Chinese section must describe the on-device weekly-count record');
  assert.ok(chinese.includes('收藏的地点从旧网址转过来的时间') && chinese.includes('迁往 cyclingbuddysg.com'),
    'Chinese section must describe the domain move and its on-device record');
  // What the move carries and what it never carries, as the page says, in both languages.
  for (const phrase of ['in the part after the “#”', 'Browsers never send that part to any server', 'Nothing is deleted at the old address']) {
    assert.ok(english.includes(phrase), `English move section must say "${phrase}"`);
  }
  for (const phrase of ['“#”后面的部分', '浏览器从不把这部分发送给任何服务器', '旧网址上的资料不会被删除']) {
    assert.ok(chinese.includes(phrase), `Chinese move section must say "${phrase}"`);
  }
  assert.ok(!/indexedDB|document\.cookie/.test(['app.js', 'feedback.js', 'router.js'].map(read).join('\n')),
    'new storage mechanism (IndexedDB/cookies): update what-we-collect.html, which says the app sets no cookies');
});

test('feedback storage on the page matches the Worker schema', () => {
  const schema = read('worker/schema.sql');
  const columns = schema.match(/CREATE TABLE IF NOT EXISTS feedback \(([\s\S]*?)\);/)[1]
    .split('\n').map(line => line.trim().match(/^([a-z_]+)\s+[A-Z]/)?.[1]).filter(Boolean);
  assert.deepEqual(columns, ['id', 'created_at', 'kind', 'geometry', 'note', 'rating', 'contributor', 'app_version', 'status'],
    'feedback table changed: update the "If you send feedback" list on what-we-collect.html');
  // The hardened Worker reads the client IP for rate limiting, but only to derive a truncated, daily
  // re-keyed HMAC bucket, and no table has an IP column. The page says exactly that in both languages.
  const worker = read('worker/index.mjs');
  const tables = [...schema.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\);/g)];
  assert.deepEqual(tables.map(match => match[1]), ['feedback', 'vote', 'rate_limit']);
  for (const [, table, body] of tables) {
    assert.ok(!/\bip\b|addr|user_agent/i.test(body.replace(/--.*$/gm, '')), `${table} must not store an IP address or user agent`);
  }
  assert.ok(!/x-forwarded-for|x-real-ip/i.test(worker), 'the Worker reads a new IP header: review the page');
  assert.equal([...worker.matchAll(/cf-connecting-ip/gi)].length, 1, 'the client IP may be read in one place only');
  const bucket = worker.match(/async function networkBucket\([\s\S]*?\n\}/)?.[0] || '';
  assert.ok(bucket.includes("clientNetwork(request.headers.get('cf-connecting-ip'))")
    && bucket.includes('await hmacHex(secret, `cbsg-rate-limit-v1|${rule.scope}|${day}|${network}`)')
    && bucket.includes('digest.slice(0, 16)'), 'the IP must only feed the daily re-keyed, truncated rate-limit HMAC');
  for (const [text, phrase] of [[english, 'does not store your IP address'], [english, 'scrambled code made from the address'],
    [english, 'changes every day'], [chinese, '不保存你的 IP 地址'], [chinese, '加密代码'], [chinese, '每天更换']]) {
    assert.ok(text.includes(phrase), `page must say "${phrase}"`);
  }
});

test('the page is registered, linked from About, and loads nothing third-party', () => {
  const supplemental = JSON.parse(read('release/deployment-assets.json')).supplementalRuntimeAssets;
  for (const file of ['what-we-collect.html', 'what-we-collect.css', 'what-we-collect.js']) {
    assert.ok(supplemental.includes(file), `${file} must be a hashed, HTTP-verified deployment asset`);
  }
  const sw = read('sw.js');
  assert.ok(sw.includes("endsWith('/what-we-collect.html') ? 'what-we-collect.html'"),
    'sw.js must serve the page itself on navigation (not the map shell)');
  const url = 'https://cyclingbuddysg.com/what-we-collect.html';
  assert.ok(read('sitemap.xml').includes(`<loc>${url}</loc>`), 'sitemap.xml must list the page');
  assert.ok(read('llms.txt').includes(url), 'llms.txt must link the page');
  const about = read('index.html').match(/<div class="sheet" id="sheet"[\s\S]*?<div class="sheet" id="installSheet"/)[0];
  assert.ok(about.includes('href="what-we-collect.html"') && about.includes('href="what-we-collect.html#pledge"'),
    'About must link the page and the pledge');
  for (const [, value] of page.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
    if (value.startsWith('https://cyclingbuddysg.com/')) continue;     // canonical URL, not a fetch
    assert.ok(!/^(?:https?:)?\/\//i.test(value), `what-we-collect.html loads a third-party resource: ${value}`);
    assert.ok(fs.existsSync(new URL(`../../${value}`, import.meta.url)), `what-we-collect.html: missing asset ${value}`);
  }
  for (const file of ['what-we-collect.html', 'feedback.html']) {
    assert.ok(!/<script\b[^>]*goatcounter|goatcounter\.count/i.test(read(file)), `${file} must not load GoatCounter (the page says it sends no counts)`);
  }
  assert.ok(page.includes('id="pledge"') && chinese.includes('id="zh-pledge"'), 'free-forever pledge missing');
  assert.ok(/<article id="zh"[^>]*lang="zh-Hans"/.test(page), 'Chinese section must be marked lang="zh-Hans"');
  assert.ok(!/@|mailto:/i.test(page), 'contact is the feedback page only; no email address on the page');
});
