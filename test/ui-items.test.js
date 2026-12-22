'use strict';
// Phone-sized browser journeys on the item page, against the real server.
// Needs Playwright with a Chromium. Skipped when Playwright isn't installed, so `npm test` still runs anywhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch (e) { /* not installed */ }
const skip = chromium ? false : 'Playwright is not installed (npm i -D playwright to run the browser test)';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-ui-items-'));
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

const as = (who, method, p, body, headers) => fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(headers || { 'x-person': who }) }, body: body && JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));
const DATA = 'data:image/png;base64,' + PNG.toString('base64');
const file = n => ({ name: n + '.png', mimeType: 'image/png', buffer: PNG });
const mineOf = async (who, title) => (await as(who, 'GET', '/api/view')).body.listings.find(l => l.title === title);

test('photos follow the listing\u2019s audience', { skip }, async () => {
  const { body: l } = await as('mum', 'POST', '/listings', { title: 'Family photo frame', price: 5, circle: 1, img: DATA });
  await as('mum', 'POST', `/listings/${l.id}/photos`, { img: DATA });
  const path = `/listings/${l.id}/photos`, key = (await as('', 'POST', '/agents', { name: 'nosy.example', owner: 'Nosy' })).body.key;
  assert.equal((await as('you', 'GET', path)).body.photos.length, 2);
  assert.equal((await as('grace', 'GET', path)).status, 404);
  assert.equal((await as('', 'GET', path, undefined, { authorization: 'Bearer ' + key })).status, 404);
  assert.equal((await as('', 'GET', path, undefined, {})).status, 404);
  await as('mum', 'PATCH', '/listings/' + l.id, { status: 'paused' });
  assert.equal((await as('you', 'GET', path)).status, 404);
  assert.equal((await as('mum', 'GET', path)).status, 200);
});

test('a card says condition and seller, and the item page has every photo, the old price and the facts', { skip }, async () => {
  const { body: l } = await as('grace', 'POST', '/listings', { title: 'Teak chair, green seat', description: 'Solid teak.', price: 60, floor: 41, category: 'Furniture', condition: 'Lightly used', img: DATA });
  for (let i = 0; i < 2; i++) await as('grace', 'POST', `/listings/${l.id}/photos`, { img: DATA });
  await as('grace', 'PATCH', '/listings/' + l.id, { price: 48 });
  const p = await phone('alex');
  const card = p.locator(`#feed [data-open="${l.id}"]`);
  assert.match(await card.innerText(), /48[\s\S]*S\$60[\s\S]*Teak chair[\s\S]*Lightly used \u00b7 Grace/);
  await card.click();
  const item = p.locator('#item');
  await p.waitForSelector('#item [data-shot="2"]');
  assert.match(await item.innerText(), /Teak chair[\s\S]*48[\s\S]*S\$60[\s\S]*Condition\s+Lightly used[\s\S]*Listed\s+Today[\s\S]*Solid teak[\s\S]*Grace, Ash Lane[\s\S]*2 things for sale/);
  assert.equal((await item.innerText()).includes('S$41'), false, 'the lowest price stays secret');
  await p.click('#item [data-shot="2"]');
  await p.waitForSelector('#item [data-shot="2"][aria-current]');
  await as('grace', 'PATCH', '/listings/' + l.id, { price: 46 });
  await p.waitForSelector('#item .cost >> text=46');
  await p.waitForSelector('#item [data-shot="2"][aria-current]');
  assert.ok(await p.evaluate(() => { const t = document.querySelector('#item .track'); return Math.round(t.scrollLeft / t.clientWidth) === 2; }), 'the refresh kept the photo Alex was on');
  assert.equal(await item.evaluate(d => d.scrollWidth > d.clientWidth), false);
  await shot(p, 'item-01');
  await p.click('#item [data-get1]');
  await card.locator('.st').waitFor();
  assert.equal(await card.locator('.was').count(), 0, 'what your agent is doing takes the old price\u2019s place on the card');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('more items below open in place, the seller\u2019s own first', { skip }, async () => {
  const p = await phone('alex');
  await p.locator('#feed [data-open]', { hasText: 'Pine desk' }).click();
  assert.match(await p.innerText('#item .also'), /^More from Grace[\s\S]*Teak chair[\s\S]*More around you[\s\S]*Bosch/);
  await p.locator('#item .also [data-open]', { hasText: 'Bosch' }).click();
  await p.waitForSelector('#item h2 >> text=Bosch');
  assert.equal(await p.locator('#item').evaluate(d => d.scrollTop), 0);
  assert.equal(await p.isVisible('#item [data-get1]'), true);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('seller: add photos to a draft, then change them in Edit', { skip }, async () => {
  const p = await phone('you');
  await tab(p, 'sell');
  await p.fill('#note', 'camping tent');
  await p.click('#describe');
  await p.setInputFiles('#dPhotos input', [file('a'), file('b'), file('c')]);
  await p.waitForSelector('#dPhotos [data-rm="2"]');
  assert.equal(await p.isVisible('#dPic img.big'), true, 'the first photo leads the draft');
  const title = await p.textContent('#pvTitle');
  await shot(p, 'item-02-draft');
  await p.click('#publish');
  await p.waitForSelector('#mine [data-open] .photo');
  const first = (await mineOf('you', title)).photo_ids;
  assert.equal(first.length, 3);
  await p.click('#mine [data-open]');
  await p.waitForSelector('#item [data-shot="2"]');
  await p.click('#item [data-edit]');
  await p.click('#ePics [data-rm="1"]');
  await p.click('#item [data-cancel]');
  assert.deepEqual((await mineOf('you', title)).photo_ids, first, 'Cancel changes nothing');
  await p.click('#item [data-edit]');
  await p.click('#ePics [data-rm="1"]');
  await p.setInputFiles('#ePics input', file('d'));
  await p.waitForSelector('#ePics [data-rm="2"]');
  await p.fill('#eCond', 'Like new');
  await p.click('#item form button[type=submit]');
  await p.waitForSelector('#item .dets >> text=Like new');
  const now = (await mineOf('you', title)).photo_ids;
  assert.equal(now.length, 3);
  assert.deepEqual(now.slice(0, 2), [first[0], first[2]]);
  await p.waitForSelector('#item [data-shot="2"]');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});
