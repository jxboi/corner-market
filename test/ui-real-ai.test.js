'use strict';
// What the real-AI test of 23 December 2026 found, as the seller and the buyer see it on a phone.
// The model is a stand-in on localhost that replies the way the real one did. Skipped without Playwright.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch (e) { /* not installed */ }
const skip = chromium ? false : 'Playwright is not installed';
const SHOTS = process.env.UI_SHOTS;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4/58BK2IYlRhUEgCvHn4QV7y6+gAAAABJRU5ErkJggg==', 'base64');

let sells = 0;
const SEAT = { title: 'Baby car seat', description: 'Baby car seat, used for 2 years.', category: 'Baby', condition: 'Well used', price: 60, priceLow: 45, priceHigh: 75, floor: 45, priceReason: 'Usual second-hand price.', keywords: ['car seat'],
  questions: [{ q: 'Has it always been crash-free?', options: ['Yes, never in a crash', 'It was in a small crash'] }] };
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    const [sys, user] = JSON.parse(body).messages.map(m => typeof m.content === 'string' ? m.content : m.content.find(x => x.type === 'text').text);
    let out = {};
    if (/Copy the exact words that admit it/.test(sys)) out = { admits: /different seat/.test(user) ? 'came off a different seat' : '' };
    else if (/selling agent/.test(sys) && /Categories to pick from/.test(user)) { sells++; out = /only sent a photo/.test(user) ? 'This looks like a drawing, so I can\u2019t write a listing for it.' : SEAT; }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: typeof out === 'string' ? out : JSON.stringify(out) } }], usage: { cost: 0 } }));
  });
});

let app, base, browser;
test.before(async () => {
  if (skip) return;
  await new Promise(ok => fake.listen(0, ok));
  Object.assign(process.env, { MARKET_DATA: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cm-real-')), 'market.json'), MARKET_TIMER: 'off', MARKET_LOG: 'off', MARKET_LOG_FILE: 'off', MARKET_ENV_FILE: 'off',
    OPENROUTER_API_KEY: 'sk-or-fake-test-key', OPENROUTER_BASE_URL: `http://127.0.0.1:${fake.address().port}` });
  app = require('../server/server');
  await new Promise(ok => app.server.listen(0, ok));
  base = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch();
});
test.after(async () => {
  if (browser) await browser.close();
  if (app) { app.server.closeAllConnections?.(); await new Promise(ok => app.server.close(ok)); }
  fake.close();
});
async function phone(who, tab) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, deviceScaleFactor: SHOTS ? 2 : 1, isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  await p.goto(`${base}/?as=${who}#${tab}`);
  await p.waitForSelector('#asWrap:not([hidden])', { state: 'attached' });
  return p;
}
const send = (who, url, body) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-person': who }, body: JSON.stringify(body) });
const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `real-${n}.png`) }); };
const done = async p => { assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); assert.deepEqual(p.errors, []); await p.context().close(); };

test('seller: a vape is turned away with the reason, and a normal item still goes through', { skip, timeout: 60_000 }, async () => {
  const p = await phone('you', 'sell'), n = sells;
  await p.fill('#note', 'selling my vape with 3 pods'); await p.click('#describe');
  await p.waitForFunction(() => /Vapes can\u2019t be sold here/.test(document.querySelector('#aiState').textContent));
  assert.equal(await p.locator('#publish').count(), 0, 'nothing to list');
  assert.equal(sells, n, 'no AI call was spent on it');
  await shot(p, '1-vape');
  await p.fill('#note', 'baby car seat, used 2 years'); await p.click('#describe');
  await p.waitForSelector('#publish:not([disabled])');
  // An answer can rule it out too.
  await p.click('[data-qa="It was in a small crash"]');
  await p.waitForFunction(() => /been in a crash, even a small one/.test(document.querySelector('#dState').textContent));
  assert.equal(await p.isDisabled('#publish'), true);
  await p.locator('#publish').scrollIntoViewIfNeeded(); await shot(p, '2-crash');
  await p.click('[data-qa="Yes, never in a crash"]');
  await p.waitForSelector('#publish:not([disabled])');
  await done(p);
});

test('seller: a photo the AI can\u2019t make out asks for a few words, without blaming the connection', { skip, timeout: 60_000 }, async () => {
  const p = await phone('you', 'sell');
  await p.setInputFiles('#photo', { name: 'x.png', mimeType: 'image/png', buffer: PNG });
  await p.waitForFunction(() => /can\u2019t tell what this is/.test(document.querySelector('#aiState').textContent));
  assert.doesNotMatch(await p.textContent('#aiState'), /reach/);
  await shot(p, '3-unclear');
  await done(p);
});

for (const [name, title, typed, warn] of [
  ['the words say so', 'Baby car seat, group 1', 'It was in a small bump last year but looks fine', /small bump last year/],
  ['only the AI sees it', 'Baby car seat, group 2', 'The straps came off a different seat', /straps came off a different seat/]]) {
  test(`buyer: a problem in the seller\u2019s own words reaches the buyer as a warning and undoes the offer (${name})`, { skip, timeout: 60_000 }, async () => {
    const m = app.market, l = m.createListing('you', { title, desc: 'Used for two years.', price: 60, floor: 45, cat: 'Baby', cond: 'Well used' });
    // Through the server, because that is what starts the AI agents talking.
    const r = await send('alex', '/watches', { listing: l.id, max: 58 });
    assert.equal(r.ok, true, await r.text());
    const d = m.s.deals.find(x => x.lid === l.id && m.watch(x.wid).buyer === 'alex');
    for (let i = 0; i < 100 && d.state !== 'ready'; i++) await new Promise(ok => setTimeout(ok, 50));
    m.confirm(d.id, 'alex', true);
    const alex = await phone('alex', 'deals'), card = alex.locator('.deal', { hasText: title });
    // The app gives the seller buttons, so own words come the way a seller's outside agent sends them.
    const a = await send('you', `/deals/${d.id}/moves`, { type: 'answer', about: d.checks[0].id, text: typed });
    assert.equal(a.ok, true, await a.text());
    await alex.waitForFunction(t => [...document.querySelectorAll('.deal')].some(x => x.textContent.includes(t) && /took your offer back/.test(x.querySelector('.spots')?.textContent || '')), title);
    assert.match(await card.locator('.spots').innerText(), warn);
    assert.notEqual(d.yes.buyer, true);
    await card.scrollIntoViewIfNeeded(); await shot(alex, `4-buyer-${/1$/.test(title) ? 'words' : 'ai'}`);
    await done(alex);
  });
}
