'use strict';
// Phone-sized browser journeys for someone new, a listing that isn't finished, and several buyers on one item, against the real server.
// Needs Playwright with a Chromium. Skipped when Playwright isn't installed, so `npm test` still runs anywhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch (e) { /* not installed */ }
const skip = chromium ? false : 'Playwright is not installed (npm i -D playwright to run the browser test)';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-ui-start-'));
process.env.MARKET_DATA = path.join(dir, 'market.json');
process.env.MARKET_TIMER = 'off';
process.env.MARKET_LOG = 'off';
process.env.MARKET_LOG_FILE = 'off';
process.env.MARKET_ENV_FILE = 'off';
delete process.env.OPENROUTER_API_KEY;

let server, base, browser;
const SHOTS = process.env.UI_SHOTS; // folder to save screenshots in, if set

async function phone(who) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, isMobile: true, hasTouch: true });
  await ctx.addInitScript(w => localStorage.setItem('cm-as', w), who);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.goto(base + '/');
  await page.waitForSelector('#asWrap:not([hidden])', { state: 'attached' });
  return page;
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const tab = (page, t) => page.click(`nav [data-tab=${t}]`);
// A small real PNG (8x8, orange) for photo uploads.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4/58BK2IYlRhUEgCvHn4QV7y6+gAAAABJRU5ErkJggg==', 'base64');
const wait = ms => new Promise(r => setTimeout(r, ms));
const file = n => ({ name: n + '.png', mimeType: 'image/png', buffer: PNG });

test.before(async () => {
  if (skip) return;
  ({ server } = require('../server/server'));
  await new Promise(ok => server.listen(0, ok));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
test.after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise(ok => server.close(ok));
});

const as = (who, method, p, body) => fetch(base + p, { method, headers: { 'content-type': 'application/json', 'x-person': who }, body: body && JSON.stringify(body) }).then(r => r.json());
const mk = () => require('../server/server').market;
const join = name => mk().addPerson({ name, street: 'Oak Street' }).id;
const reload = async p => { await wait(400); await p.reload(); await p.waitForSelector('#asWrap:not([hidden])', { state: 'attached' }); };

test('someone new is welcomed, adds family, and lists something only family sees', { skip }, async () => {
  const mei = join('Mei Tan'), p = await phone(mei);
  const hello = p.locator('#hello');
  await hello.locator('text=Hi Mei Tan').waitFor();
  assert.ok((await hello.innerText()).split(/\s+/).length <= 40, 'a few words');
  await shot(p, '80-hello');
  await hello.locator('[data-go=sell]').click();
  await p.fill('#note', 'Walnut bench, solid, S$45'); await p.click('#describe'); await p.waitForSelector('#publish');
  assert.equal(await p.locator('#dSees').innerText(), '', 'nothing to say while everyone sees it');
  await p.selectOption('#dCircle', '1');
  assert.match(await p.locator('#dSees').innerText(), /nobody will see it/);
  await p.click('#dSees [data-circle]');
  const row = n => p.locator('#circle .who-r', { hasText: n });
  await row('Mum').locator('[data-rel=family]').click();
  await p.waitForSelector('#circle > .who-r >> text=Mum');
  assert.equal(await row('Mum').locator('[data-rel=family]').getAttribute('aria-pressed'), 'true');
  await shot(p, '81-circle');
  await p.click('#sheet .top button');
  assert.match(await p.locator('#dSees').innerText(), /Only Mum will see it/);
  await p.click('#publish');
  await p.waitForSelector('#mine [data-open]');
  const sees = async who => (await as(who, 'GET', '/api/view')).listings.some(l => /bench/i.test(l.title));
  assert.deepEqual([await sees('mum'), await sees('tom'), await sees('alex')], [true, false, false]);
  await tab(p, 'buy'); assert.equal(await hello.isVisible(), false, 'gone once they have started');
  // Taken off again with a second tap.
  await p.click('#who'); await row('Mum').locator('[data-rel=family]').click();
  await p.waitForSelector('#circle > .who-r', { state: 'detached' });
  assert.equal(await sees('mum'), false);
  assert.deepEqual(p.errors, []); await p.context().close();
});

test('"Got it" puts the welcome away for good, and people who were here before never see it', { skip }, async () => {
  const p = await phone(join('Noor'));
  await p.click('#helloOk'); await p.waitForSelector('#hello', { state: 'hidden' });
  await reload(p); await p.waitForSelector('#feed .tile'); assert.equal(await p.locator('#hello').isVisible(), false);
  const r = await phone('you'); await r.waitForSelector('#feed .tile'); assert.equal(await r.locator('#hello').isVisible(), false);
  assert.deepEqual([...p.errors, ...r.errors], []); await p.context().close(); await r.context().close();
});

test('an unfinished listing survives a refresh: photos, words, prices, condition and who sees it', { skip }, async () => {
  const p = await phone('you');
  await tab(p, 'sell');
  // Before the agent has written anything.
  await p.fill('#note', 'Brass lamp, S$40'); await reload(p);
  await p.waitForFunction(() => document.getElementById('note').value === 'Brass lamp, S$40');
  await p.click('#describe'); await p.waitForSelector('#publish');
  await p.setInputFiles('#dPhotos input[type=file]', [file('a'), file('b')]);
  await p.waitForFunction(() => document.querySelectorAll('#dPhotos img').length === 2);
  await p.locator('#draft .chips button', { hasText: 'Well used' }).click();
  await p.fill('#dFloor', '31');
  await p.locator('#draft summary', { hasText: 'Edit details' }).click(); await p.fill('#dTitle', 'Grandad\u2019s lamp');
  await p.selectOption('#dCircle', '3');
  await reload(p); await p.waitForSelector('#publish');
  assert.equal(await p.locator('#tab-sell').isVisible(), true);
  assert.equal(await p.locator('#pvTitle').innerText(), 'Grandad\u2019s lamp');
  assert.deepEqual([await p.inputValue('#dPrice'), await p.inputValue('#dFloor'), await p.inputValue('#dCircle')], ['40', '31', '3']);
  assert.equal(await p.locator('#dPhotos img').count(), 2);
  assert.equal(await p.locator('#draft [aria-pressed=true]', { hasText: 'Well used' }).count(), 1);
  await p.click('#publish'); await p.waitForSelector('#mine [data-open]');
  const l = (await as('you', 'GET', '/api/view')).listings.find(x => /Grandad/.test(x.title));
  assert.deepEqual([l.price, l.floor, l.circle, l.condition, !!l.img, l.photo_ids.length], [40, 31, 3, 'Well used', true, 2]);
  await reload(p); await p.waitForSelector('#mine [data-open]'); await wait(300);
  assert.equal(await p.locator('#publish').count(), 0, 'listed once, not offered again');
  assert.equal(await p.inputValue('#note'), '');
  assert.deepEqual(p.errors, []); await p.context().close();
});

test('"Start again" clears it, and each person on a shared phone has their own', { skip }, async () => {
  const p = await phone('you');
  await tab(p, 'sell'); await p.fill('#note', 'Garden chair, S$20'); await p.click('#describe'); await p.waitForSelector('#publish');
  const be = async who => { await p.click('#who'); await p.selectOption('#as', who); await p.click('#sheet .top button'); };
  await be('alex'); await p.waitForSelector('#publish', { state: 'detached' });
  assert.equal(await p.inputValue('#note'), '', 'Alex never sees what Robin typed');
  await p.fill('#note', 'Alex\u2019s kettle');
  await be('you'); await p.waitForSelector('#publish');
  assert.equal(await p.locator('#pvTitle').innerText(), 'Garden chair');
  await p.click('#discard'); await p.fill('#note', ''); await reload(p); await wait(300);
  assert.equal(await p.locator('#publish').count(), 0); assert.equal(await p.inputValue('#note'), '');
  await be('alex'); await p.waitForFunction(() => /kettle/.test(document.getElementById('note').value));
  assert.deepEqual(p.errors, []); await p.context().close();
});

test('four buyers on one item are one card: compare, switch, and accept the one you want', { skip }, async () => {
  const m = mk(), l = await as('you', 'POST', '/listings', { title: 'Oak chest', desc: 'Solid oak.', price: 48, floor: 25, cat: 'Furniture', cond: 'Lightly used' });
  const who = ['Kim', 'Lee', 'Jo', 'Max'].map(join), max = [44, 40, 38, 36];
  for (const [i, w] of who.entries()) await as(w, 'POST', '/watches', { listing: l.id, max: max[i] });
  for (let i = 0; i < 40 && m.replyAll(); i++);
  const deal = w => m.dealsFor(l.id).find(d => m.watch(d.wid).buyer === w);
  for (const w of who.slice(0, 2)) await as(w, 'POST', `/deals/${deal(w).id}/confirm`, { yes: true });
  const p = await phone('you'); await tab(p, 'deals');
  const c = p.locator('#deals .deal', { hasText: 'Oak chest' });
  await c.locator('.oth.on').waitFor();
  assert.equal(await c.count(), 1);
  assert.match(await c.locator('[data-wants]').innerText(), /^Kim offers/);
  assert.match(await c.locator('.oth.on').innerText(), /Lee offers S\$\d+/);
  assert.match(await c.locator('.others .fold > summary').innerText(), /2 more interested/);
  assert.equal(await p.locator('#dealN').innerText(), await p.locator('#deals .grp span').first().innerText(), 'the badge counts cards');
  await shot(p, '82-one-card');
  await c.locator('.others .fold > summary').click(); await c.locator('.oth', { hasText: 'Jo is deciding' }).waitFor();
  // The one you look at stays while the page refreshes.
  await c.locator('.oth.on').click(); await c.locator('[data-wants]', { hasText: 'Lee offers' }).waitFor();
  await wait(4500); assert.match(await c.locator('[data-wants]').innerText(), /^Lee offers/);
  await c.locator('[data-yes]').click();
  await c.locator('[data-pkok], [data-plan]').first().waitFor({ state: 'attached' });
  assert.equal(deal(who[0]).state !== 'pickup' && deal(who[1]).state, 'pickup', 'Lee, not Kim');
  assert.equal(await c.count(), 1);
  assert.match(await c.innerText(), /agreed/);
  // An alert about a buyer in the rows opens that buyer.
  await p.goto(`${base}/?as=you&deal=${deal(who[0]).id}`); await p.waitForSelector(`[data-card="${deal(who[0]).id}"]`);
  assert.deepEqual(p.errors, []); await p.context().close();
});
