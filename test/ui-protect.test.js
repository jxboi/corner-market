'use strict';
// On a phone: your agent's questions, and the blind spots it points out before you say yes. Skipped without Playwright.
const test = require('node:test');
const tap = require('./ui-tap');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
let chromium = null;
try { ({ chromium } = require('playwright')); } catch (e) { /* not installed */ }
const skip = chromium ? false : 'Playwright is not installed';
Object.assign(process.env, { MARKET_DATA: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cm-prot-')), 'market.json'), MARKET_TIMER: 'off', MARKET_LOG: 'off', MARKET_LOG_FILE: 'off', MARKET_ENV_FILE: 'off' });
delete process.env.OPENROUTER_API_KEY;

let app, base, browser;
const SHOTS = process.env.UI_SHOTS;
async function phone(who) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, deviceScaleFactor: SHOTS ? 2 : 1, isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  await p.goto(`${base}/?as=${who}#deals`);
  await p.waitForSelector('#asWrap:not([hidden])', { state: 'attached' });
  return p;
}
const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `protect-${n}.png`) }); };
test.before(async () => { if (skip) return; app = require('../server/server'); await new Promise(ok => app.server.listen(0, ok)); base = `http://127.0.0.1:${app.server.address().port}`; browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); if (app) { app.server.closeAllConnections?.(); await new Promise(ok => app.server.close(ok)); } });

test('buyer and seller: the agents ask, the seller taps, bad news undoes the offer, and pickup says what to check', { skip, timeout: 90_000 }, async () => {
  const m = app.market, l = m.createListing('you', { title: 'Oak desk', desc: 'Oak desk. One drawer sticks and the back is cracked.', price: 60, floor: 45, cat: 'Furniture', cond: 'Used, good' });
  m.createWatch('alex', { listing: l.id, max: 58 });
  for (let i = 0; i < 20 && m.replyAll(); i++);
  const d = m.s.deals.find(x => x.lid === l.id && m.watch(x.wid).buyer === 'alex');
  assert.equal(d.state, 'ready');
  const robin = await phone('you'), alex = await phone('alex');

  // Alex sees the fault first, with the rest a tap away, and is asked how the desk gets home.
  await alex.waitForSelector('.spots');
  assert.match(await alex.innerText('.spots li'), /^\u201c.*cracked\u201d$/);
  const go = await alex.locator('[data-yes]').boundingBox(), menu = await alex.locator('nav').boundingBox();
  assert.ok(go.y + go.height <= menu.y + 4, `the offer button is on the first screen (${go.y + go.height} of ${menu.y})`);
  await shot(alex, '1-buyer');
  assert.match(await alex.locator('.fold > summary').first().innerText(), /unanswered by Robin/); // what's unknown is one line, in view
  await tap(alex.locator('[data-check]', { hasText: 'Not yet' }));
  await alex.waitForSelector('[data-check]', { state: 'detached' });
  await alex.click('[data-yes]');
  await alex.waitForSelector('text=Waiting for Robin');

  // Robin hears Alex has no way to carry it, and answers one question at a time.
  await robin.waitForSelector('text=Alex offers');
  assert.match(await robin.innerText('.spots'), /How they\u2019ll get it home: \u201cNot yet\u201d/);
  assert.match((await robin.textContent('.check')).replace(/\s+/g, ' '), /Buyers ask: What size is it\?.*1\/3/);
  await shot(robin, '2-seller');
  await robin.click('.fold >> text=/questions from Alex/');
  await robin.fill('.check input', '120 by 60 cm'); await robin.click('.check button');
  await robin.waitForSelector('.check >> text=1/2');
  await robin.click('.check >> text=Yes, all there');
  await robin.waitForSelector('.check >> text=Does the listing mention every fault?');
  await robin.click('.check >> text=There\u2019s more');

  // Alex's offer was made before that, so Alex looks again.
  await alex.waitForSelector('[data-yes]');
  assert.match(await alex.innerText('.spots li'), /Other faults: \u201cThere\u2019s more\u201d\. I took your offer back/);
  await alex.click('.fold > summary');
  assert.match(await alex.innerText('.fold'), /What size is it\? \u201c120 by 60 cm\u201d[\s\S]*Nothing missing/);
  await shot(alex, '3-buyer-again');
  await alex.click('[data-yes]');
  await robin.waitForSelector('text=Alex offers'); await robin.click('[data-yes]');
  // Then the place and time, with what to check already on Alex's card.
  await alex.waitForSelector('[data-pkok]');
  await tap(alex.locator('.fold > summary', { hasText: 'to check before you pay' }));
  assert.match(await alex.innerText('.deal'), /to check before you pay\s+Other faults/);
  assert.equal(await alex.locator('.pk').evaluateAll(xs => xs.every(x => getComputedStyle(x).display === 'flex')), true);
  await shot(alex, '4-place');
  await alex.click('[data-pkok]'); await robin.waitForSelector('text=Alex said yes'); await robin.click('[data-pkok]');
  await alex.waitForSelector('.ticket');
  assert.match(await alex.innerText('.ticket'), /\d things to check before you pay/);
  if (!await alex.locator('.ticket .fold').evaluate(d => d.open)) await alex.click('.ticket .fold > summary');
  assert.match(await alex.innerText('.ticket .fold'), /Other faults\s+\u201c.*cracked\u201d/);
  await alex.locator('.ticket').scrollIntoViewIfNeeded(); await shot(alex, '5-pickup');
  for (const p of [robin, alex]) { assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); assert.deepEqual(p.errors, []); await p.context().close(); }
});

test('the seller answers what buyers will ask on the item itself, and buyers see it there', { skip, timeout: 60_000 }, async () => {
  const m = app.market, l = m.createListing('you', { title: 'Steel kettle', desc: 'Steel.', price: 30, floor: 20, cat: 'Kitchen', cond: 'Used' });
  const robin = await phone('you');
  await robin.click('nav [data-tab=sell]'); await robin.click(`#mine [data-open="${l.id}"]`);
  await robin.locator('#item [data-gap]', { hasText: 'Yes, all working' }).scrollIntoViewIfNeeded();
  await shot(robin, '6-ahead');
  await robin.locator('#item [data-gap]', { hasText: 'Yes, all working' }).click();
  await robin.waitForSelector('#item .told');
  const alex = await phone('alex');
  await alex.click('nav [data-tab=buy]'); await alex.click(`#feed [data-open="${l.id}"]`);
  assert.match(await alex.innerText('#item .told'), /Works properly/);
  assert.equal(await alex.locator('#item [data-gap]').count(), 0);
  for (const p of [robin, alex]) { assert.deepEqual(p.errors, []); await p.context().close(); }
});
