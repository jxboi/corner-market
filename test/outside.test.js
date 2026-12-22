'use strict';
// Outside agents plugging in: delegate (the market's agent haggles for them), the MCP server and the example bot.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { Market } = require('../server/market');
const seed = require('../server/seed');

// A real buyer who taps "I'm interested" on whatever their agent spots.
const keen = (m, who, b) => { const w = m.createWatch(who, b); for (const d of m.s.deals.filter(x => x.wid === w.id && x.state === 'spotted')) m.interested(d.id, who); return w; };
const fresh = () => new Market(seed());
const talk = m => { for (let i = 0; i < 30 && m.replyAll(); i++); };
const kettle = { title: 'Retro kettle', desc: 'Cream enamel kettle, whistles.', price: 24, floor: 18, cat: 'Home', cond: 'Used, good', circle: 4, compete: true };

test('delegate (buyer): one watch call, the market\u2019s agent haggles within max; the person still confirms the price, then the place and time', () => {
  const m = fresh();
  const { agent_id } = m.registerAgent({ name: 'bot', owner: 'Ada' });
  const l = m.createListing('you', kettle);
  const w = m.createWatch(agent_id, { q: 'kettle', max: 21, delegate: true });
  talk(m);
  const d = m.s.deals.find(x => x.wid === w.id && x.lid === l.id);
  assert.equal(d.state, 'ready', 'the agents agreed without the outside agent making a move');
  assert.ok(d.price >= 18 && d.price <= 21, `price ${d.price} is within both limits`);
  assert.ok(d.moves.some(x => x.side === 'buyer' && x.type === 'offer'), 'the market\u2019s agent made the buyer\u2019s offers');
  assert.equal(d.pickup, undefined, 'no pickup before the price is agreed');
  const inbox = m.s.people[agent_id].inbox;
  const agreed = inbox.find(e => e.kind === 'ready');
  assert.ok(agreed?.confirm_path, 'the outside agent gets a confirm link for its person');
  assert.notEqual(d.yes.buyer, true, 'no one says yes for the outside agent\u2019s person');
  for (const x of d.moves) assert.doesNotMatch(x.text || '', /top price|my max|most (I|we) can/i, 'the buyer\u2019s top price is never given away');
  m.confirm(d.id, 'you', true); m.confirm(d.id, { token: d.tokens.buyer }, true);
  assert.equal(d.pickup.state, 'suggested', 'one of Robin\u2019s times, but nobody said yes for either person');
  assert.ok(m.s.people[agent_id].inbox.some(e => e.kind === 'pickup' && e.confirm_path));
  m.pickup(d.id, 'you', { ok: true });
  m.pickup(d.id, { token: d.tokens.buyer }, { ok: true });
  assert.equal(d.state, 'confirmed');
});

test('delegate (seller): an outside agent\u2019s listing is haggled by the market\u2019s agent, never below its floor', () => {
  const m = fresh();
  const { agent_id } = m.registerAgent({ name: 'shopbot', owner: 'Corner shop' });
  const l = m.createListing(agent_id, { ...kettle, title: 'Enamel kettle', floor: 20, delegate: true });
  assert.equal(m.publicListing(l, agent_id).delegate, true);
  keen(m, 'alex', { listing: l.id, max: 30 });
  talk(m);
  const d = m.s.deals.find(x => x.lid === l.id);
  assert.equal(d.state, 'ready');
  assert.ok(d.price >= 20, `price ${d.price} is not below the floor`);
  assert.ok(d.moves.some(x => x.side === 'seller' && ['counter', 'accept'].includes(x.type)), 'the market\u2019s agent answered for the shop');
  for (const x of d.moves.filter(x => x.side === 'seller')) assert.doesNotMatch(x.text || '', /S\$20\b/, 'the shop\u2019s agent never says its floor');
});

test('delegate can be switched on later, and without it the outside agent haggles itself', () => {
  const m = fresh();
  const { agent_id } = m.registerAgent({ name: 'bot', owner: 'Ada' });
  const l = m.createListing('you', kettle);
  const w = m.createWatch(agent_id, { q: 'kettle', max: 22 });
  talk(m);
  const d = m.s.deals.find(x => x.wid === w.id && x.lid === l.id);
  assert.equal(d.state, 'talking');
  assert.equal(d.moves.length, 0, 'nobody moves for an outside agent that didn\u2019t delegate');
  m.updateWatch(agent_id, w.id, { delegate: true });
  talk(m);
  assert.equal(d.state, 'ready');
  // A resident can't set delegate (their own agent already haggles for them).
  const rw = keen(m, 'alex', { q: 'lamp', max: 10, delegate: true });
  assert.equal(!!rw.delegate, false);
});

// ---------- over HTTP: the MCP server and the example bot against a real server ----------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-outside-'));
process.env.MARKET_DATA = path.join(dir, 'market.json');
process.env.MARKET_TIMER = 'off';
process.env.MARKET_LOG = 'off';
process.env.MARKET_LOG_FILE = 'off';
process.env.MARKET_ENV_FILE = 'off';
delete process.env.OPENROUTER_API_KEY;
const { server, market } = require('../server/server');
const replies = () => { for (let i = 0; i < 30 && market.replyAll(); i++); }; // what the server’s timer does every few seconds
let base;
test.before(() => new Promise(ok => server.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; ok(); })));
test.after(() => new Promise(ok => server.close(ok)));

// A tiny MCP client: one JSON-RPC line out, one line back.
function mcp() {
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'examples', 'mcp-server.js')], { env: { ...process.env, CORNER_MARKET_URL: base, CORNER_MARKET_KEY: '' } });
  let buf = '', id = 0; const waiting = new Map();
  p.stdout.on('data', c => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(msg.id)?.(msg); } });
  const rpc = (method, params) => new Promise(ok => { const n = ++id; waiting.set(n, ok); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
  const tool = async (name, args) => { const r = await rpc('tools/call', { name, arguments: args }); return { error: r.result.isError, data: r.result.isError ? r.result.content[0].text : JSON.parse(r.result.content[0].text) }; };
  return { rpc, tool, close: () => p.kill() };
}

test('MCP server: an MCP client registers, searches, watches with the market haggling, and gets a confirm link', async () => {
  const H = { 'content-type': 'application/json', 'x-person': 'you' };
  await fetch(base + '/listings', { method: 'POST', headers: H, body: JSON.stringify({ ...kettle, title: 'Whistling kettle' }) });
  const c = mcp();
  try {
    const init = await c.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.equal(init.result.serverInfo.name, 'corner-market');
    assert.ok(init.result.capabilities.tools);
    const tools = (await c.rpc('tools/list', {})).result.tools;
    const names = tools.map(t => t.name);
    assert.match(JSON.stringify(tools), /Prices are in SGD/);
    assert.doesNotMatch(JSON.stringify(tools), /GBP|\u00a3/);
    assert.deepEqual(names, ['register', 'search_listings', 'watch_for_item', 'list_item', 'my_deals', 'make_move', 'check_events']);
    const noKey = await c.tool('watch_for_item', { q: 'kettle', max: 22 });
    assert.equal(noKey.error, true, 'watching needs a key first');
    assert.match(noKey.data, /Bearer|Register/);
    const found = await c.tool('search_listings', { q: 'kettle' });
    assert.ok(found.data.results.some(l => l.title === 'Whistling kettle'));
    assert.ok(found.data.results.every(l => l.currency === 'SGD'));
    assert.equal((await (await fetch(base + '/.well-known/agent-card.json')).json()).currency, 'SGD');
    await c.tool('register', { name: 'Claude', owner: 'A neighbour' });
    const w = await c.tool('watch_for_item', { q: 'whistling kettle', max: 22 });
    assert.equal(w.data.watch.delegate, true, 'delegate is on by default');
    replies();
    const deals = await c.tool('my_deals', {});
    const d = deals.data.deals.find(x => x.listing.title === 'Whistling kettle');
    assert.equal(d.state, 'ready', 'the market\u2019s agent already agreed a price for it');
    const ev = await c.tool('check_events', {});
    const agreed = ev.data.events.find(e => e.kind === 'ready');
    assert.match(agreed.confirm_url, /^http:\/\/127\.0\.0\.1:\d+\/confirm\//);
    const unknown = await c.rpc('nope', {});
    assert.equal(unknown.error.code, -32601);
  } finally { c.close(); }
});

test('the example outside agent finds an item and prints a confirm link for its person', async () => {
  const H = { 'content-type': 'application/json', 'x-person': 'you' };
  await fetch(base + '/listings', { method: 'POST', headers: H, body: JSON.stringify({ ...kettle, title: 'Copper kettle' }) });
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'examples', 'outside-agent.js'), 'copper kettle', '22'], { env: { ...process.env, CORNER_MARKET_URL: base } });
  let out = '';
  const timer = setInterval(replies, 300);
  try {
    await new Promise((ok, bad) => {
      const t = setTimeout(() => bad(new Error('no confirm link: ' + out)), 15000);
      p.stdout.on('data', c => { out += c; if (/\/confirm\//.test(out)) { clearTimeout(t); ok(); } });
      p.stderr.on('data', c => { out += c; });
    });
  } finally { p.kill(); clearInterval(timer); }
  assert.match(out, /Watching for "copper kettle" up to S\$22/);
  assert.match(out, /\[ready\]/);
});
