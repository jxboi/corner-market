'use strict';
// Phone-sized browser journeys on the item page, against the real server.
// Needs Playwright with a Chromium. Skipped when Playwright isn't installed, so `npm test` still runs anywhere.
const test = require('node:test');
const tap = require('./ui-tap');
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
  assert.match(await item.innerText(), /Teak chair[\s\S]*48[\s\S]*S\$60[\s\S]*Lightly used[\s\S]*Today[\s\S]*Solid teak[\s\S]*Grace, Ash Lane/);
  assert.equal((await item.innerText()).includes('S$41'), false, 'the lowest price stays secret');
  await p.click('#item [data-shot="2"]');
  await p.waitForSelector('#item [data-shot="2"][aria-current]');
  await as('grace', 'PATCH', '/listings/' + l.id, { price: 46 });
  await p.waitForSelector('#item .cost >> text=46');
  await p.waitForSelector('#item [data-shot="2"][aria-current]');
  assert.ok(await p.evaluate(() => { const t = document.querySelector('#item .track'); return Math.round(t.scrollLeft / t.clientWidth) === 2; }), 'the refresh kept the photo Alex was on');
  assert.equal(await item.evaluate(d => d.scrollWidth > d.clientWidth), false);
  await shot(p, 'item-01');
  await p.click('#item [data-get]');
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
  assert.equal(await p.isVisible('#item [data-get]'), true);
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
  await p.selectOption('#eCond', 'Like new');
  await p.click('#item form button[type=submit]');
  await p.waitForSelector('#item .dets >> text=Like new');
  const now = (await mineOf('you', title)).photo_ids;
  assert.equal(now.length, 3);
  assert.deepEqual(now.slice(0, 2), [first[0], first[2]]);
  await p.waitForSelector('#item [data-shot="2"]');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

// Safari on an iPhone 14 leaves about this much of the screen to the page.
// The item page slides up; measure it once it has landed.
const landed = p => p.evaluate(() => Promise.all(document.querySelector('#item').getAnimations().map(a => a.finished)));
const small = async p => { await p.setViewportSize({ width: 390, height: 664 }); await wait(100); };
const menuTop = p => p.evaluate(() => document.querySelector('nav.tabs').getBoundingClientRect().top);

test('phone space: four whole items on the first screen, and search stays in reach', { skip }, async () => {
  const p = await phone('alex');
  await small(p);
  const top = await menuTop(p);
  const boxes = await p.locator('#feed .tile').evaluateAll(ts => ts.map(t => { const r = t.getBoundingClientRect(); return [r.top, r.bottom]; }));
  assert.ok(boxes.filter(([a, b]) => a > 0 && b <= top).length >= 4, `whole items above the menu: ${JSON.stringify(boxes)}`);
  await p.evaluate(() => scrollTo(0, 400));
  await wait(100);
  for (const s of ['#want', '#talkBtn', '#who']) assert.ok(await p.evaluate(s => { const e = document.querySelector(s), r = e.getBoundingClientRect(); return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(s); }, s), `${s} can be tapped after scrolling`);
  await shot(p, 'space-01-around');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('category tabs filter the wall, the refresh keeps the choice, and typing searches everything', { skip }, async () => {
  const p = await phone('alex');
  const n = await p.locator('#feed .tile').count();
  await p.click('#cats [data-cat="Outdoors"]');
  assert.match(await p.innerText('#feed'), /tent/i);
  assert.doesNotMatch(await p.innerText('#feed'), /Bosch/);
  await wait(4600);
  assert.equal(await p.getAttribute('#cats [data-cat="Outdoors"]', 'aria-pressed'), 'true');
  await p.fill('#want', 'drill');
  assert.match(await p.innerText('#feed'), /Bosch/);
  assert.equal(await p.locator('#cats button').count(), 0);
  await p.fill('#want', '');
  await p.click('#cats [data-cat=""]');
  assert.equal(await p.locator('#feed .tile').count(), n);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('example searches show while the box is in use, and one tap uses it', { skip }, async () => {
  const p = await phone('alex');
  assert.equal(await p.isVisible('#wantEx'), false);
  await p.tap('#want');
  await p.locator('#wantEx button', { hasText: 'Tent' }).tap();
  assert.match(await p.inputValue('#want'), /tent/);
  assert.equal(await p.isVisible('#addWant'), true);
  await p.context().close();
});

test('deals: price, condition and the offer button share the first screen, and the picture opens the item with the whole description', { skip }, async () => {
  const { market } = require('../server/server');
  const desc = 'Oak bookcase with five shelves, bought in 2019. One shelf has a small water mark on the left. ' + 'It comes apart with one hex key, which is included.';
  const { body: l } = await as('you', 'POST', '/listings', { title: 'Oak bookcase', description: desc, price: 50, floor: 38, category: 'Furniture', condition: 'Used, good' });
  await as('alex', 'POST', '/watches', { listing: l.id, max: 50 });
  for (let i = 0; i < 30 && market.replyAll(); i++);
  const p = await phone('alex');
  await small(p);
  await tab(p, 'deals');
  const c = p.locator('#deals .deal').filter({ has: p.locator('[data-yes]') }).first();
  await c.waitFor();
  const go = await c.locator('[data-yes]').boundingBox();
  assert.ok(go.y + go.height <= await menuTop(p), `the offer button ends at ${go.y + go.height}`);
  await shot(p, 'space-02-deal');
  assert.match(await c.locator('.from').innerText(), /Robin \u00b7 Lightly used/);
  await c.locator('.head').click();
  await p.waitForSelector('#item h2 >> text=Oak bookcase');
  assert.match(await p.innerText('#item'), /hex key, which is included/);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

// Every box in CSS pixels, to check what shares the first screen.
const box = (p, s) => p.locator(s).first().boundingBox();
const bottom = async (p, s) => { const b = await box(p, s); return b.y + b.height; };

test('phone space: Sell shows the camera, the box, the whole shelf and what neighbours want at once', { skip }, async () => {
  const p = await phone('alex');
  await small(p);
  await tab(p, 'sell');
  const top = await menuTop(p);
  for (const s of ['#photoPick', '.tellit', '#mine .slot', '#theirWants .want-row']) assert.ok(await bottom(p, s) <= top, `${s} ends above the menu`);
  const wants = await p.locator('#theirWants .want-row').evaluateAll(r => r.map(x => x.getBoundingClientRect().top));
  assert.ok(wants.length > 1 && new Set(wants).size === 1, 'neighbours share one line');
  await shot(p, 'space-03-sell');
  await p.setViewportSize({ width: 320, height: 568 });
  // The headline is one line and stops before the round buttons.
  const end = await p.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.compose h1')); return { right: r.getBoundingClientRect().right, lines: r.getClientRects().length, btn: document.querySelector('#talkBtn').getBoundingClientRect().left }; });
  assert.ok(end.right <= end.btn && end.lines === 1, JSON.stringify(end));
  assert.ok(await bottom(p, '#mine .slot') <= await menuTop(p), 'the shelf still fits a small phone');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('phone space: a new listing shows its price, every condition and the button together, and editing keeps Save in reach', { skip }, async () => {
  const p = await phone('alex');
  await small(p);
  await tab(p, 'sell');
  await p.fill('#note', 'kids bike, blue');
  await p.click('#describe');
  await p.waitForSelector('#publish');
  const go = await box(p, '#publish');
  assert.ok(go.y + go.height <= await menuTop(p), 'the button is above the menu without scrolling');
  for (const s of ['#pvPrice', '#dSlide', '#dFloor', '#dPrice']) assert.ok(await bottom(p, s) <= go.y, `${s} is above the button`);
  const ends = await p.locator('#draft [data-qa]').evaluateAll(bs => bs.map(b => { const r = b.getBoundingClientRect(); return [r.right, r.bottom]; }));
  assert.equal(ends.length, 5);
  assert.ok(ends.every(([x, y]) => x <= 390 && y <= go.y), `no condition is hidden: ${JSON.stringify(ends)}`);
  await shot(p, 'space-04-draft');
  // Scrolled to the end, nothing is stuck under the button.
  await p.evaluate(() => scrollTo(0, 1e5));
  assert.ok(await bottom(p, '#publish') <= (await box(p, '#discard')).y);
  await p.locator('#draft [data-qa]').first().click();
  await p.click('#publish');
  await p.waitForSelector('#mine [data-open] .art');
  await p.locator('#mine [data-open]').first().click();
  await landed(p);
  for (const s of ['#item [data-edit]', '#item [data-pause]']) assert.ok(await bottom(p, s) <= 664, `${s} is on screen`);
  await p.click('#item [data-edit]');
  assert.equal(await p.isVisible('#item .pics'), false, 'the form replaces the picture');
  for (const s of ['#eTitle', '#eSlide', '#ePrice', '#eFloor', '#eCond', '#item form [type=submit]']) assert.ok(await bottom(p, s) <= 664, `${s} is on screen`);
  await p.fill('#eFloor', '9999');
  await p.click('#item form [type=submit]');
  assert.ok(await bottom(p, '#eErr') <= 664, 'a mistake is shown beside Save');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('phone space: what you watch for is one tab, and four items still fit under the agent\u2019s message', { skip }, async () => {
  const { market } = require('../server/server');
  const { body: l } = await as('you', 'POST', '/listings', { title: 'Garden bench', description: 'Teak.', price: 40, floor: 30, category: 'Garden', condition: 'Used, good' });
  await as('alex', 'POST', '/watches', { listing: l.id, max: 40 });
  await as('alex', 'POST', '/watches', { q: 'violin', max: 90 });
  for (let i = 0; i < 30 && market.replyAll(); i++);
  const p = await phone('alex');
  await small(p);
  await p.waitForSelector('#tell .bub');
  const top = await menuTop(p);
  const ends = await p.locator('#feed .tile').evaluateAll(ts => ts.map(t => t.getBoundingClientRect().bottom));
  assert.ok(ends.filter(b => b <= top).length >= 4, `whole items above the menu: ${JSON.stringify(ends)}`);
  await shot(p, 'space-05-around');
  assert.equal(await p.isVisible('#myWants'), false);
  await p.click('#cats [data-watching]');
  assert.match(await p.innerText('#myWants'), /violin up to S\$90/);
  await wait(4600);
  assert.equal(await p.isVisible('#myWants'), true, 'the refresh leaves it open');
  await p.click('#cats [data-watching]');
  assert.equal(await p.isVisible('#myWants'), false);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('phone space: a whole deal and the start of the next fit', { skip }, async () => {
  const { market } = require('../server/server');
  for (const title of ['Oak stool', 'Pine stool']) {
    const { body: l } = await as('you', 'POST', '/listings', { title, description: 'Solid.', price: 30, floor: 22, category: 'Furniture', condition: 'Used, good' });
    await as('alex', 'POST', '/watches', { listing: l.id, max: 30 });
  }
  for (let i = 0; i < 60 && market.replyAll(); i++);
  const p = await phone('alex');
  await small(p);
  await tab(p, 'deals');
  const cards = p.locator('#deals .deal').filter({ has: p.locator('[data-yes]') });
  await cards.nth(1).waitFor();
  const top = await menuTop(p), first = await cards.first().boundingBox();
  assert.ok(first.y + first.height <= top, `the first deal ends at ${first.y + first.height}`);
  assert.ok((await cards.nth(1).locator('.head').boundingBox()).y < top, 'the next one shows');
  const ys = await cards.first().locator('.decide button').evaluateAll(bs => bs.map(b => b.getBoundingClientRect().top));
  assert.equal(ys.length, 3, 'Another price, Ask and Pass, behind Other options');
  // Opening one of the small print lines gives it the whole width.
  await tap(cards.first().locator('.folds summary[aria-label="What the agents said"]'));
  assert.ok((await cards.first().locator('.folds details[open] .chat').boundingBox()).width > 300);
  await shot(p, 'space-06-deals');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('phone space: the item page puts the price beside the name', { skip }, async () => {
  const p = await phone('alex');
  await small(p);
  await p.locator('#feed .tile:not(.has-photo)').first().click();
  await landed(p);
  const n = await box(p, '#item h2'), c = await box(p, '#item .cost'), foot = await box(p, '#item .foot');
  assert.ok(c.x >= n.x + n.width && Math.abs(c.y - n.y) < 12, 'same row');
  for (const s of ['#item .dets', '#item .seller']) assert.ok(await bottom(p, s) <= foot.y, `${s} is on the first screen`);
  assert.match(await p.innerText('#item .seller'), /cash on pickup/);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

// Jx, 2026-12-22: "The whole app is starting to feel texty". Counts the words a person can see, so they don't creep back.
const seen = el => el.evaluate(e => {
  let n = 0; const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { const p = w.currentNode.parentElement; if (!p.closest('.vh, option') && p.checkVisibility({ visibilityProperty: true }) && getComputedStyle(p).fontSize !== '0px') n += (w.currentNode.data.match(/[\p{L}\p{N}$]\S*/gu) || []).length; }
  return n;
});
test('few words: a decision fits in 60, drawings have names for screen readers, and nothing slides sideways', { skip }, async () => {
  const { market } = require('../server/server');
  const { body: l } = await as('you', 'POST', '/listings', { title: 'Oak sideboard', description: 'Oak sideboard. One hinge is broken.', price: 90, floor: 60, category: 'Furniture', condition: 'Well used' });
  await as('alex', 'POST', '/watches', { listing: l.id, max: 88 });
  for (let i = 0; i < 30 && market.replyAll(); i++);
  for (const who of ['alex', 'you']) {
    const p = await phone(who); await small(p); await tab(p, 'deals');
    const c = p.locator('#deals .deal').filter({ has: p.locator('h3', { hasText: 'Oak sideboard' }) }); await c.waitFor();
    const n = await seen(c); assert.ok(n <= 60, `${who} reads ${n} words`);
    // Fewer words, but what's wrong shows without a tap, and what's unknown is one line.
    if (who === 'alex') { assert.match(await c.locator('.spots').innerText(), /broken[\s\S]*Pricey: others ask about S\$\d+/); assert.match(await c.locator('.fold > summary').first().innerText(), /unanswered by Robin/); await c.locator('[data-yes]').click(); await c.locator('text=You offered').waitFor(); }
    assert.equal(await p.locator('#deals summary, #deals button').evaluateAll(xs => xs.every(x => (x.getAttribute('aria-label') || x.textContent).trim())), true);
    assert.equal(await p.locator('#deals svg.ic').evaluateAll(xs => xs.every(x => x.getAttribute('aria-hidden') === 'true')), true);
    for (const t of ['buy', 'sell', 'deals']) { await tab(p, t); assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${t} fits the screen width`); }
    assert.deepEqual(p.errors, []); await p.context().close();
  }
});
