'use strict';
// Telegram alerts against a stand-in for Telegram on this computer, with a made-up token. Nothing reaches the real one.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { fakeTelegram, TOKEN, until } = require('./fake-telegram');
const { createTelegram, lanUrl, linkTo, reachedAt } = require('../server/telegram');

// Chat ids as long as real ones: a short one like 501 can turn up by chance in a log timestamp (…:14.501Z).
const YOURS = 9900000501, ALEXS = 9900000502;
const tg = fakeTelegram();
let server, base, telegram, log, app;
test.before(async () => {
  const api = await tg.start();
  Object.assign(process.env, { MARKET_DATA: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cm-tg-')), 'market.json'), MARKET_TIMER: 'off', MARKET_LOG: 'off', MARKET_LOG_FILE: 'off', MARKET_ENV_FILE: 'off',
    CORNER_MARKET_TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_API_BASE: api, ALERT_BUNDLE_SECONDS: '0', MARKET_URL: 'http://192.168.1.20:8787' });
  delete process.env.OPENROUTER_API_KEY;
  app = require('../server/server'); ({ server, telegram, log } = app);
  await new Promise(ok => server.listen(0, ok));
  base = `http://127.0.0.1:${server.address().port}`;
  telegram.start({ sending: false });
  await until(() => telegram.status('you').on);
});
test.after(async () => { telegram.stop(); server.closeAllConnections?.(); await new Promise(ok => server.close(ok)); tg.stop(); });

const call = async (method, p, who, body, headers) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(headers || { 'x-person': who }) }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
const code = async who => new URL((await call('POST', '/api/telegram', who)).body.link).searchParams.get('start');
const connect = async (who, chat) => { const n = tg.sent.length; tg.type(chat, `/start ${await code(who)}`); await until(() => tg.sent.length > n); return tg.sent.at(-1); };

test('connect: a one-time link ties a chat to one person', async () => {
  const { link } = (await call('POST', '/api/telegram', 'you')).body;
  assert.match(link, /^https:\/\/t\.me\/corner_test_bot\?start=[\w-]{20,64}$/);
  const c = new URL(link).searchParams.get('start');
  tg.type(YOURS, `/start ${c}`);
  await until(() => tg.sent.length === 1);
  assert.match(tg.sent[0].text, /connected as Robin/);
  assert.deepEqual((await call('GET', '/api/view', 'you')).body.telegram, { on: true, connected: true });
  assert.equal((await call('GET', '/api/view', 'alex')).body.telegram.connected, false);
  // Used once, it's spent.
  tg.type(666, `/start ${c}`);
  await until(() => tg.sent.length === 2);
  assert.match(tg.sent[1].text, /expired/);
  assert.equal(app.market.s.people.you.tg.chat, YOURS);
  assert.doesNotMatch(JSON.stringify((await call('GET', '/api/view', 'alex')).body), new RegExp(`${YOURS}|"tg"`), 'nobody sees whose chat is whose');
});

test('an alert reaches the right chat with a link to the deal, and group chats are ignored', async () => {
  await connect('alex', ALEXS);
  const l = (await call('POST', '/listings', 'you', { title: 'Oak bookcase', price: 50, floor: 38 })).body;
  const d = (await call('POST', '/watches', 'alex', { listing: l.id, max: 48 })).body.deals[0];
  await until(() => app.market.deal(d.id).state === 'ready' || (app.market.replyAll(), false));
  tg.sent.length = 0;
  await telegram.deliver();
  assert.deepEqual(tg.sent.map(s => s.chat_id), [ALEXS], 'only the buyer has something to decide');
  await call('POST', `/deals/${d.id}/confirm`, 'alex', { yes: true });
  await telegram.deliver();
  assert.deepEqual(tg.sent.map(s => s.chat_id).sort(), [YOURS, ALEXS]);
  const mine = tg.sent.find(s => s.chat_id === YOURS);
  assert.match(mine.text, new RegExp(`^Alex offers S\\$\\d+ for your Oak bookcase\\. .*\\nhttp://192\\.168\\.1\\.20:8787/\\?as=you&deal=${d.id}#deals$`));
  assert.equal(mine.link_preview_options.is_disabled, true);
  for (const s of tg.sent) assert.doesNotMatch(s.text, /S\$(38|48)\b/);
  await telegram.deliver(); assert.equal(tg.sent.length, 2, 'once each');
  tg.type(-100, `/start ${await code('you')}`, 'group');
  tg.type(503, 'hello'); await until(() => tg.sent.length === 3);
  assert.equal(tg.sent[2].chat_id, 503);
});

// Alex makes the offer on everything that has a likely price.
const offerAll = async () => { for (const d of app.market.s.deals) if (d.state === 'ready' && !d.yes.buyer && app.market.watch(d.wid).buyer === 'alex') await call('POST', `/deals/${d.id}/confirm`, 'alex', { yes: true }); };

test('several alerts go out as one message, and a shared phone says who each is for', async () => {
  await connect('alex', YOURS);
  tg.sent.length = 0;
  for (const title of ['Red kettle', 'Blue kettle']) {
    const l = (await call('POST', '/listings', 'you', { title, price: 50, floor: 38 })).body;
    await call('POST', '/watches', 'alex', { listing: l.id, max: 48 });
  }
  for (let i = 0; i < 20 && app.market.replyAll(); i++);
  await telegram.deliver();
  assert.equal(tg.sent.length, 1);
  assert.ok(tg.sent[0].text.startsWith('For Alex: '));
  await offerAll();
  await telegram.deliver();
  assert.equal(tg.sent.length, 2);
  const robin = tg.sent.find(s => s.text.startsWith('For Robin: 2 updates for you')); assert.ok(robin);
  assert.equal(robin.text.match(/deal=\d+/g).length, 2);
});

test('a failed send is tried again, and a blocked bot disconnects', async () => {
  const offer = async title => { const l = (await call('POST', '/listings', 'you', { title, price: 50, floor: 38 })).body; await call('POST', '/watches', 'alex', { listing: l.id, max: 48 }); for (let i = 0; i < 20 && app.market.replyAll(); i++); await offerAll(); };
  // Its own sender, so the waits are short.
  const quick = createTelegram({ market: () => app.market, onChange() {}, appUrl: () => 'http://x', retryMs: 1 });
  await call('DELETE', '/api/telegram', 'alex');
  await offer('Lamp'); tg.sent.length = 0;
  tg.fail = { error_code: 502 }; await quick.deliver(); assert.equal(tg.sent.length, 0);
  tg.fail = null; await until(async () => { await quick.deliver(); return tg.sent.length; });
  assert.match(tg.sent[0].text, /Lamp/); assert.equal(tg.sent.length, 1);
  await offer('Stool'); tg.sent.length = 0;
  tg.fail = { error_code: 429, parameters: { retry_after: 1 } }; await quick.deliver();
  tg.fail = null; await quick.deliver(); assert.equal(tg.sent.length, 0, 'waits as long as Telegram asks');
  await until(async () => { await quick.deliver(); return tg.sent.length; });
  await offer('Vase');
  tg.fail = { error_code: 403 }; await quick.deliver(); tg.fail = null;
  assert.equal(app.market.s.people.you.tg, undefined);
});

test('/stop and the app both turn alerts off, and starting the market afresh keeps the connection', async () => {
  await connect('you', YOURS);
  await call('POST', '/api/reset', 'you');
  assert.equal(app.market.s.people.you.tg.chat, YOURS);
  await call('POST', '/api/scenario', 'you', { id: 'lowball' });
  assert.equal(app.market.s.people.you.tg.chat, YOURS);
  const n = tg.sent.length; tg.type(YOURS, '/stop'); await until(() => tg.sent.length > n);
  assert.equal(app.market.s.people.you.tg, undefined);
  await connect('you', YOURS);
  assert.deepEqual((await call('DELETE', '/api/telegram', 'you')).body, { on: true, connected: false });
});

test('only a resident can connect, and only their own', async () => {
  assert.equal((await call('POST', '/api/telegram', 'nobody')).status, 401);
  const { key } = (await call('POST', '/agents', 'you', { name: 'b', owner: 'c' })).body;
  assert.equal((await call('POST', '/api/telegram', null, null, { authorization: `Bearer ${key}` })).status, 403);
});

test('the token, chat ids and connect codes never reach the log or the app', async () => {
  const c = await code('you');
  // An unreachable Telegram is the case most likely to print a URL.
  const lines = [], t = createTelegram({ market: () => app.market, onChange() {}, appUrl: () => 'http://x', retryMs: 1, log: (...a) => lines.push(JSON.stringify(a)), env: { CORNER_MARKET_TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_API_BASE: 'http://127.0.0.1:1' } });
  t.start(); await until(() => lines.length); t.stop();
  const all = log.lines.join('\n') + lines.join('\n') + JSON.stringify((await call('GET', '/api/view', 'you')).body) + JSON.stringify((await call('GET', '/api/health', 'you')).body);
  assert.match(all, /telegram connected who=you/);
  for (const secret of [TOKEN, TOKEN.split(':')[1], c, String(YOURS)]) assert.ok(!all.includes(secret));
});

test('no token, or a bad one, just leaves Telegram off', async () => {
  const make = env => { const lines = []; const t = createTelegram({ market: () => app.market, onChange() {}, appUrl: () => '', env, log: (...a) => lines.push(a.join(' ')) }); return { t, lines }; };
  assert.equal(make({}).t.on, false); assert.equal(make({}).t.link('you'), null);
  assert.equal(make({ TELEGRAM_BOT_TOKEN: TOKEN }).t.on, false, 'another project\u2019s token, copied over with its .env, is never used');
  const bad = make({ CORNER_MARKET_TELEGRAM_BOT_TOKEN: 'paste-me-here' });
  assert.equal(bad.t.on, false); assert.match(bad.lines[0], /look like a bot token/); assert.ok(!bad.lines[0].includes('paste-me-here'));
  const wrong = make({ CORNER_MARKET_TELEGRAM_BOT_TOKEN: '999:' + 'z'.repeat(35), TELEGRAM_API_BASE: process.env.TELEGRAM_API_BASE });
  wrong.t.start(); await until(() => wrong.lines.length);
  assert.match(wrong.lines[0], /refused the bot token/); assert.equal(wrong.t.status('you').on, false);
});

test('links use this computer\u2019s Wi-Fi address', () => {
  const v4 = (address, internal = false) => ({ family: 'IPv4', address, internal });
  assert.equal(lanUrl(8787, { lo0: [v4('127.0.0.1', true)], utun3: [v4('10.8.0.2')], en0: [{ family: 'IPv6', address: 'fe80::1' }, v4('192.168.1.20')] }), 'http://192.168.1.20:8787');
  assert.equal(lanUrl(8787, {}), 'http://localhost:8787');
});

test('links open where each person uses the app, and a forged address never gets in', async () => {
  const lan = Object.values(os.networkInterfaces()).flat().find(x => !x.internal && x.family === 'IPv4')?.address, port = server.address().port;
  const market = () => app.market, saved = process.env.MARKET_URL;
  await connect('alex', ALEXS); await connect('you', YOURS);
  delete app.market.s.people.alex.tg.at; delete app.market.s.people.you.tg.at;
  const forged = { host: 'evil.example', 'x-forwarded-host': 'evil.example', origin: 'http://evil.example', forwarded: 'host=evil.example' };
  const open = (who, host, headers = {}) => new Promise((ok, bad) => { const r = http.request({ host, port, method: 'POST', path: '/api/opened', headers: { 'content-type': 'application/json', 'x-person': who, ...headers } }, x => { x.resume(); x.on('end', () => ok(x.statusCode)); }); r.on('error', bad); r.end(JSON.stringify({ at: 'evil.example', address: 'evil.example' })); });
  const alertFor = async who => {
    const l = (await call('POST', '/listings', 'you', { title: 'Side table', price: 50, floor: 38 })).body;
    await call('POST', '/watches', 'alex', { listing: l.id, max: 48 });
    for (let i = 0; i < 20 && app.market.replyAll(); i++);
    tg.sent.length = 0; await telegram.deliver();
    return tg.sent.find(s => s.chat_id === (who === 'alex' ? ALEXS : YOURS)).text;
  };
  try {
    delete process.env.MARKET_URL;
    // On the computer itself, with every header forged: nothing is remembered.
    assert.equal(await open('alex', '127.0.0.1', forged), 200);
    assert.equal(market().s.people.alex.tg.at, undefined);
    let text = await alertFor('alex');
    assert.ok(text.includes(`${lanUrl(port)}/?as=alex`)); assert.doesNotMatch(text, /evil/);
    if (lan) { // through a real address of this computer, still with forged headers
      assert.equal(await open('alex', lan, forged), 200);
      assert.equal(market().s.people.alex.tg.at, lan); assert.equal(market().s.people.you.tg.at, undefined, 'only theirs changes');
      text = await alertFor('alex');
      assert.ok(text.includes(`http://${lan}:${port}/?as=alex`)); assert.doesNotMatch(text, /evil/);
      assert.doesNotMatch(JSON.stringify((await call('GET', '/api/view', 'you')).body), new RegExp(lan.replaceAll('.', '\\.')));
    }
    market().s.people.alex.tg.at = '203.0.113.9'; // an address it no longer has
    assert.ok((await alertFor('alex')).includes(`${lanUrl(port)}/?as=alex`));
    process.env.MARKET_URL = 'http://market.example/';
    assert.match(await alertFor('alex'), /http:\/\/market\.example\/\?as=alex/);
  } finally { process.env.MARKET_URL = saved; }
  // The address parts on their own.
  const at = a => reachedAt({ socket: { localAddress: a }, headers: forged });
  assert.deepEqual(['::ffff:192.0.2.7', '192.0.2.7', 'fd00::7', '127.0.0.1', '::ffff:127.0.0.1', '::1', 'fe80::1', undefined].map(at), ['192.0.2.7', '192.0.2.7', 'fd00::7', null, null, null, null, null]);
  const nets = { lo0: [{ address: '127.0.0.1', internal: true }], utun3: [{ address: '192.0.2.7', internal: false }, { address: 'fd00::7', internal: false }] };
  assert.equal(linkTo('192.0.2.7', 8787, nets), 'http://192.0.2.7:8787'); assert.equal(linkTo('fd00::7', 8787, nets), 'http://[fd00::7]:8787');
  assert.equal(linkTo('127.0.0.1', 8787, nets), null); assert.equal(linkTo('evil.example', 8787, nets), null); assert.equal(linkTo(null, 8787, nets), null);
});

test('left running, the server sends by itself', async () => {
  await connect('you', YOURS);
  const self = createTelegram({ market: () => app.market, onChange() {}, appUrl: () => 'http://x', tickMs: 10, retryMs: 10 });
  const l = (await call('POST', '/listings', 'you', { title: 'Mirror', price: 50, floor: 38 })).body;
  await call('POST', '/watches', 'alex', { listing: l.id, max: 48 });
  for (let i = 0; i < 20 && app.market.replyAll(); i++);
  tg.sent.length = 0; self.start();
  await until(() => tg.sent.some(s => /Mirror/.test(s.text))); self.stop();
});
