'use strict';
// Photo-first selling in a phone-sized browser, with AI "on" against a fake OpenRouter on localhost.
// No network and no real key. Skipped when Playwright isn't installed.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch (e) { /* not installed */ }
const skip = chromium ? false : 'Playwright is not installed';

// The fake model: from a photo it "sees" a kids bike and asks two questions; with answers it reprices.
const calls = []; let blind = false; // blind: it can't tell what's in the photo
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    const b = JSON.parse(body);
    const user = b.messages[1].content;
    const text = typeof user === 'string' ? user : user.find(x => x.type === 'text').text;
    const hasImage = Array.isArray(user) && user.some(x => x.type === 'image_url');
    calls.push({ text, hasImage });
    let out = {};
    if (/selling agent/.test(b.messages[0].content) && !(blind && /only sent a photo/.test(text))) {
      out = /answered/.test(text)
        ? { title: 'Blue kids bike, 20 inch, needs a tune-up', description: 'Blue kids bike with 20 inch wheels. Rides, but needs a tune-up.', category: 'Bikes', condition: 'Needs a tune-up', price: 30, priceLow: 25, priceHigh: 35, floor: 22, priceReason: 'Kids bikes needing work go for S$25-S$35 locally.', keywords: ['bike', 'kids'], questions: [] }
        : { title: 'Blue kids bike, 20 inch', description: 'Blue kids bike with 20 inch wheels.', category: 'Bikes', condition: 'Used', price: 40, priceLow: 35, priceHigh: 50, floor: 30, priceReason: 'Similar kids bikes sell for S$35-S$50 round here.', keywords: ['bike', 'kids'],
          questions: [{ q: 'Does it ride well?', options: ['Yes', 'Needs a tune-up'] }, { q: 'Stabilisers included?', options: ['Yes', 'No'] }] };
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }], usage: { prompt_tokens: 10, completion_tokens: 10, cost: 0 } }));
  });
});

let server, base, browser;
test.before(async () => {
  if (skip) return;
  await new Promise(ok => fake.listen(0, ok));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-uiai-'));
  Object.assign(process.env, { MARKET_DATA: path.join(dir, 'market.json'), MARKET_TIMER: 'off', MARKET_LOG: 'off', MARKET_LOG_FILE: 'off', MARKET_ENV_FILE: 'off',
    OPENROUTER_API_KEY: 'sk-or-fake-test-key', OPENROUTER_BASE_URL: `http://127.0.0.1:${fake.address().port}` });
  ({ server } = require('../server/server'));
  await new Promise(ok => server.listen(0, ok));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
test.after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise(ok => server.close(ok));
  fake.close();
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4/58BK2IYlRhUEgCvHn4QV7y6+gAAAABJRU5ErkJggg==', 'base64');

test('photo first: one photo, two taps to answer, one tap to list', { skip }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: process.env.UI_SHOTS ? 2 : 1, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => localStorage.setItem('cm-as', 'you'));
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(base + '/');
  await p.waitForSelector('#asWrap:not([hidden])', { state: 'attached' });
  await p.click('nav [data-tab=sell]');
  await p.setInputFiles('#photo', { name: 'bike.png', mimeType: 'image/png', buffer: PNG });
  // No Write tap: the photo alone starts the agent.
  await p.waitForSelector('#publish');
  assert.ok(calls[0].hasImage, 'the photo went to the model');
  assert.match(calls[0].text, /only sent a photo/);
  assert.equal(await p.textContent('#pvTitle'), 'Blue kids bike, 20 inch');
  assert.match(await p.textContent('#pvRange'), /S\$35.S\$50/);
  assert.equal(await p.locator('.q').count(), 3, 'condition, then the model\u2019s two');
  assert.equal(await p.textContent('#draft [data-qi="0"][aria-pressed=true]'), 'Well used', 'the model\u2019s pick is shown, and can be changed');
  if (process.env.UI_SHOTS) await p.screenshot({ path: path.join(process.env.UI_SHOTS, 'ai-01-photo-draft.png') });
  await p.click('[data-qa="Needs a tune-up"]');
  await p.click('[data-qa="No"]');
  await p.waitForFunction(() => document.querySelector('#pvPrice').textContent === 'S$30');
  const last = calls[calls.length - 1].text;
  assert.match(last, /Does it ride well\? Needs a tune-up/);
  assert.match(last, /Stabilisers included\? No/);
  assert.equal(await p.inputValue('#dFloor'), '22', 'the secret lowest price follows too');
  if (process.env.UI_SHOTS) await p.screenshot({ path: path.join(process.env.UI_SHOTS, 'ai-02-answered.png') });
  await p.click('#publish');
  await p.waitForSelector('#mine [data-open] .photo');
  assert.match(await p.getAttribute('#mine [data-open]', 'aria-label'), /needs a tune-up.*S\$30/s);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('AI on: a price and a lowest typed in the note are the seller\u2019s, and the lowest never reaches the model', { skip }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => localStorage.setItem('cm-as', 'you'));
  const p = await ctx.newPage(), n = calls.length;
  await p.goto(base + '/'); await p.waitForSelector('#asWrap:not([hidden])', { state: 'attached' });
  await p.click('nav [data-tab=sell]');
  await p.fill('#note', 'kids bike, blue, asking S$55, lowest S$47'); await p.click('#describe');
  await p.waitForSelector('#publish');
  assert.deepEqual([await p.inputValue('#dPrice'), await p.inputValue('#dFloor')], ['55', '47'], 'not the model\u2019s S$40 and S$30');
  assert.match(await p.textContent('#pvRange'), /S\$35.S\$50/, 'the model\u2019s fair range still shows');
  // Answering a question writes the listing again, and still leaves the price alone.
  await p.click('[data-qa="Needs a tune-up"]');
  await p.waitForFunction(() => /tune-up/.test(document.querySelector('#pvTitle').textContent));
  assert.deepEqual([await p.inputValue('#dPrice'), await p.inputValue('#dFloor')], ['55', '47']);
  assert.ok(calls.length > n); for (const c of calls.slice(n)) assert.doesNotMatch(c.text, /47/);
  await ctx.close();
});

test('from the chat: a photo is written up at once, and a few words help when it can\u2019t tell what it is', { skip }, async () => {
  const { market } = require('../server/server');
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const p = await ctx.newPage(), errors = []; p.on('pageerror', e => errors.push(e.message));
  await p.goto(`${base}/?as=tom#chat`); await p.waitForSelector('#talk .msg');
  const send = () => p.setInputFiles('#sayPic', { name: 'bike.png', mimeType: 'image/png', buffer: PNG }), n = market.s.listings.length;
  blind = true; await send(); await p.waitForSelector('#talk >> text=can\u2019t tell what this is');
  assert.equal(await p.locator('.wrote').count(), 0);
  await p.fill('#sayT', 'kids bike, blue'); await p.click('#say button'); await p.waitForSelector('.wrote >> text=Blue kids bike');
  assert.ok(calls.at(-1).hasImage, 'the photo went along with the words'); assert.match(calls.at(-1).text, /kids bike, blue/);
  blind = false; await p.click('[data-check]'); await p.click('#discard'); await p.click('nav [data-tab=chat]');
  await send(); await p.waitForSelector('.wrote >> text=Blue kids bike'); assert.equal(market.s.listings.length, n);
  assert.deepEqual(errors, []); await ctx.close();
});
