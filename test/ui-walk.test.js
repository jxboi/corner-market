'use strict';
// Phone-sized browser checks from walking a whole sale as a new seller and buyer: whose turn it is, and nothing in the way.
// Needs Playwright with a Chromium. Skipped when Playwright isn't installed, so `npm test` still runs anywhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch (e) { /* not installed */ }
const skip = chromium ? false : 'Playwright is not installed (npm i -D playwright to run the browser test)';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-ui-walk-'));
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
  if (server) { server.closeAllConnections?.(); await new Promise(ok => server.close(ok)); }
});

const as = (who, method, p, body) => fetch(base + p, { method, headers: { 'content-type': 'application/json', 'x-person': who }, body: body && JSON.stringify(body) }).then(r => r.json());
const mk = () => require('../server/server').market;
const join = name => mk().addPerson({ name, street: 'Oak Street' }).id;
const settle = () => { for (let i = 0; i < 40 && mk().replyAll(); i++); };
const reload = async p => { await wait(400); await p.reload(); await p.waitForSelector('#asWrap:not([hidden])', { state: 'attached' }); };

// Something of Robin's, with buyers whose agents have finished talking.
const sale = (title, ...buyers) => {
  const m = mk(), l = m.createListing('you', { title, desc: 'Solid.', price: 50, floor: 30, cat: 'Furniture', cond: 'Lightly used' });
  for (const [who, max] of buyers) m.createWatch(who, { listing: l.id, max });
  settle();
  return { l, deals: buyers.map(([who]) => m.dealsFor(l.id).find(d => m.watch(d.wid).buyer === who)) };
};
const done = async (...ps) => { for (const p of ps) { assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); assert.deepEqual(p.errors, []); await p.context().close(); } };

test('a new offer never swaps the card you are looking at', { skip }, async () => {
  const m = mk(), kim = join('Kim'), lee = join('Lee');
  const { deals: [k, l] } = sale('Oak chest', [kim, 38], [lee, 46]);
  m.confirm(k.id, kim, true);
  const p = await phone('you'); await tab(p, 'deals');
  const c = p.locator('#deals .deal', { hasText: 'Oak chest' });
  await c.locator('[data-wants]', { hasText: 'Kim offers' }).waitFor();
  await as(lee, 'POST', `/deals/${l.id}/confirm`, { yes: true }); assert.ok(l.price > k.price, 'Lee offers more');
  await c.locator('.oth.on', { hasText: 'Lee' }).waitFor({ timeout: 10000 });
  assert.match(await c.locator('[data-wants]').innerText(), /^Kim offers/, 'still Kim under your thumb');
  assert.match(await c.innerText(), new RegExp(`Lee offers S\\$${l.price}`), 'and the better offer is in view');
  await shot(p, '90-same-card');
  await c.locator('.oth.on').click(); await c.locator('[data-wants]', { hasText: 'Lee offers' }).waitFor();
  await done(p);
});

test('the backup buyer is told so, and an unanswered question says it is waiting', { skip }, async () => {
  const m = mk(), kim = join('Kim'), lee = join('Lee');
  const { deals: [k, l] } = sale('Pine shelf', [kim, 46], [lee, 44]);
  const p = await phone(lee); await tab(p, 'deals');
  const c = p.locator('#deals .deal', { hasText: 'Pine shelf' });
  await c.locator('.opts > summary').click(); await c.locator('[data-askmore]').click();
  await c.locator('form[data-ask] input').fill('Does it wobble?'); await c.locator('form[data-ask] button').click();
  await c.locator('text=Robin hasn\u2019t answered yet.').waitFor();
  assert.ok(await c.locator('[data-yes]').isVisible(), 'an offer doesn\u2019t have to wait for the answer');
  await c.locator('[data-yes]').click(); await c.locator('text=Waiting for Robin').waitFor();
  m.confirm(k.id, kim, true); m.confirm(k.id, 'you', true); assert.equal(k.state, 'pickup');
  await p.reload(); await tab(p, 'deals');
  await c.locator('text=Robin agreed with someone else first. You\u2019re the backup.').waitFor({ timeout: 10000 });
  assert.equal(await c.locator('text=Waiting for Robin').count(), 0);
  await shot(p, '91-backup');
  await done(p);
});

test('a sold item shows what it sold for, and buyers it ended for are not listed as news', { skip }, async () => {
  const m = mk(), kim = join('Kim'), lee = join('Lee');
  const { l, deals: [k, x] } = sale('Rattan chair', [kim, 42], [lee, 40]);
  m.confirm(k.id, kim, true); m.confirm(k.id, 'you', true); require('../server/scenarios').meet(m, k);
  assert.equal(l.status, 'sold'); assert.ok(k.price < l.price); assert.ok(!['ready', 'pickup'].includes(x.state));
  const p = await phone('you'); await tab(p, 'deals');
  await p.locator('.ticket', { hasText: 'Rattan chair' }).waitFor();
  assert.equal(await p.locator('#deals .grp', { hasText: 'Just ended' }).count(), 0, 'you know, you sold it');
  await tab(p, 'sell'); await p.locator(`#mine [data-open="${l.id}"]`).click();
  await p.locator('#item .name small', { hasText: 'sold' }).waitFor();
  assert.equal((await p.locator('#item .cost .pr').first().innerText()).replace(/\D/g, ''), String(k.price));
  await shot(p, '92-sold');
  await done(p);
});

test('on a long item page the name and price stay clear of the close button', { skip }, async () => {
  const m = mk(), l = m.createListing('you', { title: 'Walnut bookcase', desc: 'Solid walnut, five shelves. '.repeat(30), price: 95, floor: 70, cat: 'Furniture', cond: 'Lightly used' });
  const p = await phone('alex'); await p.locator(`#feed [data-open="${l.id}"]`).first().click();
  const bar = p.locator('#item .ibar'), shown = () => bar.evaluate(x => getComputedStyle(x).opacity);
  await bar.waitFor({ state: 'attached' }); await wait(500);
  assert.equal(await shown(), '0');
  await p.locator('#item').evaluate(x => x.scrollTo(0, 700)); await wait(500);
  assert.equal(await shown(), '1');
  assert.match(await bar.innerText(), /Walnut bookcase\s*S\$\s*95/);
  const pr = await bar.locator('.pr').boundingBox(), x = await p.locator('#item .xw button').boundingBox();
  assert.ok(pr.x + pr.width <= x.x, 'the close button doesn\u2019t cover the price');
  await shot(p, '93-strip');
  await p.locator('#item').evaluate(x => x.scrollTo(0, 0)); await wait(500); assert.equal(await shown(), '0');
  await done(p);
});

test('removing a listing takes two taps, and a listing with an agreed price stays', { skip }, async () => {
  const m = mk(), kim = join('Kim'), { l } = sale('Tin box'), { l: held, deals: [d] } = sale('Tin tray', [kim, 45]);
  m.confirm(d.id, kim, true); m.confirm(d.id, 'you', true); assert.equal(d.state, 'pickup');
  const p = await phone('you'), edit = async x => { await tab(p, 'sell'); await p.locator(`#mine [data-open="${x.id}"]`).click(); await p.click('#item [data-edit]'); await p.click('#item [data-gone=ask]'); };
  await edit(l);
  assert.equal(l.removed, undefined, 'the first tap only asks');
  await p.click('#item [data-gone=no]'); await p.click('#item [data-gone=ask]'); await shot(p, '94-remove');
  await p.click('#item [data-gone=yes]'); await p.waitForSelector('#toast >> text=Removed.');
  assert.equal(l.removed, true); await p.waitForSelector(`#mine [data-open="${l.id}"]`, { state: 'detached' });
  await edit(held); await p.click('#item [data-gone=yes]');
  await p.waitForSelector('text=You agreed a price with Kim. Call that off first.');
  assert.ok(!held.removed); await done(p);
});

test('a limit typed in the search box counts as you type', { skip }, async () => {
  const m = mk(); for (const [title, price] of [['Cork lamp', 22], ['Glass lamp', 45]]) m.createListing('you', { title, desc: 'Works.', price, floor: 15, cat: 'Home', cond: 'Lightly used' });
  const p = await phone('alex'), tiles = () => p.locator('#feed .tile').allInnerTexts().then(x => x.join('|'));
  await p.fill('#want', 'lamp under 30'); await p.locator('#feed .tile', { hasText: 'Cork lamp' }).waitFor();
  assert.doesNotMatch(await tiles(), /Glass lamp/); assert.equal(await p.innerText('#addWant'), 'Watch for more');
  assert.equal(await p.isVisible('#overNote'), false);
  await p.fill('#want', 'lamp under 10'); await p.locator('#overNote', { hasText: 'Nothing under S$10. Closest:' }).waitFor();
  const near = await tiles(); assert.ok(near.indexOf('Cork lamp') >= 0 && near.indexOf('Cork lamp') < near.indexOf('Glass lamp'), 'cheapest first');
  assert.equal(await p.innerText('#addWant'), 'Watch for it');
  await shot(p, '95-limit');
  await p.fill('#want', ''); await p.waitForSelector('#overNote', { state: 'hidden' });
  await done(p);
});

test('a neighbour\u2019s wish starts a listing, and who sees it is always in view', { skip }, async () => {
  const p = await phone('you'); await tab(p, 'sell');
  const chip = p.locator('[data-sellit]').first(), q = await chip.getAttribute('data-sellit');
  await chip.click(); assert.equal((await p.inputValue('#note')).toLowerCase(), `${q.toLowerCase()}, `);
  await p.click('#describe'); await p.waitForSelector('#publish');
  const see = await p.locator('#dCircle').boundingBox(), go = await p.locator('#publish').boundingBox(), nav = await p.locator('nav').first().boundingBox();
  assert.ok(see.y > 0 && see.y + see.height <= go.y && go.y + go.height <= nav.y, 'both show without scrolling');
  await shot(p, '96-seen-by');
  // Its price stays as set: lowering it is a switch that starts off.
  await p.click('#publish'); await p.waitForSelector('#toast >> text=Listed');
  const l = mk().s.listings.at(-1); assert.equal(l.fresh, false);
  await p.locator(`#mine [data-open="${l.id}"]`).click(); await p.locator('#item .fold > summary', { hasText: 'Only you see' }).click();
  const sw = p.locator('#item [data-fresh]'); assert.equal(await sw.isChecked(), false);
  await sw.check(); await wait(500); assert.equal(l.fresh, true);
  await shot(p, '97-lower-price');
  await done(p);
});
