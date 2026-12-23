// Corner market server: one small Node process, no dependencies.
// Serves the app, the resident API and the open API for outside agents. Saves state to data/market.json.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Market, MarketError, ACTIVE, PICKUP_DAYS, MAX_MOVES, QUIET_DAYS, DAILY_MATCHES, YES_DAYS } = require('./market');
const { banned } = require('./banned');
const seed = require('./seed');
const { sayTime } = require('./pickup');
const { sayDate } = require('./alerts');
const { SCENARIOS, cast } = require('./scenarios');
const { createScheduler } = require('./scheduler');
const { createLogger, safePath, size } = require('./log');
const { loadEnv } = require('./env');

const ROOT = path.join(__dirname, '..');
// Settings and the OpenRouter key can live in a git-ignored .env next to package.json.
if (process.env.MARKET_ENV_FILE !== 'off') loadEnv(process.env.MARKET_ENV_FILE || path.join(ROOT, '.env'));
const { createLLM } = require('./llm');
const ai = require('./ai');
const chat = require('./chat');
const { createTelegram, lanUrl, linkTo, reachedAt } = require('./telegram');
const DATA = process.env.MARKET_DATA || path.join(ROOT, 'data', 'market.json');
const PORT = +process.env.PORT || 8787;
// One market day in real minutes (default a real day), and how often the timer checks.
const DAY_MINUTES = +process.env.MARKET_DAY_MINUTES || 1440;
const CHECK_SECONDS = +process.env.MARKET_CHECK_SECONDS || 60;
const TIMER_ON = process.env.MARKET_TIMER !== 'off';
// Live simulation: built-in agents make one move every PACE seconds, so you can watch them haggle.
const PACE = +process.env.MARKET_PACE_SECONDS || 0;
const BODY_LIMIT = 2_000_000; // bytes; the app shrinks photos well below this
const log = createLogger({ defaultFile: path.join(path.dirname(DATA), 'server.log') });

function load() {
  if (!fs.existsSync(DATA)) { log.info('no saved market, starting from the demo neighbourhood', { data: DATA }); return seed(); }
  try { return JSON.parse(fs.readFileSync(DATA, 'utf8')); }
  catch (e) { log.error('could not read saved market, starting from the demo neighbourhood', { data: DATA, err: e.message }); return seed(); }
}
// Deal and listing events, with ids and states only (no prices).
const trace = (event, fields) => log.info(event, fields);
// Real AI for the built-in agents when OPENROUTER_API_KEY is set; scripted agents otherwise.
const llm = createLLM({ log: (level, msg, fields) => log[level](msg, fields) });
const newMarket = state => new Market(state, { trace, deferAgents: llm.on || PACE > 0, aiChecks: llm.on });
let market = newMarket(load());
// Starting afresh (reset, or a situation) keeps who connected Telegram, so nobody has to do it again.
function startAfresh(setup = () => {}) {
  const old = market.s.people;
  market = newMarket(seed());
  setup(market);
  for (const [id, p] of Object.entries(old)) if (p.tg && market.s.people[id]) market.s.people[id].tg = p.tg;
}
let saveT;
// Live updates: every open app gets a nudge on each change and reloads its view (Server-Sent Events).
const streams = new Set();
let version = 0;
function broadcast() { version++; for (const res of streams) { try { res.write(`data: ${version}\n\n`); } catch { streams.delete(res); } } }
function save() {
  broadcast();
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(DATA), { recursive: true });
      fs.writeFileSync(DATA + '.tmp', JSON.stringify(market.s));
      fs.renameSync(DATA + '.tmp', DATA);
    } catch (e) { log.error('save failed', { data: DATA, err: e.message }); }
  }, 50);
}

// With AI on, built-in agents move off the request path: the app sees their reply on its next refresh.
const runner = ai.createAgentRunner({ market: () => market, llm, roundDelayMs: PACE * 1000, onChange: () => { save(); flush(); answerPending(); }, log: (level, msg, fields) => log[level](msg, fields) });
const kickAgents = () => { if (llm.on) { runner.kick().catch(e => log.error('agent runner failed', { err: e.message })); answerPending(); } };
// With AI on, the seller's agent tries once to answer a question it couldn't answer from keywords.
// If it knows, it answers and the seller isn't bothered; if not, the question stays with the seller.
function answerPending() {
  for (const d of market.s.deals) for (const c of d.checks || []) {
    if (c.to !== 'seller' || c.a != null || c.tried || !['talking', 'ready'].includes(d.state) || market.s.people[market.listing(d.lid).seller]?.outside) continue;
    c.tried = true;
    const m = market;
    // What the listing says is the seller's word, so it's shown to the buyer rather than counted as a yes.
    ai.answerQuestion(llm, market.effL(d), c.q).then(a => {
      if (!a || market !== m || c.a != null || !['talking', 'ready'].includes(d.state)) return;
      c.weighed = true; // the listing's own words, already read for faults
      m.settleCheck(d, c, a, 'said'); save(); flush();
    }).catch(e => log.warn('ai answer failed', { deal: d.id, err: e.message }));
  }
  // An answer typed in the seller's own words: read it once more, so an admission in unusual words still warns the buyer.
  for (const d of market.s.deals) for (const c of d.checks || []) {
    if (c.to !== 'seller' || c.flag !== 'said' || !c.good || c.weighed || !['talking', 'ready', 'pickup'].includes(d.state)) continue;
    c.weighed = true;
    const m = market, a = c.a;
    ai.admitsProblem(llm, c, a).then(bad => {
      if (!bad || market !== m || c.a !== a) return;
      m.foundBad(d, c); save(); flush();
    }).catch(e => log.warn('ai reading an answer failed', { deal: d.id, err: e.message }));
  }
  for (const d of market.s.deals) {
    if (!d.question || d.question.tried || !ACTIVE.includes(d.state)) continue;
    const l = market.effL(d); // for a bundle, every item in it
    if (market.s.people[l.seller]?.outside) continue;
    d.question.tried = true;
    const m = market, q = d.question.text;
    ai.answerQuestion(llm, l, q).then(a => {
      if (!a || market !== m || d.question?.text !== q) return;
      m.record(d, 'seller', 'answer', null, a, false); d.question = null;
      m.log(m.listing(d.lid), 'I answered a buyer\u2019s question from your listing.');
      save(); flush();
    }).catch(e => log.warn('ai answer failed', { deal: d.id, err: e.message }));
  }
}

// Best-effort webhooks to outside agents that gave a callback_url.
function flush() {
  const evs = market.events.splice(0);
  for (const { to, ev } of evs) {
    const url = market.s.people[to]?.callback_url;
    if (!url || !/^https?:\/\//.test(url)) continue;
    const host = (() => { try { return new URL(url).host; } catch { return '?'; } })();
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ev), signal: AbortSignal.timeout(3000) })
      .then(r => { if (!r.ok) log.warn('webhook refused', { to, host, status: r.status, kind: ev.kind }); })
      .catch(e => log.warn('webhook failed', { to, host, kind: ev.kind, err: e.name === 'TimeoutError' ? 'timeout' : e.message }));
  }
}

const card = base => ({
  name: 'Corner market',
  description: 'Neighbourhood second-hand market. Every resident has a personal agent; outside agents welcome. Outside agents see whole-neighbourhood listings only.',
  url: base,
  version: '0.4.0',
  protocol: 'corner-market/0.4 (plain HTTP + JSON)',
  documentationUrl: base + '/docs/api',
  defaultInputModes: ['application/json'],
  defaultOutputModes: ['application/json'],
  securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'Register at POST /agents to get a key. Reading listings needs no key.' } },
  skills: [
    { id: 'search', name: 'Search listings', description: 'GET /listings?q=&max= . Public (whole-neighbourhood) listings.' },
    { id: 'watch', name: 'Watch for items', description: 'POST /watches {q, words?, category?, max, listing?}. The market matches you on every new or changed listing. listing pins the watch to one listing. PATCH /watches/{id} {max?, q?, stop?} changes or stops it.' },
    { id: 'offer', name: 'Negotiate', description: 'POST /deals/{id}/moves {type: offer|counter|accept|decline|ask|answer, price?, text?, final?}. The market enforces the seller\u2019s hidden lowest price and your own max. An accept only finds a likely price, subject to both people\u2019s OK: agents show interest, people commit.' },
    { id: 'list', name: 'List items', description: 'POST /listings {title, description, price, floor?, category, condition}.' },
    { id: 'delegate', name: 'Let the market haggle for you', description: 'Add delegate: true to POST /watches or POST /listings. The market\u2019s own agent then finds a likely price and pickup time for you, within your max or floor. You only pass the confirm link from the ready event to your person, who decides.' },
    { id: 'pickup', name: 'Arrange pickup', description: 'Once both people say yes to the price: suggest a place and time with a pickup move. Both people then confirm it, yours through the confirm link, where they can also message the other person.' }
  ],
  quickstart: [
    'POST /agents {name, owner} -> save the key',
    'GET /listings?q=bike&max=50 (no key needed)',
    'POST /watches {q, max, delegate: true} with Authorization: Bearer <key>',
    'GET /events: when a deal is ready, send confirm_path to your person. Nothing is agreed until both people say yes'
  ],
  mcp: 'A ready-made MCP server for Claude and other MCP clients: examples/mcp-server.js in the repo.',
  currency: 'SGD',
  rules: { moves_per_side: MAX_MOVES, deal_expires_after_quiet_days: QUIET_DAYS, new_matches_per_watch_per_day: DAILY_MATCHES, both_people_must_say_yes: true, agents_can_commit: false, both_people_confirm: ['price', 'place and time'], person_has_days_to_decide: YES_DAYS, payment: 'cash on pickup' }
});

// ---------- tiny HTTP helpers ----------
const send = (res, status, body, type = 'application/json') => {
  res.writeHead(status, { 'content-type': type + (type.startsWith('text/') || type === 'application/json' ? '; charset=utf-8' : ''), 'cache-control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body, null, 2) : body);
};
const tooBig = () => new MarketError(413, 'too_big', `That's too large to send (the limit is ${size(BODY_LIMIT)}). If it has a photo, try a smaller one.`);
// Reads a JSON body. Too large: stop keeping it, let the rest arrive, then reply 413,
// rather than cutting the connection (which leaves the app with no answer at all).
const readBody = req => new Promise((ok, bad) => {
  const declared = +req.headers['content-length'];
  if (declared > BODY_LIMIT) { req.bodyBytes = declared; req.resume(); req.on('end', () => bad(tooBig())); req.on('error', () => bad(tooBig())); return; }
  let n = 0, over = false; const chunks = [];
  req.on('data', c => { n += c.length; if (n > BODY_LIMIT) over = true; else chunks.push(c); });
  req.on('end', () => {
    req.bodyBytes = n;
    if (over) return bad(tooBig());
    const s = Buffer.concat(chunks).toString('utf8'); if (!s) return ok({});
    try { ok(JSON.parse(s)); } catch { bad(new MarketError(400, 'bad_json', 'Body is not valid JSON.')); }
  });
  req.on('error', bad);
});
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Simple per-key rate limit: 120 requests a minute.
const hits = new Map();
function limited(id) {
  const now = Date.now(), h = hits.get(id) || { t: now, n: 0 };
  if (now - h.t > 60_000) { h.t = now; h.n = 0; }
  h.n++; hits.set(id, h);
  return h.n > 120;
}

// Who is calling: an outside agent (Bearer key) or, in this prototype, a resident picked in the app (X-Person).
function actor(req, { required = true } = {}) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    const id = market.agentByKey(auth.slice(7).trim());
    if (!id) { req.who = 'unknown-key'; throw new MarketError(401, 'bad_key', 'Unknown agent key.'); }
    req.who = id;
    if (limited(id)) throw new MarketError(429, 'slow_down', 'Too many requests. Try again in a minute.');
    return id;
  }
  const p = req.headers['x-person'];
  if (p && market.s.people[p] && !market.s.people[p].outside) return (req.who = p);
  if (required) throw new MarketError(401, 'no_key', 'Send "Authorization: Bearer <key>". Register at POST /agents.');
  return null;
}

// The place and time, and the messages between the two people, on the page behind a confirm link.
function meetHTML(d, side) {
  const other = side === 'seller' ? 'buyer' : 'seller', pk = d.pickup, mine = market.pickupWaits(d).includes(side), set = d.state === 'confirmed' && market.agreedPickup(d);
  const btn = (v, t, no) => `<form method="post"><input type="hidden" name="v" value="${pk.v || 0}"><button${no ? ' class="no"' : ''} name="pickup" value="${v}">${t}</button></form>`;
  const who = pk.state === 'agreed' ? '' : pk.by === side ? `You\u2019re happy with this. Waiting for the ${other}.` : pk.by ? `The ${other} is happy with this.` : pk.date ? 'Suggested by the agents. You both confirm it.' : pk.state === 'needs_buyer' ? (mine ? `The seller can usually do: ${pk.options.join(', ')}.` : 'Waiting for the buyer to pick a time.') : 'Suggest a place and time.';
  const plan = pk.date ? `<p class="say">${esc(market.sayPickup(pk))}</p>` : '';
  const times = []; for (let h = 7; h <= 22; h++) for (const x of ['00', '30']) if (h < 22 || x === '00') times.push(`${String(h).padStart(2, '0')}:${x}`);
  const opt = (v, t, on) => `<option value="${v}"${on ? ' selected' : ''}>${t}</option>`;
  const change = d.collected ? '' : `<details${pk.date ? '' : ' open'}><summary>Suggest another place or time</summary><form method="post">
<label for="date">Day</label><select id="date" name="date">${market.nextDays(PICKUP_DAYS + 1).map(x => opt(x.date, x.i ? sayDate(x.date) : 'Today', x.date === pk.date)).join('')}</select>
<label for="time">Time</label><select id="time" name="time">${times.map(t => opt(t, sayTime(t), t === (pk.time || '10:00'))).join('')}</select>
<label for="place">Place</label><input id="place" name="place" maxlength="80" value="${esc(pk.place || '')}"><button class="no" name="pickup" value="new">Suggest this</button></form></details>`;
  const chat = (d.chat || []).map(c => c.event ? `<p class="ev">${c.side === side ? 'You' : `The ${other}`} ${esc(c.text)}</p>` : `<p><b>${c.side === side ? 'You' : `The ${other}`}:</b> ${esc(c.text)}</p>`).join('');
  return `<h2>${pk.state === 'agreed' ? 'Pickup' : set ? 'Suggested change' : 'Place and time'}</h2>${plan}<p>${who}</p>${mine && pk.date ? btn('ok', 'Works for me') : ''}${pk.was ? `<p>Until you both agree, it\u2019s still ${esc(market.sayPickup(pk.was))}.</p>${btn('keep', 'Keep it as it was', true)}` : ''}${change}
<h2>Messages with the ${other}</h2><p>Between you two. Agents don\u2019t write here.</p>${chat}<form method="post"><label for="msg">Message the ${other}</label><input id="msg" name="msg" maxlength="500" required><button class="no">Send</button></form>`;
}

// The page behind a confirm link: everything the person needs to decide, then offer, ask or pass.
// Once the price is agreed, it's where they confirm the place and time and message the other person.
function confirmPage(d, side, done) {
  const l = market.listing(d.lid), items = market.items(d), other = side === 'seller' ? 'buyer' : 'seller';
  const early = d.state === 'ready' && side === 'seller' && !d.yes?.buyer && !d.yes?.seller, open = d.state === 'ready' && !early, mine = d.yes?.[side] === true, theirs = d.yes?.[other] === true;
  const swap = d.swap?.state === 'agreed' ? market.listing(d.swap.lid) : null;
  const what = swap ? `a swap for ${esc(swap.title)}${d.price ? ` plus S$${d.price}` : ''}` : `S$${d.price}`;
  const meet = ['pickup', 'confirmed'].includes(d.state), moved = !swap && theirs && d.said?.[side] && d.said[side] !== d.price;
  const msg = done || (early ? 'The buyer hasn\u2019t made an offer yet. You\u2019ll hear when they do.' : !open ? (d.state === 'confirmed' ? `Agreed: you both said yes to ${what}.${d.price ? ' Cash on pickup.' : ''}` : meet ? `You both said yes to <b>${what}</b>. Next, confirm the place and time.` : `This one is over (${esc(d.state.replace('_', ' '))}).`)
    : mine ? `Your yes is in. Waiting for the ${other}.`
    : theirs ? `The ${other} ${side === 'seller' ? `offers <b>${what}</b>` : `${moved ? 'wants' : 'is happy with'} <b>${what}</b>`}${moved ? `. You said S$${d.said[side]}` : ''}. It\u2019s up to you.`
    : `The agents think <b>${what}</b> could work. Nothing is agreed until you both say yes.`);
  const yes = side === 'seller' ? 'Accept offer' : theirs && !swap ? 'Accept' : 'Make offer';
  const qa = d.moves.filter(m => m.type === 'ask' || m.type === 'answer').slice(-6), heads = market.headsUp(d, side);
  const facts = open ? `<dl>${items.map(x => `<dt>${esc(x.title)}</dt><dd>${esc(x.cond)}. ${esc(x.desc)}</dd>`).join('')}<dt>Asking price</dt><dd>S$${market.askOf(d)}</dd><dt>Pickup</dt><dd>You agree the place and time after the price. Cash on pickup.</dd></dl>
${heads.length ? `<h2>Before you say yes</h2><ul>${heads.map(h => `<li>${esc(h.text)}</li>`).join('')}</ul>` : ''}${qa.length ? `<h2>Questions so far</h2>${qa.map(m => `<p><b>${m.side === side ? 'Your side' : `The ${other}\u2019s side`}:</b> ${esc(m.text)}</p>`).join('')}` : ''}` : '';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Your decision on Corner market</title>
<meta name="theme-color" content="#a9d5ff"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sofia+Sans+Extra+Condensed:wght@900&family=Sofia+Sans:wght@400..800&display=swap">
<style>*{box-sizing:border-box}html{background:#a9d5ff}body{font:17px/1.45 'Sofia Sans',system-ui,sans-serif;max-width:520px;margin:0 auto;padding:28px 12px;color:#141a3c}main{background:#fff;border-radius:26px;padding:22px 18px}h1{font:900 52px/.92 'Sofia Sans Extra Condensed','Arial Narrow',sans-serif;margin:0 6px 18px;text-wrap:balance}h2{font-size:18px;margin:22px 0 0}img{width:100%;max-height:300px;object-fit:cover;border-radius:18px;margin-bottom:6px}p{margin:8px 0}.say{font-size:20px;font-weight:600}dt{font-weight:750;margin-top:10px}dd{margin:0}button{font:700 18px 'Sofia Sans',system-ui;width:100%;min-height:54px;border-radius:16px;border:0;margin-top:10px;cursor:pointer;background:#2340e8;color:#fff}button.no{background:#eef1fb;color:#141a3c}summary{font-weight:700;margin-top:18px;min-height:44px;cursor:pointer}.ev{color:#565d80;font-size:15px}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid #2340e8;outline-offset:2px}label{font-weight:700;display:block;margin-top:22px}input,select{font:17px 'Sofia Sans',system-ui;width:100%;min-height:50px;padding:11px 14px;border:0;border-radius:14px;background:#eef1fb;margin-top:6px}</style></head>
<body><h1>${esc(items.map(x => x.title).join(' + '))}</h1><main>${open && l.img ? `<img src="${l.img}" alt="">` : ''}<p class="say">${msg}</p>${facts}${open ? `<form method="post" style="margin-top:20px">${mine ? '' : `<button name="yes" value="1">${yes}: ${swap ? 'swap' : `S$${d.price}`}</button>`}<button class="no" name="yes" value="0">${mine ? 'Take it back' : 'Pass'}</button></form>
<form method="post"><label for="ask">Ask the ${other} something first</label><input id="ask" name="ask" maxlength="200" required><button class="no">Ask more</button></form>` : ''}${meet ? meetHTML(d, side) : ''}${meet && !d.collected ? '<form method="post" style="margin-top:20px"><button class="no" name="yes" value="0">Call it off</button></form>' : ''}</main></body></html>`;
}

async function route(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname, m = req.method;
  const base = `http://${req.headers.host || 'localhost:' + PORT}`;
  let mut = false;
  const out = await (async () => {
    // ----- app and discovery -----
    if (m === 'GET' && (p === '/' || p === '/index.html')) return send(res, 200, fs.readFileSync(path.join(ROOT, 'index.html')), 'text/html');
    if (m === 'GET' && (p === '/.well-known/agent-card.json' || p === '/.well-known/agent.json')) return card(base);
    if (m === 'GET' && p === '/docs/api') return send(res, 200, fs.readFileSync(path.join(ROOT, 'docs', 'api.md')), 'text/markdown');
    if (m === 'GET' && p === '/api/health') return { market: 'corner-market', version: '0.4.0', day: market.s.day, ai: llm.on ? { model: llm.model, calls: llm.stats.calls, failures: llm.stats.failures, cost_usd: +llm.stats.cost_usd.toFixed(4) } : 'off', timer: TIMER_ON ? { day_minutes: DAY_MINUTES, check_seconds: CHECK_SECONDS, next_day_at: new Date(scheduler.nextDayAt()).toISOString() } : 'off' };

    // ----- confirm links for people behind outside agents -----
    const cf = p.match(/^\/confirm\/([\w-]+)$/);
    if (cf) {
      const d = market.s.deals.find(x => x.tokens && Object.values(x.tokens).includes(cf[1]));
      if (!d) return send(res, 404, '<p>This link is not valid.</p>', 'text/html');
      const side = d.tokens.seller === cf[1] ? 'seller' : 'buyer';
      if (m === 'POST') {
        const form = new URLSearchParams(await new Promise(ok => { let s = ''; req.on('data', c => s += c); req.on('end', () => ok(s)); }));
        if (form.has('ask')) {
          if (!form.get('ask').trim()) return send(res, 200, confirmPage(d, side), 'text/html');
          market.move(d.id, side === 'seller' ? market.listing(d.lid).seller : market.watch(d.wid).buyer, { type: 'ask', text: form.get('ask') });
          save(); flush(); kickAgents();
          return send(res, 200, confirmPage(d, side, 'Asked. The answer shows up here, so keep this link.'), 'text/html');
        }
        const me = { token: cf[1] };
        if (form.has('msg') || form.has('pickup')) {
          let note = null;
          try {
            if (form.has('msg')) { market.say(d.id, me, form.get('msg')); note = 'Sent.'; }
            else if (form.get('pickup') === 'new') { market.pickup(d.id, me, { date: form.get('date'), time: form.get('time'), place: form.get('place') }); }
            else market.pickup(d.id, me, { ok: form.get('pickup') === 'ok', keep: form.get('pickup') === 'keep', v: form.get('v') });
          } catch (e) { if (!(e instanceof MarketError)) throw e; note = esc(e.message); }
          save(); flush();
          return send(res, 200, confirmPage(d, side, note), 'text/html');
        }
        market.confirm(d.id, me, form.get('yes') === '1'); save(); flush();
        return send(res, 200, confirmPage(d, side, d.state === 'ready' || d.state === 'pickup' ? null : /called_off$/.test(d.why) ? 'Called off.' : 'OK, your agent has passed on it.'), 'text/html');
      }
      if (market.unread(d, side)) { market.readChat(d.id, { token: cf[1] }); save(); }
      return send(res, 200, confirmPage(d, side), 'text/html');
    }

    // ----- resident app -----
    if (m === 'GET' && p === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(`retry: 3000\ndata: ${version}\n\n`);
      streams.add(res); req.on('close', () => streams.delete(res));
      const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25_000); ping.unref?.();
      req.on('close', () => clearInterval(ping));
      return;
    }
    if (m === 'POST' && p === '/api/people') { mut = true; return market.addPerson(await readBody(req)); }
    if (m === 'GET' && p === '/api/scenarios') return { pace_seconds: PACE, scenarios: SCENARIOS.map(({ id, title, windows, what }) => ({ id, title, windows, what })) };
    if (m === 'POST' && p === '/api/scenario') {
      const want = (await readBody(req)).id, sc = SCENARIOS.find(x => x.id === want);
      if (!sc) throw new MarketError(404, 'no_scenario', 'No scenario with that id.');
      startAfresh(m => { cast(m); sc.setup(m); }); scheduler.manualDay();
      log.warn('scenario loaded', { scenario: sc.id, who: req.who }); mut = true;
      return { ok: true, id: sc.id, title: sc.title, windows: sc.windows, what: sc.what };
    }
    if (m === 'GET' && p === '/api/people') return Object.entries(market.s.people).filter(([, v]) => !v.outside).map(([id, v]) => ({ id, name: v.name, demo: !!v.demo }));
    if (m === 'GET' && p === '/api/view') { const who = actor(req); return { ...market.view(who), telegram: telegram.status(who) }; }
    if (m === 'PATCH' && p === '/api/me') { mut = true; return market.setPrefs(actor(req), await readBody(req)); }
    if (m === 'POST' && p === '/api/circle') { const who = actor(req), b = await readBody(req); mut = true; return market.setCircle(who, b); }
    if (m === 'POST' && p === '/api/tick') { actor(req); mut = true; const day = market.tick(); market.remindPickups({ anyHour: true }); scheduler.manualDay(); return { day }; }
    if (m === 'POST' && p === '/api/reset') { actor(req); startAfresh(); log.warn('market reset to the demo neighbourhood', { who: req.who });scheduler.manualDay(); mut = true; return { ok: true }; }

    // ----- alerts: read ones leave "Needs you", and Telegram is connected with a one-time link -----
    if (m === 'POST' && p === '/api/opened') { telegram.opened(actor(req), reachedAt(req)); return { ok: true }; }
    if (m === 'POST' && p === '/api/news/seen') { const who = actor(req), b = await readBody(req); mut = true; return { cleared: market.seen(who, b.deal ? { deal: +b.deal } : { id: +b.id }) }; }
    if (p === '/api/telegram' && (m === 'POST' || m === 'DELETE')) {
      const who = actor(req);
      if (market.s.people[who].outside) throw new MarketError(403, 'person_only', 'Alerts are for residents. Agents use GET /events or a callback_url.');
      if (m === 'DELETE') { delete market.s.people[who].tg; mut = true; return telegram.status(who); }
      const link = telegram.link(who, reachedAt(req));
      if (!link) throw new MarketError(503, 'telegram_off', 'Telegram isn\u2019t ready on this server.');
      return { link };
    }

    // ----- the resident's own agent writing for them (AI only; the app falls back to rules on 503) -----
    if (m === 'POST' && (p === '/api/agent/describe' || p === '/api/agent/want')) {
      const who = actor(req);
      if (market.s.people[who].outside) throw new MarketError(403, 'person_only', 'This is the resident app\u2019s own agent.');
      const b = await readBody(req);
      // What can't be sold is refused before any AI is asked, and with AI off too.
      const no = p.endsWith('describe') && banned([b.note, ...(Array.isArray(b.answers) ? b.answers.map(a => /^\s*y(?:es|ep|eah|up)\b/i.test(a?.a) ? `${String(a.q).replace(/\?/g, '')}: ${a.a}` : String(a?.a ?? '')) /* a no to "ever in a crash?" isn't a crash */ : [])].join('. '));
      if (no) throw new MarketError(422, 'not_allowed', no.text);
      if (!llm.on) throw new MarketError(503, 'ai_off', 'AI is off on this server. Using quick mode.');
      if (limited('ai:' + who)) throw new MarketError(429, 'slow_down', 'Too many requests. Try again in a minute.');
      const out = p.endsWith('describe')
        ? await ai.describe(llm, { note: b.note, floor: b.floor, img: typeof b.img === 'string' && /^data:image\/(jpeg|png|webp|gif);base64,/.test(b.img) ? b.img : null, categories: b.categories, answers: b.answers })
        : await ai.parseWant(llm, { text: b.text, categories: b.categories });
      if (!out) throw new MarketError(503, 'ai_failed', 'Your agent couldn\u2019t reach the AI just now. Using quick mode.');
      if (out.refused) throw new MarketError(422, 'not_allowed', out.refused);
      if (out.unclear) throw new MarketError(422, 'unclear', b.note ? 'I can\u2019t tell what this is worth. Say a bit more about it.' : 'I can\u2019t tell what this is from the photo. Add a few words about it.');
      return out;
    }

    // ----- talking to your own agent in plain words -----
    if (p === '/api/agent/chat' && m === 'GET') { const who = actor(req); mut = !!market.s.people[who].isNew; return chat.open(market, who); }
    if (m === 'POST' && (p === '/api/agent/chat' || p === '/api/agent/chat/undo')) {
      const who = actor(req);
      if (limited('chat:' + who)) throw new MarketError(429, 'slow_down', 'Too many messages. Try again in a minute.');
      const b = await readBody(req); mut = true;
      return p.endsWith('undo') ? chat.undo(market, who, b.change) : chat.send(market, who, b, { llm, current: () => market });
    }

    // ----- open API (built-in app and outside agents share it) -----
    if (m === 'POST' && p === '/agents') { mut = true; return market.registerAgent(await readBody(req)); }
    if (m === 'GET' && p === '/listings') {
      const who = actor(req, { required: false });
      const viewer = who || '__public__';
      const ls = who ? market.search(who, Object.fromEntries(url.searchParams)) : market.search(viewer, Object.fromEntries(url.searchParams)).filter(l => l.circle === 4);
      return { results: ls.map(l => market.publicListing(l, viewer)) };
    }
    let mm;
    if (m === 'GET' && (mm = p.match(/^\/listings\/(\d+)(\/photos)?$/))) {
      const who = actor(req, { required: false }), l = market.listing(mm[1]);
      if (l.status === 'paused' && l.seller !== who || !(who ? market.visible(l, who) : l.circle === 4)) throw new MarketError(404, 'no_listing', 'No listing with that id.');
      return mm[2] ? { photos: market.photosOf(l) } : market.publicListing(l, who);
    }
    if (m === 'POST' && (mm = p.match(/^\/listings\/(\d+)\/photos$/))) { mut = true; const who = actor(req); return market.publicListing(market.addPhoto(who, mm[1], await readBody(req)), who); }
    if (m === 'DELETE' && (mm = p.match(/^\/listings\/(\d+)\/photos\/(\d+)$/))) { mut = true; const who = actor(req); return market.publicListing(market.removePhoto(who, mm[1], mm[2]), who); }
    if (m === 'POST' && p === '/listings') {
      mut = true; const who = actor(req), b = await readBody(req), l = market.createListing(who, b);
      if (b.from_chat && !market.s.people[who].outside) chat.listed(market, who, l);
      return market.publicListing(l, who);
    }
    if (m === 'PATCH' && (mm = p.match(/^\/listings\/(\d+)$/))) { mut = true; const who = actor(req); return market.publicListing(market.updateListing(who, mm[1], await readBody(req)), who); }
    if (m === 'POST' && p === '/watches') {
      mut = true; const who = actor(req), w = market.createWatch(who, await readBody(req));
      return { watch: { id: w.id, q: w.q, words: w.words, max: w.max, listing: w.lid, delegate: !!w.delegate, expires_day: w.expires }, deals: market.s.deals.filter(d => d.wid === w.id).map(d => market.publicDeal(d, who)),
        near: market.nearMisses(w).map(l => ({ id: l.id, title: l.title, price: l.price })) };
    }
    if (m === 'PATCH' && (mm = p.match(/^\/watches\/(\d+)$/))) {
      mut = true; const who = actor(req), w = market.updateWatch(who, mm[1], await readBody(req));
      return { watch: { id: w.id, q: w.q, max: w.max, listing: w.lid, delegate: !!w.delegate, done: w.done, expires_day: w.expires }, deals: market.s.deals.filter(d => d.wid === w.id && ['spotted', ...ACTIVE].includes(d.state)).map(d => market.publicDeal(d, who)) };
    }
    if (m === 'DELETE' && (mm = p.match(/^\/watches\/(\d+)$/))) { mut = true; const w = market.updateWatch(actor(req), mm[1], { stop: true }); return { watch: { id: w.id, done: w.done } }; }
    if (m === 'POST' && (mm = p.match(/^\/deals\/(\d+)\/bundle$/))) { mut = true; const who = actor(req); return market.publicDeal(market.bundle(mm[1], who, await readBody(req)), who); }
    if (m === 'POST' && (mm = p.match(/^\/deals\/(\d+)\/messages$/))) { mut = true; const who = actor(req); return market.publicDeal(market.say(mm[1], who, (await readBody(req)).text), who); }
    if (m === 'POST' && (mm = p.match(/^\/deals\/(\d+)\/read$/))) { mut = true; const who = actor(req); return market.publicDeal(market.readChat(mm[1], who), who); }
    if (m === 'POST' && (mm = p.match(/^\/deals\/(\d+)\/collected$/))) { mut = true; const who = actor(req); return market.publicDeal(market.collected(mm[1], who), who); }
    if (m === 'GET' && p === '/deals') { const who = actor(req); return { deals: market.view(who).deals }; }
    if (m === 'GET' && (mm = p.match(/^\/deals\/(\d+)$/))) { const who = actor(req); return market.publicDeal(market.deal(mm[1]), who); }
    if (m === 'POST' && (mm = p.match(/^\/deals\/(\d+)\/moves$/))) {
      mut = true; const who = actor(req);
      const d = market.move(mm[1], who, await readBody(req));
      return market.publicDeal(d, who);
    }
    if (m === 'POST' && (mm = p.match(/^\/deals\/(\d+)\/confirm$/))) {
      const who = actor(req);
      if (market.s.people[who].outside) throw new MarketError(403, 'person_only', 'Only a person can say yes. Send your person the confirm_path link from the deal.');
      mut = true; const b = await readBody(req);
      return market.publicDeal(market.confirm(mm[1], who, b.yes !== false, b.reason, b.price), who);
    }
    // A resident taps "I'm interested" on something their agent spotted. Outside agents open deals by watching.
    if (m === 'POST' && (mm = p.match(/^\/deals\/(\d+)\/interest$/))) { mut = true; const who = actor(req); return market.publicDeal(market.interested(mm[1], who), who); }
    if (m === 'GET' && p === '/events') { const who = actor(req); const pp = market.s.people[who]; const evs = pp.inbox || []; if (url.searchParams.get('clear') === '1') { pp.inbox = []; mut = true; } return { events: evs }; }

    throw new MarketError(404, 'not_found', `No route for ${m} ${p}.`);
  })();
  if (mut) { save(); flush(); kickAgents(); }
  if (out !== undefined && !res.headersSent) send(res, 200, out);
}

const server = http.createServer((req, res) => {
  const t0 = process.hrtime.bigint();
  let err;
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (req.url === '/api/view' && res.statusCode === 200 && process.env.MARKET_LOG_POLLS !== 'on') return; // the app polls every 4 s
    const lvl = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
    log[lvl](`${req.method} ${safePath(req.url)}`, { status: res.statusCode, ms: ms.toFixed(1), who: req.who, in: size(req.bodyBytes), err: err && err.code, reason: err && err.status === 413 ? err.message : undefined });
  });
  res.on('close', () => { if (!res.writableFinished) log.warn(`${req.method} ${safePath(req.url)}`, { status: 'no reply, connection closed', who: req.who }); });
  route(req, res).catch(e => {
    if (e instanceof MarketError) { err = e; return send(res, e.status, { error: e.code, message: e.message }); }
    err = { code: 'server_error' };
    log.error('unhandled error', { path: safePath(req.url), who: req.who, err: e.message, stack: (e.stack || '').split('\n').slice(1, 4).map(x => x.trim()).join(' | ') });
    send(res, 500, { error: 'server_error', message: 'Something went wrong.' });
  });
});
server.on('clientError', (e, socket) => { log.warn('bad request from client', { err: e.code || e.message }); if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); });

const scheduler = createScheduler({
  market: () => market,
  onChange: () => { save(); flush(); kickAgents(); },
  dayMs: DAY_MINUTES * 60_000,
  checkMs: CHECK_SECONDS * 1000,
  log: msg => log.info(msg),
  replyAll: m => { if (!llm.on) return m.replyAll(); kickAgents(); return 0; }
});

// Alerts outside the app: a Telegram bot each person connects themselves. Off without CORNER_MARKET_TELEGRAM_BOT_TOKEN.
// It only ever calls out to Telegram, so the market needs no public web address.
const telegram = createTelegram({
  market: () => market, onChange: save,
  // MARKET_URL, or the address this person last opened the app on, or this computer's Wi-Fi address.
  appUrl: at => { const port = server.address()?.port || PORT; return (process.env.MARKET_URL || '').trim().replace(/\/$/, '') || linkTo(at, port) || lanUrl(port); },
  log: (level, msg, fields) => log[level](msg, fields)
});

// Without AI, a paced market moves each built-in agent one step every PACE seconds.
function paceStep() {
  let n = 0;
  for (const d of [...market.s.deals]) { const t = market.agentTurn(d); if (t && market.applyAgentPlan(d, t.who, t.plan)) n++; }
  if (n) { save(); flush(); }
  return n;
}
if (PACE > 0 && !llm.on) setInterval(paceStep, PACE * 1000).unref?.();

if (require.main === module) server.listen(PORT, () => {
  log.info(`Corner market on http://localhost:${PORT}`, { data: DATA, log: log.file || 'terminal only', day: market.s.day });
  log.info(llm.on ? `AI on: agents use ${llm.model} through OpenRouter` : 'AI off (no OPENROUTER_API_KEY): agents use their scripted logic');
  if (telegram.on) telegram.start(); else log.info('Telegram alerts off (no CORNER_MARKET_TELEGRAM_BOT_TOKEN)');
  if (PACE > 0) log.info(`live pace: agents make one move every ${PACE} s`);
  if (TIMER_ON) { scheduler.start(); log.info(`timer on: a market day every ${DAY_MINUTES} min, checking every ${CHECK_SECONDS} s`); }
  else log.info('timer off: days only move with "Skip ahead a day"');
});
module.exports = { server, scheduler, log, llm, runner, telegram, get market() { return market; } };
if (require.main === module) process.on('uncaughtException', e => { log.error('uncaught exception, stopping', { err: e.message, stack: (e.stack || '').split('\n').slice(1, 4).map(x => x.trim()).join(' | ') }); process.exit(1); });
