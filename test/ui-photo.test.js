'use strict';
// Selling a mug from one phone photo, as the seller and then a buyer see it: the agent's own questions are kept, and it
// doesn't claim a lid it only guessed at.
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

const LID = { q: 'Does it come with a separate lid?', options: ['Yes, it has a lid', 'No lid'], short: 'lid' };
const CHIPS = { q: 'Is it chipped or cracked anywhere?', options: ['No chips or cracks', 'Small chip', 'Cracked'], short: 'chips' };
const MUG = { title: 'Crayon Shin-chan blue mug with lid', description: 'Blue ceramic mug with a red handle, the name printed on the lid. A sleeping Shin-chan is on the body.', category: 'Kitchen', condition: 'Lightly used', price: 12, priceLow: 10, priceHigh: 15, floor: 9, keywords: ['mug'], questions: [LID, CHIPS] };
let last = '';
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    const [sys, user] = JSON.parse(body).messages.map(m => typeof m.content === 'string' ? m.content : m.content.find(x => x.type === 'text').text);
    let out = {};
    if (/selling agent/.test(sys) && /Categories to pick from/.test(user)) { last = user; out = /The seller answered/.test(user) ? { ...MUG, questions: [] } : MUG; }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }], usage: { cost: 0 } }));
  });
});

let app, base, browser;
test.before(async () => {
  if (skip) return;
  await new Promise(ok => fake.listen(0, ok));
  Object.assign(process.env, { MARKET_DATA: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cm-photo-')), 'market.json'), MARKET_TIMER: 'off', MARKET_LOG: 'off', MARKET_LOG_FILE: 'off', MARKET_ENV_FILE: 'off',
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
const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `photo-${n}.png`) }); };
const done = async p => { assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); assert.deepEqual(p.errors, []); await p.context().close(); };

const draftIt = async () => {
  const p = await phone('you', 'sell');
  await p.setInputFiles('#photo', { name: 'x.png', mimeType: 'image/png', buffer: PNG });
  await p.waitForSelector('#publish:not([disabled])');
  return p;
};

test('seller lists from a photo without answering: the same two questions follow, and the buyer sees the answers', { skip, timeout: 60_000 }, async () => {
  const p = await draftIt();
  assert.equal(await p.innerText('#pvTitle'), 'Crayon Shin-chan blue mug', 'no lid it only guessed at');
  assert.doesNotMatch(await p.innerText('#pvDesc'), /lid/i);
  assert.equal(await p.locator('#draft [data-qa="No lid"]').count(), 1);
  await p.locator('#draft [data-qa="No lid"]').scrollIntoViewIfNeeded(); await shot(p, '1-draft');
  await p.click('#publish');
  await p.waitForSelector('#asks:not([hidden])');
  assert.match(await p.innerText('#asks'), /Does it come with a separate lid\?/); assert.match(await p.innerText('#asks'), /1\/2/);
  await shot(p, '2-asks');
  await p.click('#asks [data-a="No lid"]');
  await p.waitForFunction(() => /chipped or cracked/.test(document.querySelector('#asks').textContent));
  assert.deepEqual(await p.locator('#asks [data-gap]').allInnerTexts(), [...CHIPS.options, 'Not sure']);
  await p.click('#asks [data-a="Small chip"]');
  await p.waitForSelector('#asks', { state: 'hidden' });
  const alex = await phone('alex', 'buy'), id = app.market.s.listings.at(-1).id;
  await alex.click(`#feed [data-open="${id}"]`);
  const told = await alex.innerText('#item .told');
  assert.match(told, /No lid/); assert.match(told, /Small chip/);
  await alex.locator('#item .told').scrollIntoViewIfNeeded(); await shot(alex, '3-buyer');
  assert.equal(await alex.locator('#item [data-gap]').count(), 0);
  await done(p); await done(alex);
});

test('seller answers one question in the draft: only the other is asked after listing', { skip, timeout: 60_000 }, async () => {
  const p = await draftIt();
  await p.click('#draft [data-qa="No chips or cracks"]');
  await p.waitForFunction(() => /Updating/.test(document.querySelector('#dState').textContent));
  await p.waitForFunction(() => !document.querySelector('#dState').textContent);
  assert.match(last, /Not answered yet[^]*separate lid/);
  assert.doesNotMatch(await p.innerText('#pvTitle'), /lid/i, 'rewriting doesn\u2019t bring the lid back');
  await p.click('#publish'); await p.waitForSelector('#asks:not([hidden])');
  assert.deepEqual(app.market.publicListing(app.market.s.listings.at(-1), 'you').gaps.map(g => g.question), [LID.q]);
  await done(p);
});

test('an answer tapped just before "List it", or beside the seller\u2019s own words, isn\u2019t lost', { skip, timeout: 60_000 }, async () => {
  for (const own of [false, true]) {
    const p = await draftIt();
    if (own) { await p.click('#draft details summary'); await p.fill('#dTitle', 'My blue mug'); }
    await p.click('#draft [data-qa="Cracked"]');
    if (own) { await p.waitForFunction(() => /Updating/.test(document.querySelector('#dState').textContent)); await p.waitForFunction(() => !document.querySelector('#dState').textContent); }
    await p.click('#publish'); await p.waitForSelector('#asks:not([hidden])');
    const l = app.market.s.listings.at(-1);
    assert.equal(/My blue/.test(l.title), own);
    assert.deepEqual(app.market.publicListing(l, 'alex').facts.map(f => f.answer), ['Cracked']);
    await done(p);
  }
});
