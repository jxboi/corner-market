'use strict';
// The live simulation: several windows, each its own person, watching agents haggle move by move.
// Runs the server with a 1-second pace. Skipped when Playwright isn't installed.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch (e) { /* not installed */ }
const skip = chromium ? false : 'Playwright is not installed';

let server, base, browser;
const SHOTS = process.env.UI_SHOTS;
test.before(async () => {
  if (skip) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-live-'));
  Object.assign(process.env, { MARKET_DATA: path.join(dir, 'market.json'), MARKET_TIMER: 'off', MARKET_LOG: 'off', MARKET_LOG_FILE: 'off', MARKET_ENV_FILE: 'off', MARKET_PACE_SECONDS: '1' });
  delete process.env.OPENROUTER_API_KEY;
  ({ server } = require('../server/server'));
  await new Promise(ok => server.listen(0, ok));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
test.after(async () => {
  if (browser) await browser.close();
  if (server) { server.closeAllConnections?.(); await new Promise(ok => server.close(ok)); }
});

// One browser window per person: each has its own tab storage, picked with ?as=.
async function win(who) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', e => p.errors.push(e.message));
  await p.goto(`${base}/?as=${who}#deals`);
  await p.waitForSelector('#asWrap:not([hidden])', { state: 'attached' });
  return p;
}

test('live: three windows watch three buyers\u2019 agents haggle for one bike, move by move, and the first two yeses win', { skip, timeout: 90_000 }, async () => {
  const r = await fetch(base + '/api/scenario', { method: 'POST', headers: { 'content-type': 'application/json', 'x-person': 'you' }, body: JSON.stringify({ id: 'competing-buyers' }) }).then(x => x.json());
  assert.equal(r.title, 'Three buyers want one bike');
  const robin = await win('you'), alex = await win('alex'), jordan = await win('jordan');
  assert.equal(await robin.textContent('#whoAv'), 'R');
  assert.equal(await jordan.textContent('#whoAv'), 'J');
  // The haggle unfolds live: Robin's window sees agents replying, without reloading.
  await robin.waitForSelector('#deals .typing', { timeout: 15000 });
  if (SHOTS) await robin.screenshot({ path: path.join(SHOTS, 'live-01-robin-typing.png') });
  const before = await robin.locator('#deals .msg:not(.typing)').count();
  await robin.waitForFunction(n => document.querySelectorAll('#deals .msg:not(.typing)').length > n, before, { timeout: 15000 });
  // Jordan's agent has a likely price; Jordan makes the offer in Jordan's window.
  await jordan.waitForSelector('#deals [data-yes]', { timeout: 30000 });
  if (SHOTS) await jordan.screenshot({ path: path.join(SHOTS, 'live-02-jordan-ready.png') });
  await jordan.click('#deals [data-yes]');
  // Robin sees Jordan's offer, and accepts it. The card stays on whoever Robin was looking at, so Jordan may be a row below it.
  await robin.locator('#deals', { hasText: /Jordan\s+(\u00b7 )?offers/ }).waitFor({ timeout: 15000 });
  const row = robin.locator('#deals [data-pick]', { hasText: 'Jordan' }); if (await row.count()) await row.click();
  const jd = robin.locator('#deals .deal').filter({ has: robin.locator('[data-wants]', { hasText: 'Jordan offers' }) });
  await jd.locator('[data-wants]').waitFor({ timeout: 15000 });
  if (SHOTS) await robin.screenshot({ path: path.join(SHOTS, 'live-03-robin-chooses.png') });
  await jd.locator('[data-yes]').click();
  // The price is agreed. Both confirm the place and time, each in their own window.
  await jordan.locator('#deals [data-pkok]').click({ timeout: 15000 });
  await robin.locator('text=Jordan said yes').waitFor({ timeout: 15000 });
  await robin.click('#deals [data-pkok]');
  // Alex's window updates on its own: another buyer got it.
  await alex.waitForSelector('#deals >> text=went with another buyer', { timeout: 15000 });
  if (SHOTS) await alex.screenshot({ path: path.join(SHOTS, 'live-04-alex-lost.png'), fullPage: false });
  for (const p of [robin, alex, jordan]) { assert.deepEqual(p.errors, []); await p.context().close(); }
});

test('live: anyone can join as a new person in their own window', { skip }, async () => {
  const p = await win('you');
  const w = await win('alex');
  await w.click('[role=tab][data-tab=buy]');
  await w.locator('#feed [data-open]').first().click();
  await p.click('#who');
  await p.click('#sheet summary:has-text("Demo controls")');
  await p.click('#sheet summary:has-text("Join as a new person")');
  await p.fill('#newName', 'Morgan');
  await p.click('#newWho button');
  await p.waitForFunction(() => document.querySelector('#whoAv').textContent === 'M');
  const people = await fetch(base + '/api/people').then(r => r.json());
  assert.ok(people.some(x => x.name === 'Morgan'));
  await w.waitForFunction(() => [...document.querySelectorAll('#as option')].some(o => o.textContent === 'Morgan'), null, { timeout: 10000 });
  assert.equal(await w.isVisible('#item'), true, 'someone joining doesn\u2019t close what Alex is looking at');
  await w.context().close();
  // Another window is still Robin: each window keeps its own person.
  const q = await win('you');
  assert.equal(await q.textContent('#whoAv'), 'R');
  assert.deepEqual([...p.errors, ...q.errors], []);
  await p.context().close(); await q.context().close();
});
