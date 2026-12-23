'use strict';
// Phone-sized browser journey through the app, against the real server.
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-ui-'));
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
// The outside-agents page has no tab: it opens from the person menu.
const tab = async (page, t) => {
  if (t !== 'open') return page.click(`nav [data-tab=${t}]`);
  await page.click('#who');
  await page.click('#sheet [data-go=open]');
};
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

test('on a phone: tabs sit at the bottom, and nothing scrolls sideways', { skip }, async () => {
  const p = await phone('you');
  assert.equal(await p.isVisible('#tab-buy'), true, 'it opens on what is around you');
  const nav = await p.locator('nav.tabs').boundingBox();
  assert.ok(nav.y + nav.height >= 840, 'tab bar is at the bottom of the screen');
  for (const t of ['sell', 'buy', 'deals', 'open']) {
    await tab(p, t);
    const wide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(wide, false, `${t} fits the screen width`);
  }
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('seller: note, one tap to write, one tap to list, then the listing opens', { skip }, async () => {
  const p = await phone('you');
  await tab(p, 'sell');
  await shot(p, '01-sell');
  assert.equal(await p.isVisible('#describe'), false, 'no Write button until there is something to write from');
  await p.fill('#note', 'kids bike, blue, 20 inch wheels, bit of rust on the chain');
  await p.click('#describe');
  await p.waitForSelector('#publish');
  assert.equal(await p.isVisible('.compose'), false, 'the note form steps aside for the draft');
  assert.equal(await p.isVisible('#dTitle'), false, 'extra fields are tucked away');
  // One tap answers the agent's question, and the price follows the answer.
  assert.equal(await p.textContent('#pvPrice'), 'S$40');
  await p.click('[data-qa="Well used"]');
  await p.waitForFunction(() => document.querySelector('#pvPrice').textContent === 'S$32');
  assert.match(await p.textContent('#pvDesc'), /Condition: well used/);
  await shot(p, '02-draft');
  await p.click('#publish');
  await p.waitForSelector('#mine [data-open]');
  assert.equal(await p.isVisible('.compose'), true);
  assert.equal(await p.inputValue('#note'), '');
  const item = p.locator('#mine [data-open]').first();
  assert.match(await item.getAttribute('aria-label'), /Kids bike.*S\$32/, 'the new listing is first on the shelf');
  assert.equal(await item.locator('.tag').innerText(), 'S$32');
  await shot(p, '03-listed');
  // Priya watches for a kids bike, so her agent is straight on it.
  assert.match(await item.innerText(), /1 interested|offered|looks likely/);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('a photo with no AI on asks for a few words instead of guessing', { skip }, async () => {
  const p = await phone('alex');
  await tab(p, 'sell');
  await p.setInputFiles('#photo', { name: 'bike.png', mimeType: 'image/png', buffer: PNG });
  await p.waitForFunction(() => /few words/.test(document.querySelector('#aiState').textContent));
  assert.equal(await p.isVisible('.compose'), true);
  assert.equal(await p.textContent('#photoLabel'), 'Change photo');
  assert.match(await p.locator('#photoPick').evaluate(x => x.style.backgroundImage), /url\(/, 'the photo itself shows');
  await p.fill('#note', 'camping tent');
  await p.click('#describe');
  await p.waitForSelector('#draft img.big');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('the 4-second refresh keeps an opened listing, and a half-typed edit, as they were', { skip }, async () => {
  const p = await phone('you');
  await tab(p, 'sell');
  await p.click('#mine [data-open]');
  await tap(p.locator('#item summary', { hasText: 'Agent log' }));
  await wait(4600);
  assert.equal(await p.locator('#item details').first().evaluate(d => d.open), true);
  await p.click('#item [data-edit]');
  await p.fill('#eTitle', 'Kids bike, blue, nearly new');
  await wait(4600);
  assert.equal(await p.inputValue('#eTitle'), 'Kids bike, blue, nearly new');
  await p.fill('#ePrice', '10');
  await p.click('#item form button[type=submit]');
  assert.match(await p.textContent('#eErr'), /Your min \(S\$\d+\) is above your max \(S\$10\)/);
  await p.fill('#ePrice', '34');
  await p.click('#item form button[type=submit]');
  await p.waitForSelector('#item h2 >> text=nearly new');
  await shot(p, '03b-my-item');
  await p.click('#item [data-close]');
  assert.equal(await p.isVisible('#item'), false);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('selling: set the min and max with two dots, and answering a question no longer moves them; discard brings the camera back', { skip }, async () => {
  const p = await phone('alex');
  await tab(p, 'sell');
  await p.fill('#note', 'wooden stool');
  await p.click('#describe');
  await p.waitForSelector('#dSlide');
  const state = () => p.evaluate(() => Object.fromEntries(['dLow', 'dSlide', 'dFloor', 'dPrice'].map(i => [i, +document.getElementById(i).value])
    .concat([['pvPrice', document.getElementById('pvPrice').textContent]])));
  const both = (min, max) => ({ dLow: min, dSlide: max, dFloor: min, dPrice: max, pvPrice: 'S$' + max });
  // Where a dot is drawn, then a real drag from there.
  const dot = id => p.evaluate(i => { const r = document.getElementById(i), b = r.getBoundingClientRect(); return { x: b.left + 17 + (b.width - 34) * (r.value - r.min) / (r.max - r.min), y: b.top + b.height / 2 }; }, id);
  const drag = async (id, dx) => {
    await p.locator('#' + id).scrollIntoViewIfNeeded();
    const c = await dot(id);
    await p.mouse.move(c.x, c.y); await p.mouse.down(); await p.mouse.move(c.x + dx, c.y, { steps: 6 }); await p.mouse.up();
  };
  const start = await state();
  await drag('dSlide', 40);
  let s = await state();
  assert.ok(s.dPrice > start.dPrice, 'the max dot raises the price');
  assert.equal(s.dFloor, start.dFloor, 'and leaves the min alone');
  await drag('dLow', -20);
  const s2 = await state();
  assert.ok(s2.dFloor < start.dFloor, 'the min dot lowers the min');
  assert.equal(s2.dPrice, s.dPrice, 'and leaves the max alone');
  await shot(p, '03c-two-dots');
  // Dragged far past the other dot, each one stops there, and both can still be grabbed.
  await drag('dLow', 400);
  assert.deepEqual(await state(), both(s.dPrice, s.dPrice));
  assert.ok((await dot('dSlide')).x - (await dot('dLow')).x >= 33, 'at the same price the dots sit side by side');
  await shot(p, '03d-dots-meet');
  await drag('dSlide', 30);
  assert.ok((await state()).dPrice > s.dPrice, 'the max dot still moves up');
  await drag('dSlide', -400);
  assert.deepEqual(await state(), both(s.dPrice, s.dPrice));
  await drag('dLow', -60);
  assert.ok((await state()).dFloor < s.dPrice, 'the min dot still moves down');
  // The keyboard works too, and typed numbers move the dots.
  const k = await state();
  await p.locator('#dLow').press('ArrowLeft');
  assert.equal((await state()).dFloor, k.dFloor - 1);
  await p.fill('#dFloor', '18');
  await p.fill('#dPrice', '24');
  assert.deepEqual(await state(), both(18, 24));
  await p.click('[data-qa="Well used"]');
  await p.waitForFunction(() => /well used/.test(document.querySelector('#pvDesc').textContent));
  assert.equal(await p.textContent('#pvPrice'), 'S$24', 'the price the seller set stays');
  assert.deepEqual(await state(), both(18, 24), 'and so does the min');
  await p.click('#discard');
  assert.equal(await p.isVisible('.compose'), true);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('selling: the min and max set with the dots are what gets listed, and a min alone holds when the agent reprices', { skip }, async () => {
  const p = await phone('alex');
  await tab(p, 'sell');
  await p.fill('#note', 'wooden stool');
  await p.click('#describe');
  await p.waitForSelector('#dLow');
  // Only the min is set, as high as it goes. The answer below lowers the agent's own price.
  await p.locator('#dLow').press('End');
  const min = +await p.inputValue('#dFloor');
  await p.click('[data-qa="Well used"]');
  await p.waitForFunction(() => /well used/.test(document.querySelector('#pvDesc').textContent));
  assert.equal(+await p.inputValue('#dFloor'), min, 'the min the seller set stays');
  assert.ok(+await p.inputValue('#dPrice') >= min, 'the new price is not under it');
  await p.locator('#dSlide').press('ArrowRight');
  await p.locator('#dSlide').press('ArrowRight');
  const max = +await p.inputValue('#dPrice');
  assert.equal(max, min + 2);
  const sent = p.waitForRequest(r => r.method() === 'POST' && r.url().endsWith('/listings'));
  await p.click('#publish');
  const body = (await sent).postDataJSON();
  assert.deepEqual([body.floor, body.price], [min, max]);
  await p.waitForSelector('.compose:not([hidden])');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('editing a listing: the same two dots and boxes, room for a typed price, and condition picked from the five', { skip }, async () => {
  const l = await as('you', 'POST', '/listings', { title: 'Box of bricks', description: 'Washed.', category: 'Toys', condition: 'Complete, played with', price: 10, floor: 8 });
  const p = await phone('you');
  await tab(p, 'sell');
  await p.click(`#mine [data-open="${l.id}"]`);
  await p.click('#item [data-edit]');
  const v = id => p.inputValue('#' + id).then(Number);
  assert.deepEqual([await v('eLow'), await v('eSlide'), await v('eFloor'), await v('ePrice')], [8, 10, 8, 10]);
  assert.match(await p.innerText('.edit .minmax'), /Min\s*secret[\s\S]*Max\s*buyers see/);
  assert.equal(await p.inputValue('#eCond'), 'Well used');
  assert.deepEqual(await p.locator('#eCond option').allTextContents(), ['Brand new', 'Like new', 'Lightly used', 'Well used', 'Heavily used']);
  assert.match(await p.inputValue('#eDesc'), /Washed\. Complete, played with\./, 'the old words are kept');
  // Typing a price past the end of the line makes room for it, and the dot can then be dragged all the way back.
  await p.fill('#ePrice', '60');
  await p.locator('#ePrice').blur();
  assert.equal(await v('eSlide'), 60);
  const end = await p.getAttribute('#eSlide', 'max');
  // The item page slides up as it opens: measure the dot once it has stopped moving.
  await p.waitForFunction(() => { const y = document.getElementById('eSlide').getBoundingClientRect().top, same = y === window.lastY; window.lastY = y; return same; }, null, { polling: 100 });
  const c = await p.evaluate(() => { const r = document.getElementById('eSlide'), b = r.getBoundingClientRect(); return { x: b.left + 17 + (b.width - 34) * (r.value - r.min) / (r.max - r.min), y: b.top + b.height / 2 }; });
  await p.mouse.move(c.x, c.y); await p.mouse.down(); await p.mouse.move(c.x - 400, c.y, { steps: 6 }); await p.mouse.up();
  assert.deepEqual([await v('eSlide'), await v('ePrice'), await v('eFloor')], [8, 8, 8], 'it stops at the min');
  assert.equal(await p.getAttribute('#eSlide', 'max'), end, 'the line doesn\u2019t shift under the dot');
  await p.fill('#eFloor', '7');
  await p.locator('#eSlide').press('ArrowRight');
  await p.selectOption('#eCond', 'Lightly used');
  await shot(p, '03e-edit');
  const sent = p.waitForRequest(r => r.method() === 'PATCH');
  await p.click('#item form button[type=submit]');
  const body = (await sent).postDataJSON();
  assert.deepEqual([body.floor, body.price, body.cond], [7, 9, 'Lightly used']);
  await p.waitForSelector('#item [data-edit]');
  assert.match(await p.innerText('#item'), /Lightly used[\s\S]*S\$7 min/);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('one box: typing filters the wall, and an item opens full screen and closes again', { skip }, async () => {
  const p = await phone('alex');
  const all = await p.locator('#feed [data-open]').count();
  assert.equal(await p.isVisible('#addWant'), false);
  await p.fill('#want', 'a tent, under S$45');
  await p.waitForFunction(() => document.querySelectorAll('#feed [data-open]').length === 1);
  assert.ok(all > 1);
  assert.match(await p.innerText('#feed'), /Two-person tent/);
  assert.equal(await p.isVisible('#addWant'), true, 'and the agent can keep watching for it');
  await p.click('#feed [data-open]');
  assert.match(await p.innerText('#item'), /Two-person tent[\s\S]*Lightly used/);
  await p.click('#item [data-close]');
  await p.fill('#want', 'hovercraft');
  await p.waitForSelector('#feed .empty');
  await p.fill('#want', '');
  assert.equal(await p.locator('#feed [data-open]').count(), all);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

// Alex's requests over the API, to move days along or set a scene.
const as = (who, method, p, body) => fetch(base + p, { method, headers: { 'content-type': 'application/json', 'x-person': who }, body: body && JSON.stringify(body) }).then(r => r.json());
const card = (p, title) => p.locator('#deals .deal').filter({ has: p.locator('h3', { hasText: title }) });
const open = async (p, title) => { await tab(p, 'buy'); await p.locator('#feed [data-open]', { hasText: title }).first().click(); return p.locator('#item'); };
const settle = () => { const { market } = require('../server/server'); for (let i = 0; i < 30 && market.replyAll(); i++); };

test('buyer: "I\u2019m interested" commits to nothing; the agent comes back with a summary, and Alex makes the offer', { skip }, async () => {
  const p = await phone('alex');
  await tab(p, 'buy');
  await shot(p, '04-find');
  const desk = await open(p, 'Pine desk');
  await shot(p, '04b-item');
  assert.match(await desk.innerText(), /You decide later/);
  await desk.locator('[data-get]').click();
  await p.waitForSelector('#item', { state: 'hidden' });
  await as('alex', 'POST', '/api/tick'); await as('alex', 'POST', '/api/tick');
  await p.locator('#tell .bub', { hasText: 'Pine desk for S$' }).waitFor({ timeout: 10000 }); // the agent says so on Around
  await p.click('#tell .bub');
  const c = card(p, 'Pine desk');
  await c.locator('[data-yes]').waitFor({ timeout: 10000 });
  const text = await c.innerText();
  assert.match(text, /Grace \u00b7 Lightly used/);
  assert.doesNotMatch(text, /corner shop|8pm/, 'nothing about where or when yet');
  assert.match(await c.locator('[data-yes]').innerText(), /^Offer S\$\d+$/);
  assert.equal(await c.locator('.path').count(), 0, 'no stage bar under a price: it reads as a slider');
  assert.equal(await c.locator('details:has(> summary[aria-label="What the agents said"])').evaluate(d => d.open), false, 'the chat is folded away');
  await shot(p, '05-ready-for-you');
  // Grace is a demo resident who is happy with the price, so Alex's offer settles that. Place and time come next.
  await c.locator('[data-yes]').click();
  await c.locator('[data-pkok]').waitFor();
  assert.equal(await c.locator('.path [aria-current]').textContent(), 'Place and time');
  assert.match(await c.innerText(), /, 8pm\s+Outside Ada\u2019s corner shop/);
  await shot(p, '05b-place-and-time');
  await c.locator('[data-people]').click();
  await p.fill('#psayT', 'Could I collect Saturday morning instead?');
  await p.click('#psay button');
  await p.waitForSelector('#ptalk .msg.mine >> text=Saturday morning instead');
  await p.click('#pplan [data-pkok]'); // it can be confirmed from the chat too
  await p.waitForSelector('#ptalk .ev >> text=You confirmed');
  await p.click('#pchat form[method=dialog] button');
  await p.waitForSelector('#deals .ticket');
  await shot(p, '06-to-collect');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('watching: the agent only shows a match; the seller sees nothing until the buyer taps "I\u2019m interested"', { skip }, async () => {
  const l = await as('you', 'POST', '/listings', { title: 'Cello, half size', desc: 'With bow and soft case.', price: 90, floor: 70, cat: 'Music', circle: 4 });
  const p = await phone('alex');
  await tab(p, 'buy');
  await p.fill('#want', 'cello, under S$85');
  await p.click('#addWant');
  await p.waitForFunction(() => /Found 1 for you/.test(document.querySelector('#wantState').textContent));
  await tab(p, 'deals');
  const c = card(p, 'Cello');
  await c.waitFor();
  assert.equal(await p.locator('#deals .grp h2', { hasText: 'Spotted' }).count(), 1);
  assert.match(await c.innerText(), /over your S\$85/);
  await shot(p, '16-spotted');
  const r = await phone('you');
  await tab(r, 'deals');
  assert.equal(await card(r, 'Cello').count(), 0, 'Robin isn\u2019t told');
  await c.locator('[data-interest]').click();
  await card(r, 'Cello').waitFor({ timeout: 10000 });
  // The stage says it's only interest, on both sides, and there's nothing to say yes to.
  await c.locator('.path [aria-current]', { hasText: 'Interested' }).waitFor({ state: 'attached' });
  for (const x of [c, card(r, 'Cello')]) { assert.equal(await x.locator('.path [aria-current]').textContent(), 'Interested'); assert.equal(await x.locator('[data-yes]').count(), 0); }
  await shot(p, '17-interested');
  assert.deepEqual([...p.errors, ...r.errors], []);
  const { deals } = await as('alex', 'GET', '/deals');
  await as('alex', 'POST', `/deals/${deals.find(d => d.listing.id === l.id).id}/confirm`, { yes: false });
  await p.context().close(); await r.context().close();
});

test('ready: ask more, offer another price, and the seller accepts or passes', { skip }, async () => {
  const l = await as('you', 'POST', '/listings', { title: 'Violin with case', desc: 'Full size violin.', price: 100, floor: 80, cat: 'Music', circle: 4 });
  const { deals: [{ id }] } = await as('alex', 'POST', '/watches', { listing: l.id, max: 95 });
  settle();
  const p = await phone('alex'), r = await phone('you');
  await tab(p, 'deals'); await tab(r, 'deals');
  const a = card(p, 'Violin'), b = card(r, 'Violin');
  await tap(a.locator('[data-askmore]'));
  await a.locator('form[data-ask] input').fill('Does it need new strings?');
  await a.locator('form[data-ask] button').click();
  await b.locator('form[data-reply] input').fill('No, changed last month.');
  await b.locator('form[data-reply] button').click();
  await a.locator('.msg', { hasText: 'changed last month' }).first().waitFor({ timeout: 10000 });
  assert.equal(await a.locator('form.own').count(), 0);
  await tap(a.locator('[data-name]'));
  // The price moves with + and \u2212, or by typing it, and the button follows.
  const now = +await a.locator('form.own input').inputValue();
  await a.locator('[data-step="-1"]').click();
  assert.equal(await a.locator('[data-yes]').innerText(), `Offer S$${now - 5}`);
  await a.locator('form.own input').fill('99');
  assert.match(await a.innerText(), /Over your top price \(S\$95\)/);
  await a.locator('form.own input').fill('75');
  await wait(4600); // the refresh doesn't wipe what Alex typed
  assert.equal(await a.locator('form.own input').inputValue(), '75');
  await a.locator('[data-yes]', { hasText: 'Offer S$75' }).click();
  await a.locator('text=Waiting for Robin').waitFor();
  await b.locator('[data-yes]', { hasText: 'Accept S$75' }).waitFor({ timeout: 10000 });
  assert.match(await b.innerText(), /Below your min \(S\$80\)/);
  assert.doesNotMatch(await a.innerText(), /S\$80/, 'Alex never learns the lowest price');
  await b.scrollIntoViewIfNeeded();
  await shot(r, '18-seller-offer');
  assert.equal(await r.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await b.locator('[data-yes]').click();
  await a.locator('[data-pkok]').waitFor({ timeout: 10000 });
  assert.equal((await as('alex', 'GET', `/deals/${id}`)).price, 75);
  assert.deepEqual([...p.errors, ...r.errors], []);
  await p.context().close(); await r.context().close();
});

test('one button on an item, no price or yes to set first, and a second buyer starts straight away', { skip }, async () => {
  const l = await as('you', 'POST', '/listings', { title: 'Tin whistle', desc: 'Key of D, plays fine.', price: 9, floor: 6, cat: 'Music', circle: 4 });
  await as('grace', 'POST', '/watches', { listing: l.id, max: 9 });
  const p = await phone('alex');
  const item = await open(p, 'Tin whistle');
  assert.deepEqual(await item.locator('.foot button').allInnerTexts(), ['I\u2019m interested']);
  assert.equal(await item.locator('input').count(), 0);
  await item.locator('[data-get]').click();
  await p.waitForSelector('#item', { state: 'hidden' });
  await tab(p, 'deals');
  await card(p, 'Tin whistle').waitFor();
  assert.doesNotMatch(await p.innerText('#deals'), /in line/);
  settle();
  await card(p, 'Tin whistle').locator('[data-yes]').waitFor({ timeout: 10000 });
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('seller: a question left for later is asked once on the item\u2019s card, and one answer reaches every buyer', { skip }, async () => {
  const l = await as('you', 'POST', '/listings', { title: 'Wool rug', desc: 'Red.', cond: 'Brand new', price: 30, floor: 20, cat: 'Home', circle: 4 });
  for (const who of ['alex', 'grace']) await as(who, 'POST', '/watches', { listing: l.id, max: 30 });
  settle();
  const p = await phone('you');
  await tab(p, 'deals');
  const asks = p.locator('#deals form.gap');
  await asks.first().waitFor({ state: 'attached' });
  assert.equal(await p.locator('#deals .deal', { hasText: 'Wool rug' }).count(), 1);
  assert.equal(await asks.count(), 1);
  await tap(asks.locator('input'));
  await asks.locator('input').fill('160 by 230 cm');
  await asks.locator('button').click();
  await asks.waitFor({ state: 'detached' });
  const seen = (await as('alex', 'GET', '/api/view')).deals.find(d => d.listing.id === l.id);
  assert.match(JSON.stringify(seen.checks), /160 by 230 cm/);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('seller: buyers\u2019 questions come once, right after listing, and never again in a deal', { skip }, async () => {
  const p = await phone('you');
  await tab(p, 'sell');
  await p.fill('#note', 'Mountain bike, blue, 16 gears, used, S$45');
  await p.click('#describe');
  await p.waitForSelector('#publish', { timeout: 10000 });
  assert.equal(await p.locator('#dCompete, #dAuto').count(), 0);
  await p.click('#publish');
  const asks = p.locator('#asks');
  await asks.locator('text=Buyers will ask').waitFor();
  assert.match(await asks.innerText(), /1\/2/);
  await shot(p, '21-asks');
  await asks.locator('[data-gap]').first().click();
  await asks.locator('text=2/2').waitFor();
  await asks.locator('[data-a="Not sure"]').click();
  await asks.waitFor({ state: 'hidden' });
  const l = (await as('you', 'GET', '/api/view')).listings.filter(x => x.seller.id === 'you').at(-1);
  assert.deepEqual([l.gaps.length, l.unsure.length], [0, 1]);
  await as('alex', 'POST', '/watches', { listing: l.id, max: l.price });
  await tab(p, 'deals');
  const c = p.locator(`#deals .deal`, { hasText: l.title }).filter({ hasText: 'Alex' }).first();
  await c.waitFor({ timeout: 10000 });
  assert.equal(await c.locator('[data-check]').count(), 0, 'nothing is asked twice');
  // What Robin wasn't sure of can still be cleared up on the item.
  await tab(p, 'sell');
  await p.click(`#mine [data-open="${l.id}"]`);
  assert.equal(await p.locator('#item [data-a="Not sure"]').count(), 0);
  await p.locator('#item [data-gap]').first().click();
  await p.locator('#item .note.check').waitFor({ state: 'detached' });
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('the confirm link shows an outside agent\u2019s person the summary, takes a question, and makes the offer', { skip }, async () => {
  const l = await as('you', 'POST', '/listings', { title: 'Ukulele', desc: 'Small chip on the body.', price: 30, floor: 22, cat: 'Music', circle: 4 });
  const { key } = await as('you', 'POST', '/agents', { name: 'bot', owner: 'Ada' });
  const H = { 'content-type': 'application/json', authorization: `Bearer ${key}` };
  const w = await fetch(base + '/watches', { method: 'POST', headers: H, body: JSON.stringify({ listing: l.id, max: 28, delegate: true }) }).then(r => r.json());
  settle();
  const d = await fetch(`${base}/deals/${w.deals[0].id}`, { headers: H }).then(r => r.json());
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const p = await ctx.newPage();
  await p.goto(base + d.confirm_path);
  assert.match(await p.innerText('body'), /could work\. Nothing is agreed until you both say yes[\s\S]*Small chip on the body[\s\S]*You agree the place and time after the price/);
  await p.fill('#ask', 'Does it hold its tuning?');
  await p.click('button:has-text("Ask more")');
  await p.waitForSelector('text=Does it hold its tuning?');
  await shot(p, '19-confirm-link');
  await p.click('button:has-text("Make offer")');
  await p.waitForSelector('text=Your yes is in. Waiting for the seller');
  // Robin accepts. The same link is now where Ada's person settles the place and time, and writes to Robin.
  await as('you', 'POST', `/deals/${d.id}/confirm`, { yes: true });
  await p.goto(base + d.confirm_path);
  assert.match(await p.innerText('body'), /You both said yes to S\$\d+\. Next, confirm the place and time/);
  await p.fill('#msg', 'Can you bring the case?'); await p.click('button:has-text("Send")');
  await p.waitForSelector('text=You: Can you bring the case?');
  assert.equal((await as('you', 'GET', `/deals/${d.id}`)).unread, 1);
  await p.click('summary'); await p.selectOption('#time', '18:00'); await p.fill('#place', 'Bishan MRT <b>'); await p.click('button:has-text("Suggest this")');
  await p.waitForSelector('text=You\u2019re happy with this. Waiting for the seller');
  await as('you', 'POST', `/deals/${d.id}/moves`, { type: 'pickup', date: (await as('you', 'GET', `/deals/${d.id}`)).pickup.date, time: '19:00' });
  await p.goto(base + d.confirm_path);
  await p.waitForSelector('text=The seller is happy with this');
  await shot(p, '19b-confirm-link-pickup');
  await p.click('button:has-text("Works for me")');
  await p.waitForSelector('text=Agreed: you both said yes');
  assert.equal((await as('you', 'GET', `/deals/${d.id}`)).state, 'confirmed');
  await ctx.close();
});

test('call it off after the price is agreed: asked once more first, and both sides see it end', { skip }, async () => {
  const l = await as('you', 'POST', '/listings', { title: 'Accordion', desc: 'Red.', price: 60, floor: 45, cat: 'Music', circle: 4 });
  const { deals: [{ id }] } = await as('alex', 'POST', '/watches', { listing: l.id, max: 58 });
  settle();
  await as('alex', 'POST', `/deals/${id}/confirm`, { yes: true }); await as('you', 'POST', `/deals/${id}/confirm`, { yes: true });
  const a = await phone('alex'), r = await phone('you');
  await tab(a, 'deals'); await tab(r, 'deals');
  await tap(card(a, 'Accordion').locator('[data-off]'));
  await card(a, 'Accordion').locator('[data-nocancel]').click();
  assert.equal((await as('alex', 'GET', `/deals/${id}`)).state, 'pickup');
  await tap(card(a, 'Accordion').locator('[data-off]'));
  await card(a, 'Accordion').locator('[data-calloff]').click();
  await r.locator('.news', { hasText: 'Alex backed out of your Accordion' }).waitFor({ timeout: 10000 });
  assert.equal((await as('you', 'GET', `/listings/${l.id}`)).status, 'live');
  assert.deepEqual([...a.errors, ...r.errors], []);
  await a.context().close(); await r.context().close();
});

test('without a server, the demo page has the same two steps: price, then place and time', { skip }, async () => {
  const p = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(), errors = [];
  p.on('pageerror', e => errors.push(e.message));
  // The page keeps its state to itself, so the test opens a small door into it.
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace('const S={', 'window.sim={get S(){return S},agree,show,render};const S={');
  await p.route('http://demo.test/**', x => new URL(x.request().url()).pathname === '/' ? x.fulfill({ contentType: 'text/html', body: html }) : x.abort());
  await p.goto('http://demo.test/#sell');
  await p.evaluate(() => { const { S, agree, show, render } = window.sim; S.listings.push({ ...S.listings[0], id: 9001, seller: 'you', title: 'Test stool', status: 'live', log: [], price: 20, floor: 15 }); S.wants.push({ id: 9002, who: 'grace', q: 'stool', words: [], max: 20 }); S.deals.push({ id: 9003, lid: 9001, wid: 9002, stage: 'talking', msgs: [], offer: 18 }); agree(S.deals.at(-1), S.listings.at(-1), S.wants.at(-1)); show('deals'); render(); });
  const c = card(p, 'Test stool');
  await c.locator('[data-yes]').click();
  assert.match(await c.innerText(), /Saturday afternoon, 2pm\s+Outside Ada/);
  await c.locator('[data-pkok]').click();
  assert.equal(await p.evaluate(() => window.sim.S.deals.find(d => d.id === 9003).stage), 'done');
  assert.deepEqual(errors, []);
  await p.context().close();
});

test('watches: add one, change its price, stop it', { skip }, async () => {
  const p = await phone('alex');
  await tab(p, 'buy');
  await p.fill('#want', 'sofa, under S$60');
  await p.click('#addWant');
  await p.waitForSelector('#myWants [data-wedit]');
  await p.locator('#myWants .watch', { hasText: 'sofa' }).locator('[data-wedit]').click();
  await p.fill('#wMax', '75');
  await p.click('#myWants form button[type=submit]');
  await p.waitForSelector('#myWants .watch >> text=up to S$75');
  await p.locator('#myWants .watch', { hasText: 'sofa' }).locator('[data-wedit]').click();
  await p.click('#myWants [data-wstop]');
  await p.waitForFunction(() => !document.querySelector('#myWants').textContent.includes('sofa'));
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('prices show in Singapore dollars on every tab, and a budget typed in dollars is understood', { skip }, async () => {
  const p = await phone('alex');
  await tab(p, 'buy');
  for (const [typed, max] of [['bookcase, 35 dollars', 35], ['wheelbarrow under $55', 55], ['violin, S$1,200', 1200]]) {
    await p.fill('#want', typed);
    await p.click('#addWant');
    await p.waitForSelector(`#myWants .watch >> text=up to S$${max}`);
  }
  await p.fill('#want', '');
  await p.locator('#feed [data-open]').first().click();
  const item = p.locator('#item');
  assert.match(await item.innerText(), /S\$\d/);
  await shot(p, '20-sgd-buy');
  await p.click('#item [data-close]');
  for (const t of ['sell', 'buy', 'deals', 'open']) {
    await tab(p, t);
    const { page, wide } = await p.evaluate(() => ({ page: document.documentElement.outerHTML.replace(/<script[\s\S]*?<\/script>/g, ''), wide: document.documentElement.scrollWidth > innerWidth }));
    assert.doesNotMatch(page, /\u00a3|GBP/, `${t} has no pounds`);
    assert.equal(wide, false, `${t} fits the screen width`);
  }
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('questions: the seller is only asked when the listing doesn\u2019t say, and answers in one line', { skip }, async () => {
  const H = { 'content-type': 'application/json' };
  const post = (who, path, body) => fetch(base + path, { method: 'POST', headers: { ...H, 'x-person': who }, body: JSON.stringify(body) }).then(r => r.json());
  const l = await post('you', '/listings', { title: 'Oak bookcase', desc: 'Oak bookcase, five shelves.', price: 50, floor: 40, cat: 'Furniture', circle: 4 });
  const w = await post('alex', '/watches', { listing: l.id, max: 45, ask: 'Does it come with wall fixings?' });
  const id = w.deals[0].id;
  const p = await phone('you');
  await tab(p, 'deals');
  await p.waitForSelector(`#deals form[data-reply="${id}"]`);
  assert.match(await p.textContent('#deals .grp h2'), /Needs you/);
  await shot(p, '08-seller-question');
  await p.fill(`#deals form[data-reply="${id}"] input`, 'Yes, two brackets.');
  await p.click(`#deals form[data-reply="${id}"] button`);
  await p.waitForSelector(`#deals form[data-reply="${id}"]`, { state: 'detached' });
  const d = await fetch(base + '/deals/' + id, { headers: { 'x-person': 'alex' } }).then(r => r.json());
  assert.equal(d.moves.filter(m => m.type === 'answer').at(-1).text, 'Yes, two brackets.');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('pickup settings: each day keeps its own times, and pick your door or name a public spot', { skip }, async () => {
  const p = await phone('alex');
  await p.click('#who');
  const row = d => p.locator(`#prefDays [data-day=${d}]`), sw = d => row(d).locator('.sw'), says = d => row(d).locator('small').textContent();
  const time = x => p.locator(`#prefDays [data-pslot="${x}"]`), saved = async () => (await as('alex', 'GET', '/api/view')).prefs;
  const until = async f => { for (let i = 0; i < 40 && !f(await saved()); i++) await wait(50); assert.ok(f(await saved()), JSON.stringify(await saved())); };
  await row('Weekday').waitFor();
  // What Alex saved before is all still there, and nothing is open until it's tapped.
  assert.deepEqual([await says('Weekday'), await says('Saturday'), await says('Sunday')], ['Evening', 'Morning', '']);
  assert.equal(await sw('Sunday').getAttribute('aria-checked'), 'false');
  assert.equal(await p.locator('#prefDays .chips:visible').count(), 0);
  // Switching a day on offers nothing by itself. Only a tapped time does.
  await sw('Sunday').click();
  assert.equal(await says('Sunday'), 'Pick a time');
  await p.click('#sheet form[method=dialog] button');
  assert.deepEqual((await saved()).slots, ['Weekday evening', 'Saturday morning']);
  await p.click('#who');
  assert.equal(await sw('Sunday').getAttribute('aria-checked'), 'false', 'closed without a time: still off');
  // Two quick taps both count.
  await sw('Sunday').click();
  await time('Sunday morning').click(); await time('Sunday evening').click();
  assert.equal(await says('Sunday'), 'Morning, evening');
  await shot(p, '09-pickup-settings');
  await until(v => v.slots.join() === 'Weekday evening,Saturday morning,Sunday morning,Sunday evening');
  // One tap turns a day off. The last one stays, so agents always have a time.
  await sw('Sunday').click(); await sw('Saturday').click();
  await until(v => v.slots.join() === 'Weekday evening');
  await sw('Weekday').click();
  await p.getByText('Keep at least one pickup time.').waitFor();
  assert.equal(await sw('Weekday').getAttribute('aria-checked'), 'true');
  // Public unless you say otherwise. A typed spot is saved even when the next tap is on a switch.
  const meet = p.locator('#prefMeet');
  assert.equal(await meet.getAttribute('aria-checked'), 'true');
  await p.fill('#prefSpot', 'Bishan MRT, Exit A');
  await meet.click();
  assert.equal(await p.isVisible('#prefSpot'), false);
  assert.equal(await p.textContent('#prefDoor'), 'At my door');
  await until(v => v.place === 'door' && v.spot === 'Bishan MRT, Exit A');
  await meet.click();
  await until(v => v.place === 'meet');
  await p.reload(); await p.click('#who'); await row('Weekday').waitFor();
  assert.equal(await p.inputValue('#prefSpot'), 'Bishan MRT, Exit A');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  // Leave Alex as before for the tests that follow.
  await as('alex', 'PATCH', '/api/me', { slots: ['Weekday evening', 'Saturday morning', 'Sunday morning'], spot: '' });
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('two windows: price first, then each confirms the place and time, they chat, and a change needs the other\u2019s yes', { skip }, async () => {
  await as('you', 'PATCH', '/api/me', { spot: 'Bishan MRT, Exit A', slots: ['Weekday afternoon'] });
  await as('alex', 'PATCH', '/api/me', { slots: ['Weekday afternoon'] });
  const l = await as('you', 'POST', '/listings', { title: 'Folding stool', description: 'Folds flat.', category: 'Furniture', condition: 'Good', price: 30, floor: 20, circle: 4 });
  await as('alex', 'POST', '/watches', { listing: l.id, max: 30 });
  await as('alex', 'POST', '/api/tick'); await as('alex', 'POST', '/api/tick');
  const a = await phone('alex'), r = await phone('you');
  for (const p of [a, r]) {
    await tab(p, 'deals');
    const c = card(p, 'Folding stool'); await c.locator('[data-yes]').waitFor({ timeout: 10000 });
    assert.doesNotMatch(await c.innerText(), /Bishan/);
    await c.locator('[data-yes]').click();
  }
  const ticket = p => p.locator('#deals .ticket', { hasText: 'Folding stool' });
  for (const p of [a, r]) {
    const c = card(p, 'Folding stool'); await c.locator('[data-pkok]').waitFor({ timeout: 10000 });
    assert.match(await c.innerText(), /, 2pm\s+Bishan MRT, Exit A/);
    assert.equal(await ticket(p).count(), 0, 'not agreed yet');
    if (p === a) await shot(p, '12-place-and-time');
    await c.locator('[data-pkok]').click();
    if (p === a) { await c.getByText('You said yes. Robin\u2019s turn').waitFor(); await r.getByText('Alex said yes').waitFor({ timeout: 10000 }); }
  }
  await ticket(r).waitFor(); await ticket(a).waitFor({ timeout: 10000 });
  assert.match(await ticket(a).innerText(), /, 2pm\s+Bishan MRT, Exit A/);
  await shot(a, '13-ticket');
  // They write to each other. Robin sees it's unread, reads it, and answers.
  await ticket(a).locator('[data-people]').click();
  await a.fill('#psayT', 'Running late that day. Could we do 6.30?'); await a.click('#psay button');
  await a.waitForSelector('#ptalk .msg.mine');
  await ticket(r).locator('.chatb .n', { hasText: '1' }).waitFor({ timeout: 10000 });
  await shot(r, '13b-unread');
  await ticket(r).locator('[data-people]').click();
  await r.waitForSelector('#ptalk .msg:not(.mine) >> text=Running late');
  assert.equal(await r.locator('#ptalk .ag').count(), 0, 'no agents in this chat');
  await r.fill('#psayT', 'Sure, suggest it here.'); await r.click('#psay button');
  await a.waitForSelector('#ptalk .msg:not(.mine) >> text=suggest it here', { timeout: 10000 });
  // Alex suggests a new time and place without leaving the chat.
  await a.locator('#pplan summary').click();
  await a.selectOption('#pplan [name=time]', '18:30'); await a.selectOption('#pplan [name=place]', '');
  await a.fill('#pplan [name=other]', 'Void deck, Block 12');
  await wait(4600); // the refresh leaves a half-filled form alone
  assert.deepEqual([await a.inputValue('#pplan [name=time]'), await a.inputValue('#pplan [name=other]')], ['18:30', 'Void deck, Block 12']);
  await shot(a, '13c-chat-suggest');
  await a.click('#pplan form button');
  await a.getByText('You said yes. Robin\u2019s turn').first().waitFor();
  await r.waitForSelector('#pplan [data-pkok]', { timeout: 10000 });
  await shot(r, '14-chat-new-time');
  await r.click('#pchat form[method=dialog] button');
  assert.match(await ticket(r).innerText(), /Keep .*2pm/);
  assert.match(await ticket(r).locator('.stub').innerText(), /2pm\s+Bishan/, 'the ticket keeps the agreed one');
  assert.match(await r.textContent('#deals .grp h2'), /Needs you/);
  await shot(r, '14b-new-time');
  await ticket(r).locator('[data-pkok]').click();
  await ticket(r).locator('.stub .when', { hasText: ', 6.30pm' }).waitFor();
  assert.match(await ticket(r).locator('.stub').innerText(), /Void deck, Block 12/);
  assert.deepEqual([...a.errors, ...r.errors], []);
  await as('you', 'PATCH', '/api/me', { spot: '', slots: ['Saturday morning', 'Saturday afternoon', 'Sunday afternoon'] });
  await as('alex', 'PATCH', '/api/me', { slots: ['Weekday evening', 'Saturday morning', 'Sunday morning'] });
  await a.context().close(); await r.context().close();
});

test('the person menu switches who you are', { skip }, async () => {
  const p = await phone('you');
  await p.click('#who');
  assert.equal(await p.isVisible('#sheet'), true);
  await shot(p, '07-menu');
  await p.selectOption('#as', 'alex');
  await p.click('#sheet form[method=dialog] button');
  assert.equal(await p.textContent('#whoAv'), 'A');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('bundle, swap and hold: from "Swap or add" under More, and the seller decides a swap', { skip }, async () => {
  const H = { 'content-type': 'application/json' };
  const post = (who, path, body) => fetch(base + path, { method: 'POST', headers: { ...H, 'x-person': who }, body: JSON.stringify(body) }).then(r => r.json());
  const a = await post('you', '/listings', { title: 'Garden chair', desc: 'Folding chair.', price: 20, floor: 15, cat: 'Furniture', circle: 4 });
  const b = await post('you', '/listings', { title: 'Garden table', desc: 'Folding table.', price: 25, floor: 18, cat: 'Furniture', circle: 4 });
  const mine = await post('alex', '/listings', { title: 'Rose bush cuttings', desc: 'Six cuttings.', price: 12, floor: 8, cat: 'Home', circle: 4 });
  await post('alex', '/watches', { listing: a.id, max: 14 });
  const p = await phone('alex');
  await tab(p, 'deals');
  const card = p.locator('#deals .deal').filter({ has: p.locator('h3', { hasText: /^Garden chair$/ }) });
  await tap(card.locator('summary', { hasText: 'Swap or add' }));
  await shot(p, '10-more-options');
  await card.locator(`[data-bundle="${b.id}"]`).click();
  await p.waitForSelector('#deals .deal >> text=Garden chair + Garden table');
  // Swap on the bundle deal: only Robin can decide it.
  const bundle = p.locator('#deals .deal').filter({ has: p.locator('h3', { hasText: 'Garden chair + Garden table' }) });
  await tap(bundle.locator('summary', { hasText: 'Swap or add' }));
  await bundle.locator(`[data-swap="${mine.id}"]`).click();
  await p.waitForSelector('#deals >> text=Robin\u2019s turn');
  const r = await phone('you');
  await tab(r, 'deals');
  await r.waitForSelector('#deals [data-swapok]');
  await shot(r, '11-seller-swap');
  await r.click('#deals [data-swapok]');
  await r.waitForSelector('#deals >> text=Waiting for Alex');
  assert.deepEqual([...p.errors, ...r.errors], []);
  await p.context().close(); await r.context().close();
});

test('swap with no cash: the buyer\u2019s one tap on "Make offer: swap" agrees it', { skip }, async () => {
  const post = (who, path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-person': who }, body: JSON.stringify(body) }).then(r => r.json());
  const l = await post('you', '/listings', { title: 'Bird table', desc: 'Wooden.', price: 24, floor: 16, cat: 'Other', circle: 4 });
  const mine = await post('alex', '/listings', { title: 'Fern cuttings', desc: 'Six.', price: 12, floor: 8, cat: 'Home', circle: 4 });
  await post('alex', '/watches', { listing: l.id, max: 17 });
  const [a, r] = [await phone('alex'), await phone('you')];
  await tab(a, 'deals'); await tab(r, 'deals');
  const card = p => p.locator('#deals .deal').filter({ has: p.locator('h3', { hasText: 'Bird table' }) });
  await tap(card(a).locator('summary', { hasText: 'Swap or add' }));
  await card(a).locator(`[data-swap="${mine.id}"]`).click();
  await card(r).locator('[data-swapok]').click();
  await card(a).locator('[data-yes]', { hasText: 'Offer swap' }).click();
  await card(a).locator('[data-pkok]').click();
  await card(r).locator('[data-pkok]').click({ timeout: 10000 });
  await card(a).locator('[data-early]').waitFor({ timeout: 10000 });
  assert.match(await card(a).innerText(), /Swap, no cash/);
  await card(a).locator('[data-early]').click(); // days before the pickup, so it asks first
  await card(a).locator('[data-collected]').click();
  await a.waitForFunction(() => /Swapped with Robin/.test(document.querySelector('#deals').textContent));
  assert.doesNotMatch(await card(a).innerText(), /S\$0/);
  assert.deepEqual([...a.errors, ...r.errors], []);
  await a.context().close(); await r.context().close();
});

test('Agents tab: a ready-to-paste Claude setup and HTTP snippet for this server, and a watch that lets the market haggle', { skip }, async () => {
  const H = { 'content-type': 'application/json', 'x-person': 'you' };
  await fetch(base + '/listings', { method: 'POST', headers: H, body: JSON.stringify({ title: 'Pine desk', desc: 'Small pine desk.', price: 30, floor: 22, cat: 'Furniture', circle: 4 }) });
  const p = await phone('you');
  await tab(p, 'open');
  assert.equal(await p.locator('nav [aria-selected=true]').count(), 0);
  const cfg = JSON.parse(await p.textContent('#mcpCfg'));
  assert.equal(cfg.mcpServers['corner-market'].env.CORNER_MARKET_URL, base, 'the Claude setup points at this server');
  assert.match(await p.textContent('#curl'), new RegExp(`${base}/watches[\\s\\S]*"delegate":true`));
  assert.equal(await p.isVisible('#req'), false, 'the request box is folded away');
  await shot(p, '12-agents');
  await p.click('summary:has-text("Try a request here")');
  await p.click('#reqEx [data-r="Register"]');
  await p.click('#send');
  await p.waitForFunction(() => /"key"/.test(document.querySelector('#resp').textContent));
  await p.click('#reqEx [data-r="Watch"]');
  await p.click('#send');
  await p.waitForFunction(() => /"delegate": true/.test(document.querySelector('#resp').textContent));
  const t = await p.textContent('#resp'), r = JSON.parse(t.slice(t.indexOf('{')));
  assert.ok(r.deals.some(d => d.listing.title === 'Pine desk' && d.moves.length > 0), 'the market\u2019s agent made the first offer for the outside agent');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('polish: competing offers share one card, best price first, and a long chat shows only the latest message', { skip }, async () => {
  const { market } = require('../server/server');
  const H = { 'content-type': 'application/json' };
  const post = (who, p, body) => fetch(base + p, { method: 'POST', headers: { ...H, 'x-person': who }, body: JSON.stringify(body) }).then(r => r.json());
  const l = await post('you', '/listings', { title: 'Oak bookshelf', desc: 'Five shelves, solid oak.', price: 50, floor: 30, cat: 'Furniture', circle: 4 });
  await post('alex', '/watches', { listing: l.id, max: 34 });
  await post('tom', '/watches', { listing: l.id, max: 45 });
  for (let i = 0; i < 30 && market.replyAll(); i++);
  const p = await phone('you');
  await tab(p, 'deals');
  const mine = p.locator('#deals .deal').filter({ has: p.locator('h3', { hasText: /^Oak bookshelf$/ }) });
  // Tom, a demo neighbour, has offered. Alex hasn't, so there's nothing to accept from Alex yet.
  await mine.locator('.oth', { hasText: 'Alex is deciding' }).waitFor();
  assert.equal(await mine.count(), 1, 'one card for the item');
  assert.match(await mine.locator('[data-wants]').innerText(), /Tom offers/);
  await mine.locator('.oth').click();
  await mine.locator('.oth', { hasText: 'Tom offers' }).waitFor();
  assert.equal(await mine.locator('[data-yes], .own').count(), 0, 'no offer from Alex yet, so nothing to accept');
  await tab(p, 'buy'); await tab(p, 'deals');
  for (const d of market.dealsFor(l.id)) if (d.state === 'ready' && !d.yes.buyer) await post(market.watch(d.wid).buyer, `/deals/${d.id}/confirm`, { yes: true });
  await mine.locator('.oth.on', { hasText: 'offers' }).waitFor({ timeout: 10000 });
  const prices = (await mine.locator('button[data-yes], .oth').allTextContents()).map(t => +t.match(/S\$(\d+)/)[1]);
  assert.equal(prices.length, 2, 'both offers are in view');
  assert.ok(prices[0] > prices[1], `best price first: ${prices}`);
  // A talking deal with a few questions: only the last message shows, the rest fold away.
  const l2 = await post('you', '/listings', { title: 'Brass doorstop', desc: 'Heavy brass doorstop.', price: 20, floor: 15, cat: 'Home', circle: 4 });
  const w = await post('alex', '/watches', { listing: l2.id, max: 18 });
  const d = w.deals[0];
  for (const t of ['Is it heavy?', 'Is it brass all through?', 'Any dents?']) await post('alex', `/deals/${d.id}/moves`, { type: 'ask', text: t });
  const a = await phone('alex');
  await tab(a, 'deals');
  const card = a.locator('#deals .deal').filter({ has: a.locator('h3', { hasText: /^Brass doorstop$/ }) });
  await card.locator('summary', { hasText: /\d earlier/ }).waitFor();
  assert.equal(await card.locator('.chat > .msg:not(.typing):visible').count(), 1, 'the latest message shows');
  assert.deepEqual([...p.errors, ...a.errors], []);
  await p.context().close(); await a.context().close();
});

test('a deal that got to a price and then lapsed says so to both people, not "No deal"', { skip }, async () => {
  const { market } = require('../server/server');
  const post = (who, p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-person': who }, body: JSON.stringify(body) }).then(r => r.json());
  const l = await post('you', '/listings', { title: 'Blue scooter', desc: 'Kick scooter.', price: 40, floor: 30, cat: 'Outdoors', circle: 4 });
  const { deals: [{ id }] } = await post('alex', '/watches', { listing: l.id, max: 36 });
  for (let i = 0; i < 30 && market.replyAll(); i++);
  const d = market.deal(id);
  assert.equal(d.state, 'ready');
  await post('alex', `/deals/${id}/confirm`, { yes: true }); // Alex says yes, Robin never does
  for (let i = 0; i < 3; i++) market.tick();
  for (const [who, late] of [['you', 'you'], ['alex', 'Robin, no. 7']]) {
    const p = await phone(who);
    await tab(p, 'deals');
    const card = p.locator('#deals .deal').filter({ has: p.locator('h3', { hasText: /^Blue scooter$/ }) });
    await card.waitFor();
    const text = await card.innerText();
    assert.match(text, /Ran out of time/i);
    assert.doesNotMatch(text, /No deal/i);
    assert.ok(text.includes(`The agents got to S$${d.price}, but ${late} didn't say yes within 2 days`), text);
    await card.scrollIntoViewIfNeeded();
    await shot(p, `15-lapsed-${who}`);
    assert.deepEqual(p.errors, []);
    await p.context().close();
  }
});

test('on a phone: a quiet Deals screen is compact, says what the agent is doing, and shows the latest past deal', { skip }, async () => {
  const m = require('../server/server').market;
  const kim = m.addPerson({ name: 'Kim', street: 'Oak Street' }).id;
  const p = await phone(kim);
  await tab(p, 'deals');
  await p.waitForSelector('.quiet');
  assert.doesNotMatch(await p.textContent('#deals'), /Nothing to decide|come and get you|Watching|Past deals/);

  // Two finished deals, three watches still running, and one that has run out.
  for (const title of ['Oak bookcase', 'Copper kettle']) {
    const l = m.createListing('you', { title, desc: 'In good shape.', price: 50, floor: 38 });
    m.createWatch(kim, { listing: l.id, max: 50 });
    for (let i = 0; i < 30 && m.replyAll(); i++);
    const d = m.s.deals.find(x => x.lid === l.id && m.watch(x.wid).buyer === kim);
    m.confirm(d.id, kim, true); m.confirm(d.id, 'you', true); require('../server/scenarios').meet(m, d); d.collected = true;
  }
  for (const q of ['camera tripod', 'rice cooker', 'road helmet', 'snow globe']) m.createWatch(kim, { q, max: 30 });
  m.s.watches.at(-1).expires = m.s.day - 1;
  m.s.alerts = [];
  await p.goto(base + '/#deals'); await p.reload();
  await p.waitForSelector('.quiet p');
  assert.equal(await p.textContent('.quiet p'), 'Watching 3 things for you');
  assert.match(await p.textContent('#deals .deal h3'), /Copper kettle/);
  assert.equal(await p.textContent('#deals .grp span'), '2');
  for (const [width, height] of [[390, 844], [320, 568]]) {
    await p.setViewportSize({ width, height });
    const at = await p.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(), x = ['.quiet h1', '.quiet .ag', '.quiet [data-go]', '#deals .grp', '#deals .deal'].map(r);
      return { gaps: x.slice(1).map((b, i) => b.top - x[i].bottom), end: x[4].bottom, nav: r('nav.tabs').top, y: scrollY, wide: document.documentElement.scrollWidth > innerWidth }; });
    assert.ok(at.gaps.every(g => g >= 0 && g <= 40), `no big gaps at ${width}: ${at.gaps}`);
    assert.ok(at.end <= at.nav, `the latest past deal is above the tab bar at ${width}`);
    assert.equal(at.y, 0); assert.equal(at.wide, false);
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await shot(p, 'quiet-deals');
  await p.click('#deals details[data-k=past] > summary');
  assert.equal(await p.isVisible('#deals details[data-k=past] .deal'), true);
  await p.click('.quiet [data-go]');
  assert.equal(await p.isVisible('#want'), true);
  // Their three watches sit side by side on Around.
  const pills = await p.$$eval('#myWants .pill', bs => bs.map(b => b.getBoundingClientRect()).map(r => [r.left, r.right]));
  assert.ok(pills.length >= 3); pills.slice(1).forEach(([left], i) => assert.ok(left >= pills[i][1], 'watches don\u2019t overlap'));
  assert.deepEqual(p.errors, []);
});

test('on a phone: the menu is the page\u2019s own colour, with one rounded pill for the tab you\u2019re on', { skip }, async () => {
  const p = await phone('you');
  const look = () => p.evaluate(() => {
    const css = (e, x) => getComputedStyle(e, x), nav = document.querySelector('nav.tabs'), on = [...nav.querySelectorAll('button')].filter(b => css(b, '::before').backgroundColor !== 'rgba(0, 0, 0, 0)');
    const pill = on[0] && css(on[0], '::before'), i = document.createElement('i'); i.style.color = 'var(--field)'; document.body.append(i); const room = css(i).color; i.remove();
    return { nav: css(nav).backgroundColor, page: css(document.body).backgroundColor, room, line: css(nav).boxShadow, fade: css(nav, '::before').backgroundImage, pills: on.map(b => b.dataset.tab), pill: pill?.backgroundColor, round: parseFloat(pill?.borderTopLeftRadius), top: parseFloat(pill?.top) };
  });
  for (const colorScheme of ['light', 'dark']) {
    await p.emulateMedia({ colorScheme });
    for (const t of ['buy', 'sell', 'deals', 'open']) {
      await tab(p, t);
      const s = await look();
      assert.equal(s.nav, s.page, `${t}: the menu matches the page in ${colorScheme}`);
      assert.equal(s.line, 'none'); assert.match(s.fade, /gradient/);
      if (t === 'open') { assert.deepEqual(s.pills, []); continue; }
      assert.equal(s.page, s.room, `${t} is its own colour all the way down`);
      assert.deepEqual(s.pills, [t]); assert.notEqual(s.pill, s.nav, 'the pill stands out'); assert.ok(s.round >= 14 && s.top > 0);
      await shot(p, `menu-${t}-${colorScheme}`);
    }
  }
  // Checking a listing is a plain page, so the menu is plain there too.
  await p.emulateMedia({ colorScheme: 'light' });
  await tab(p, 'sell'); await p.fill('#note', 'kids bike, blue'); await p.click('#describe'); await p.waitForSelector('#publish');
  const s = await look();
  assert.equal(s.nav, s.page); assert.notEqual(s.page, s.room); assert.deepEqual(s.pills, ['sell']); assert.notEqual(s.pill, s.nav);
  // The last row of the wall can be scrolled clear of the fade.
  await tab(p, 'buy'); await p.evaluate(() => scrollTo(0, 1e6));
  const gap = await p.evaluate(() => document.querySelector('nav.tabs').getBoundingClientRect().top - document.querySelector('#feed').getBoundingClientRect().bottom);
  assert.ok(gap >= 27, `the last row clears the fade: ${gap}`);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('on a phone: the Sell box grows with the words, with even space above and below', { skip }, async () => {
  const p = await phone('you');
  await tab(p, 'sell');
  const box = () => p.$eval('#note', n => { const c = getComputedStyle(n), pad = parseFloat(c.paddingTop); return { h: n.clientHeight, all: n.scrollHeight, lines: (n.clientHeight - pad - parseFloat(c.paddingBottom)) / parseFloat(c.lineHeight), even: c.paddingTop === c.paddingBottom }; });
  for (const [text, lines] of [['', 1], ['kids bike', 1], ['grey 3 seater sofa, IKEA, cat-free home, small stain on one cushion', 2], ['', 1]]) {
    await p.fill('#note', text);
    const b = await box();
    assert.equal(b.lines, lines, `"${text}" shows as ${lines} line(s)`); assert.equal(b.all, b.h, 'nothing is cut off'); assert.ok(b.even);
    if (lines === 2) await shot(p, 'sell-two-lines');
  }
  await p.dispatchEvent('#examples [data-ex] >> nth=1', 'click'); // examples are hidden once you have things on your shelf
  const ex = await box(); assert.equal(ex.all, ex.h, 'an example fits too');
  await p.fill('#note', 'a long story about a sofa '.repeat(20));
  assert.equal((await box()).h, 160, 'a very long note stops growing and scrolls');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('on a phone: the top edge is one fixed strip in the page\u2019s colour, so Safari\u2019s bar follows every tab', { skip }, async () => {
  const p = await phone('you');
  // iPhone Safari looks just inside the top edge, in the middle, for a fixed element, and uses its plain background colour.
  const top = () => p.evaluate(() => {
    const css = getComputedStyle, i = document.createElement('i'); i.style.color = 'var(--field)'; document.body.append(i); const room = css(i).color; i.remove();
    return [4, 8].map(y => { let e = document.elementFromPoint(innerWidth / 2, y); while (e && !/fixed|sticky/.test(css(e).position)) e = e.parentElement;
      return e && { id: e.id, bg: css(e).backgroundColor, room, poster: document.querySelector('#dPic') && css(document.querySelector('#dPic')).backgroundColor, tall: e.offsetHeight > 10, wide: e.offsetWidth === document.documentElement.clientWidth, plain: css(e).backgroundImage === 'none' && css(e).opacity === '1' }; });
  });
  const check = async (where, want = 'room') => { for (const s of await top()) { assert.ok(s, `${where}: a fixed strip is at the top`); assert.equal(s.id, 'edge', where); assert.equal(s.bg, s[want], `${where}: the top matches`); assert.ok(s.tall && s.wide && s.plain, where); } };
  for (const colorScheme of ['light', 'dark']) {
    await p.emulateMedia({ colorScheme });
    for (const t of ['buy', 'sell', 'buy', 'deals', 'sell', 'open', 'buy']) {
      await tab(p, t); await check(`${t} in ${colorScheme}`);
      await p.evaluate(() => scrollTo(0, 300)); await check(`${t} scrolled in ${colorScheme}`);
    }
  }
  await p.emulateMedia({ colorScheme: 'light' });
  // It doesn't cover the buttons.
  await tab(p, 'sell'); await p.evaluate(() => scrollTo(0, 0));
  assert.ok(await p.evaluate(() => document.querySelector('#edge').getBoundingClientRect().bottom <= document.querySelector('#who').getBoundingClientRect().top));
  await shot(p, 'top-edge-sell');
  // While checking a listing the top of the page is its picture, so the strip takes the picture's colour, then goes back.
  await p.fill('#note', 'kids bike, blue'); await p.click('#describe'); await p.waitForSelector('#publish');
  await check('checking a listing', 'poster'); await shot(p, 'top-edge-draft');
  await tab(p, 'buy'); await check('Around, mid-draft');
  await tab(p, 'sell'); await p.click('#discard'); await check('after starting again');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('seller, AI off: a price typed in the note is the price, and a lowest stays secret', { skip }, async () => {
  const p = await phone('you');
  await tab(p, 'sell');
  const draft = async note => {
    await p.fill('#note', note); await p.click('#describe'); await p.waitForSelector('#publish');
    const v = { price: +await p.inputValue('#dPrice'), floor: +await p.inputValue('#dFloor'), title: await p.textContent('#pvTitle'), desc: await p.textContent('#pvDesc') };
    return v;
  };
  const again = async () => { await p.click('#discard'); await p.waitForSelector('#note', { state: 'visible' }); };
  const is = async (note, price, floor, title) => { const v = await draft(note); assert.deepEqual([v.price, v.floor, v.title], [price, floor, title], note); await again(); return v; };
  await is('Walnut bench, solid, S$50', 50, 38, 'Walnut bench, solid');
  await is('Mountain bike, blue, 16 gears, S$60 neg', 60, 45, 'Mountain bike, blue');
  await is('Piano S$1,200. Must collect', 1200, 900, 'Piano, Must collect');
  await is('desk lamp with shade, bought for S$200, asking 80 dollars', 80, 60, 'Desk lamp with shade');
  await is('I want S$30 for my reading lamp', 30, 23, 'Reading lamp');
  // Money that isn't an asking price changes nothing, and neither do other numbers.
  const plain = await draft('Oddly shaped vase'); await again();
  for (const n of ['Oddly shaped vase, paid S$300', 'Oddly shaped vase, 20 inch']) { const v = await draft(n); assert.equal(v.price, plain.price, n); await again(); }
  // The lowest price is for the agent only: buyers never see it.
  const v = await draft('Velvet armchair, selling for S$120, lowest S$90');
  assert.deepEqual([v.price, v.floor], [120, 90]); assert.doesNotMatch(v.title + v.desc, /90|120|lowest/i);
  await p.click('#publish');
  await p.waitForSelector('#mine [data-open][aria-label^="Velvet armchair"]');
  const seen = (await as('alex', 'GET', '/api/view')).listings.find(l => /^Velvet armchair/.test(l.title));
  assert.equal(seen.price, 120); assert.doesNotMatch(JSON.stringify(seen), /\b90\b|lowest/i);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});
