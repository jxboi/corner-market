'use strict';
// HTTP tests: the real server on a random port, with its own data file and no timer.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-test-'));
process.env.MARKET_DATA = path.join(dir, 'market.json');
process.env.MARKET_TIMER = 'off';
process.env.MARKET_LOG = 'off';       // keep test output quiet; lines are still kept in memory
process.env.MARKET_LOG_FILE = 'off';
process.env.MARKET_ENV_FILE = 'off'; // never read a developer's .env (or real key) in tests
delete process.env.OPENROUTER_API_KEY;
const { server, log, market } = require('../server/server');

let base;
test.before(() => new Promise(ok => server.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; ok(); })));
test.after(() => new Promise(ok => server.close(ok)));

const call = async (method, p, body, headers = {}) => {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const allLogs = () => log.lines.join('\n');

test('an oversized request gets a clear 413 reply instead of a dropped connection', async () => {
  const big = JSON.stringify({ title: 'Bike', price: 40, img: 'data:image/jpeg;base64,' + 'A'.repeat(2_500_000) });
  const r = await call('POST', '/listings', big, { 'x-person': 'you' });
  assert.equal(r.status, 413);
  assert.equal(r.body.error, 'too_big');
  assert.match(r.body.message, /too large/);
  assert.match(allLogs(), /WARN  POST \/listings status=413 .*who=you in=2\.\dMB err=too_big/);
});

test('a photo over the cap is refused with a reason, not silently dropped', async () => {
  const img = 'data:image/jpeg;base64,' + 'A'.repeat(1_600_000); // under the 2 MB body limit, over the photo cap
  const r = await call('POST', '/listings', { title: 'Bike', price: 40, img }, { 'x-person': 'you' });
  assert.equal(r.status, 413);
  assert.equal(r.body.error, 'photo_too_large');
  const bad = await call('POST', '/listings', { title: 'Bike', price: 40, img: 'data:text/html;base64,AAAA' }, { 'x-person': 'you' });
  assert.equal(bad.status, 422);
  const ok = await call('POST', '/listings', { title: 'Bike', price: 40, img: 'data:image/jpeg;base64,' + 'A'.repeat(400_000) }, { 'x-person': 'you' });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.img, 'a normal photo is kept');
});

test('every request is logged with method, path, status, time and who', async () => {
  await call('GET', '/listings?q=desk&max=40');
  const reg = await call('POST', '/agents', { name: 'log-bot', owner: 'Someone' });
  await call('GET', '/deals', undefined, { authorization: 'Bearer ' + reg.body.key });
  await call('GET', '/deals', undefined, { authorization: 'Bearer cmk_wrong' });
  const logs = allLogs();
  assert.match(logs, /INFO  GET \/listings\?q&max status=200 ms=\d+\.\d/);
  assert.match(logs, new RegExp(`INFO  GET /deals status=200 ms=[\\d.]+ who=${reg.body.agent_id}`));
  assert.match(logs, /WARN  GET \/deals status=401 .*who=unknown-key err=bad_key/);
  assert.match(logs, /agent registered agent=agent-\d+/);
});

test('logs never contain secret prices, keys, confirm tokens or request bodies', async () => {
  const reg = await call('POST', '/agents', { name: 'secret-bot', owner: 'Someone' });
  const key = reg.body.key;
  const l = await call('POST', '/listings', { title: 'Zebra lamp', price: 8888, floor: 7777, circle: 4 }, { 'x-person': 'you' });
  const w = await call('POST', '/watches', { q: 'zebra lamp', max: 9999 }, { authorization: 'Bearer ' + key });
  const dealId = w.body.deals[0].id;
  await call('POST', `/deals/${dealId}/moves`, { type: 'offer', price: 8888 }, { authorization: 'Bearer ' + key });
  // Robin's built-in agent accepts at the asking price
  market.replyAll();
  const d = await call('GET', `/deals/${dealId}`, undefined, { authorization: 'Bearer ' + key });
  assert.equal(d.body.state, 'ready');
  await fetch(base + d.body.confirm_path);
  const logs = allLogs();
  for (const secret of ['7777', '9999', '8888', key, d.body.confirm_path.split('/').pop(), 'Zebra lamp']) assert.ok(!logs.includes(secret), `log leaks ${secret}`);
  assert.match(logs, /GET \/confirm\/\*\*\* status=200/);
  assert.match(logs, new RegExp(`deal ready deal=${dealId} listing=${l.body.id}`));
});

test('a refused move is logged as a warning with its reason code', async () => {
  const reg = await call('POST', '/agents', { name: 'pushy-bot', owner: 'Someone' });
  const w = await call('POST', '/watches', { q: 'pine desk', max: 25 }, { authorization: 'Bearer ' + reg.body.key });
  const r = await call('POST', `/deals/${w.body.deals[0].id}/moves`, { type: 'offer', price: 26 }, { authorization: 'Bearer ' + reg.body.key });
  assert.equal(r.status, 422);
  assert.match(allLogs(), /WARN  POST \/deals\/\d+\/moves status=422 .*err=above_max/);
});

test('with no OpenRouter key, AI is off and the app is told to use quick mode', async () => {
  const h = await call('GET', '/api/health');
  assert.equal(h.body.ai, 'off');
  const r = await call('POST', '/api/agent/describe', { note: 'kids bike' }, { 'x-person': 'you' });
  assert.equal(r.status, 503);
  assert.equal(r.body.error, 'ai_off');
});

test('buyer endpoints: near misses, change or stop a watch, say why not, pickup messages', async () => {
  const alex = { 'x-person': 'alex' };
  const w = await call('POST', '/watches', { q: 'cordless drill, max S$20', max: 20 }, alex);
  assert.equal(w.status, 200);
  assert.deepEqual(w.body.near.map(l => l.id), [3]);
  assert.equal(w.body.deals.length, 0);
  const up = await call('PATCH', `/watches/${w.body.watch.id}`, { max: 46 }, alex);
  assert.equal(up.body.watch.max, 46);
  assert.equal(up.body.deals.length, 1, 'raising the price starts talks');
  const notMine = await call('PATCH', `/watches/${w.body.watch.id}`, { max: 99 }, { 'x-person': 'you' });
  assert.equal(notMine.status, 403);
  // Let the agents agree, then say no, not for me.
  for (let i = 0; i < 10; i++) market.replyAll();
  const dealId = up.body.deals[0].id;
  const no = await call('POST', `/deals/${dealId}/confirm`, { yes: false, reason: 'not_for_me' }, alex);
  assert.equal(no.body.state, 'no_deal');
  assert.equal(no.body.end_reason.code, 'buyer_said_no');
  const stop = await call('DELETE', `/watches/${w.body.watch.id}`, undefined, alex);
  assert.equal(stop.body.watch.done, true);
  // Get Priya's tent, say yes (Priya is a demo resident), then message and mark collected.
  const g = await call('POST', '/watches', { listing: 5, max: 40 }, alex);
  assert.equal(g.body.watch.listing, 5);
  for (let i = 0; i < 10; i++) market.replyAll();
  const tent = g.body.deals[0].id;
  assert.equal((await call('POST', `/deals/${tent}/confirm`, { yes: true }, alex)).body.state, 'pickup');
  const early = await call('POST', `/deals/${tent}/collected`, undefined, alex);
  assert.equal(early.body.error, 'not_confirmed');
  const { pickup } = (await call('GET', `/deals/${tent}`, undefined, alex)).body;
  assert.equal(pickup.state, 'needs_buyer', 'Alex and Priya share no usual time');
  assert.equal((await call('POST', `/deals/${tent}/moves`, { type: 'pickup', slot: pickup.options[0] }, alex)).body.state, 'confirmed');
  assert.equal((await call('POST', `/deals/${tent}/read`, undefined, alex)).body.unread, 0);
  const msg = await call('POST', `/deals/${tent}/messages`, { text: 'Saturday at 10?' }, alex);
  assert.equal(msg.body.chat.at(-1).text, 'Saturday at 10?');
  assert.equal(msg.body.contact_street, 'Oak Street');
  assert.equal((await call('POST', `/deals/${tent}/collected`, undefined, alex)).body.collected, true);
  assert.ok(!allLogs().includes('Saturday at 10'), 'messages are not logged');
});

test('the person behind an outside agent can accept a counter-offer and call a deal off on the confirm page', async () => {
  const { meet } = require('../server/scenarios');
  const { agent_id } = market.registerAgent({ name: 'page-bot', owner: 'Kim' }), l = market.createListing('you', { title: 'Piano stool', desc: 'Good.', price: 50, floor: 38, cat: 'Furniture', circle: 4 });
  market.createWatch(agent_id, { listing: l.id, max: 48, delegate: true }); for (let i = 0; i < 20 && market.replyAll(); i++);
  const d = market.s.deals.find(x => x.lid === l.id);
  const url = `${base}/confirm/${d.tokens.buyer}`, page = async body => (await fetch(url, body && { method: 'POST', body: new URLSearchParams(body) })).text();
  const likely = d.price; assert.ok(likely < 50);
  await page({ yes: '1' }); // the page has no price box: a yes is to the price shown
  market.confirm(d.id, 'you', true, null, 50);
  assert.match(await page(), new RegExp(`wants <b>S\\$50</b>\\. You said S\\$${likely}\\.[\\s\\S]*>Accept: S\\$50<`));
  await page({ yes: '1' }); assert.equal(d.price, 50); assert.equal(d.state, 'pickup');
  meet(market, d); assert.equal(d.state, 'confirmed');
  assert.match(await page(), /Call it off/);
  assert.match(await page({ yes: '0' }), /Called off\./);
  assert.equal(l.status, 'live'); assert.equal(d.why, 'buyer_called_off');
});
