'use strict';
// Phone-sized browser journeys for when a deal doesn't go to plan, and for going back. Against the real server.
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-ui-calloff-'));
process.env.MARKET_DATA = path.join(dir, 'market.json');
process.env.MARKET_TIMER = 'off';
process.env.MARKET_LOG = 'off';
process.env.MARKET_LOG_FILE = 'off';
process.env.MARKET_ENV_FILE = 'off';
delete process.env.OPENROUTER_API_KEY;

let app, base, browser;
const SHOTS = process.env.UI_SHOTS; // folder to save screenshots in, if set
test.before(async () => {
  if (skip) return;
  app = require('../server/server');
  await new Promise(ok => app.server.listen(0, ok));
  base = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch();
});
test.after(async () => { await browser?.close(); if (app) await new Promise(ok => app.server.close(ok)); });

async function phone(url) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 700 }, deviceScaleFactor: SHOTS ? 2 : 1, isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); p.setDefaultTimeout(10_000);
  p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  // Something to fall back to, so leaving the app would show.
  await p.goto(base + '/docs/api'); await p.goto(base + url);
  await p.waitForSelector('#asWrap:not([hidden])', { state: 'attached' });
  await p.waitForFunction(() => document.querySelector('#feed .tile, #mine [data-open], #deals .deal'));
  return p;
}
const shot = async (p, n) => { if (SHOTS) { await p.waitForTimeout(400); await p.screenshot({ path: path.join(SHOTS, n + '.png') }); } };
const done = async (...ps) => { for (const p of ps) { assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); assert.deepEqual(p.errors, []); await p.context().close(); } };
const deal = (title, { agree = false } = {}) => {
  const m = app.market, l = m.createListing('you', { title, desc: 'Good condition.', price: 50, floor: 38, cat: 'Furniture', cond: 'Lightly used' });
  m.createWatch('alex', { listing: l.id, max: 48 }); for (let i = 0; i < 20 && m.replyAll(); i++);
  const d = m.s.deals.find(x => x.lid === l.id); assert.equal(d.state, 'ready');
  if (agree) { m.confirm(d.id, 'alex', true); m.confirm(d.id, 'you', true); require('../server/scenarios').meet(m, d); }
  return { l, d };
};

test('a counter-offer: the seller sees whose number is showing, and the buyer accepts it', { skip, timeout: 60_000 }, async () => {
  const { d } = deal('Oak bookcase');
  const a = await phone('/?as=alex#deals'), r = await phone('/?as=you#deals');
  const own = (p, n) => p.fill('.own input', String(n)), kind = p => p.locator('[data-kind]').innerText(), yes = p => p.locator('[data-yes]').innerText();
  await a.waitForSelector('[data-yes]');
  assert.match(await kind(a), /^Likely price/);
  await own(a, 40); assert.match(await kind(a), /^Your price · likely S\$/); assert.equal(await yes(a), 'Offer S$40');
  await a.click('[data-yes]');
  await r.waitForSelector('[data-yes]');
  // An answer to give: who offers what in one line, and no price control until Robin asks for one.
  assert.match(await r.innerText('.deal'), /Alex offers S\$40\s+You\u2019re asking S\$50/); assert.equal(await yes(r), 'Accept S$40');
  assert.equal(await r.locator('.own, .path').count(), 0);
  // Only the yes shows. Every other answer is one tap away, and so are Alex's questions.
  for (const x of ['[data-name]', '[data-askmore]', '[data-no]', '.check']) assert.equal(await r.locator(`.deal ${x}`).first().isVisible(), false, x);
  await r.click('.fold >> text=/^\\d questions from Alex$/'); assert.ok(await r.locator('.check').isVisible());
  await r.click('.opts > summary');
  for (const x of ['[data-name]', '[data-askmore]', '[data-no]']) assert.ok(await r.locator(`.deal ${x}`).isVisible(), x);
  await r.click('[data-name]'); assert.equal(await r.inputValue('.own input'), '45', 'it starts halfway');
  await own(r, 45);
  assert.equal(await kind(r), 'Your price · Alex offered S$40'); assert.equal(await yes(r), 'Suggest S$45');
  await shot(r, '1-seller-counter');
  await r.click('[data-yes]'); await r.waitForSelector('text=Suggested S$45 to Alex');
  await r.waitForSelector('text=You asked for S$45');
  await a.waitForSelector('[data-yes]');
  assert.match(await a.innerText('.deal'), /Robin wants S\$45\s+You offered S\$40/); assert.equal(await yes(a), 'Accept S$45');
  assert.equal(await a.locator('#toast').isVisible(), false, '"Offer sent." is gone once the answer is in');
  // What Robin hasn't said is one line in view before the yes, and opens to the details.
  const heed = a.locator('.fold > summary', { hasText: 'unanswered' }); assert.match(await heed.innerText(), /^\d unanswered by Robin, no photo$/);
  assert.ok((await heed.boundingBox()).y < (await a.locator('[data-yes]').boundingBox()).y);
  await heed.click(); assert.ok(await a.locator('.fold >> text=Robin hasn\u2019t said:').isVisible());
  await a.click('.opts > summary');
  await a.click('[data-askmore]'); assert.ok(await a.locator('form[data-ask] input').isVisible());
  await a.click('[data-askmore]'); assert.equal(await a.locator('form[data-ask] input').isVisible(), false, 'a second tap closes it');
  await shot(a, '2-buyer-sees');
  await a.click('[data-name]'); assert.equal(await a.inputValue('.own input'), '43');
  assert.equal(await kind(a), 'Your price · Robin wants S$45'); assert.equal(await yes(a), 'Offer S$43');
  assert.equal(d.price, 45, 'moving the number sends nothing');
  await a.click('[data-unname]'); assert.equal(await a.locator('.own').count(), 0);
  await a.click('[data-yes]');
  await a.waitForSelector('[data-pkok]'); assert.equal(d.price, 45);
  app.market.confirm(d.id, 'you', false);
  await done(a, r);
});

test('an agreed deal: call it off in two taps, and the item is back on the seller\u2019s shelf', { skip, timeout: 60_000 }, async () => {
  const { l, d } = deal('Corner table', { agree: true });
  const a = await phone('/?as=alex#deals'), r = await phone('/?as=you#deals');
  await tap(r.locator('.ticket [data-off]'));
  await r.waitForSelector('text=It goes back on sale.');
  const btn = await r.locator('[data-calloff]').boundingBox(), nav = await r.locator('nav.tabs').boundingBox();
  assert.ok(btn.y + btn.height <= nav.y, 'the button isn\u2019t left behind the menu'); await shot(r, '3-call-off');
  await r.click('.ticket [data-nocancel]'); assert.equal(d.state, 'confirmed', 'the first tap changes nothing');
  await tap(r.locator('.ticket [data-off]')); await r.click('.ticket [data-calloff]');
  await a.waitForSelector('text=Robin called off the deal for the Corner table');
  await shot(a, '4-buyer-told');
  assert.equal(l.status, 'live');
  await r.click('nav [data-tab=sell]');
  await r.waitForSelector(`#mine [data-open="${l.id}"][aria-label^="Corner table, S$50"]:not([aria-label*="sold"])`);
  await done(a, r);
});

test('after the pickup time: it asks both people, and "Yes" or a new time settles it', { skip, timeout: 60_000 }, async () => {
  const { d } = deal('Reading chair', { agree: true }), m = app.market;
  const r = await phone('/?as=you#deals'), a = await phone('/?as=alex#deals');
  // Before the day, "Collected" asks first, because it can't be undone.
  await r.click('.ticket [data-early]'); await r.waitForSelector('text=Collected already?');
  await r.click('.ticket [data-nocancel]'); assert.equal(d.collected, undefined);
  while (!m.pickupOver(d)) m.tick();
  m.remindPickups({ anyHour: true });
  for (const p of [r, a]) {
    await p.reload(); await p.waitForSelector('.over >> text=Did the pickup happen?');
    assert.match(await p.locator('#deals .grp').first().innerText(), /Needs you/);
    await p.waitForFunction(() => !document.getElementById('dealN').hidden);
    assert.doesNotMatch(await p.locator('#deals').innerText(), /Agreed with/, 'old news is gone');
  }
  await shot(r, '5-did-it-happen');
  // Alex suggests another time: nobody is asked any more, and Robin confirms it.
  await a.click('.ticket summary[aria-label="Change the place or time"]');
  await a.selectOption('.ticket select[name=date]', { index: 3 }); await a.click('.ticket form[data-plan] button[type=submit]');
  await r.click('.ticket [data-pkok]');
  await r.waitForFunction(() => !/Did the pickup happen/.test(document.getElementById('deals').innerText));
  while (!m.pickupOver(d)) m.tick();
  await r.reload(); await r.click('.over [data-collected]');
  await r.waitForSelector('text=sold to Alex', { state: 'attached' }); assert.ok(d.collected);
  await done(a, r);
});

test('going back closes what is open and stays in the app', { skip, timeout: 60_000 }, async () => {
  deal('Hat stand', { agree: true });
  const p = await phone('/?as=you'), open = () => p.evaluate(() => [...document.querySelectorAll('dialog[open]')].map(d => d.id).join());
  const opened = id => p.waitForFunction(x => document.getElementById(x).open && history.state?.layer, id), shut = () => p.waitForFunction(() => !document.querySelector('dialog[open]') && !history.state?.layer);
  const inApp = () => p.evaluate(() => !!document.getElementById('feed'));
  // An item, the menu and the chat with the other person.
  await p.click('#feed .tile'); await opened('item'); await p.goBack(); await shut(); assert.ok(await inApp());
  await p.click('#who'); await opened('sheet'); await p.goBack(); await shut(); assert.ok(await inApp());
  await p.click('nav [data-tab=deals]');
  await p.click('.ticket [data-people]'); await opened('pchat'); await p.goBack(); await shut();
  assert.equal(await p.evaluate(() => document.body.dataset.tab), 'deals', 'and it stays on the same tab');
  // Closing with the button, moving on from an item, and opening one thing from another leave nothing behind.
  const len = await p.evaluate(() => history.length);
  for (let i = 0; i < 3; i++) { await p.click('#who'); await opened('sheet'); await p.click('#sheet form[method=dialog] button'); await shut(); }
  assert.equal(await p.evaluate(() => history.length), len);
  // Your agent's page goes back to the tab you came from, and leaving it by the menu leaves nothing behind.
  const on = t => p.waitForFunction(t => document.body.dataset.tab === t && !!history.state?.layer === (t === 'chat'), t);
  await p.click('#talkBtn'); await on('chat'); assert.match(p.url(), /#chat$/);
  await p.click('#who'); await p.waitForSelector('#sheet[open]'); await p.goBack(); await p.waitForSelector('#sheet:not([open])', { state: 'attached' }); await on('chat');
  await p.goBack(); await on('deals'); assert.match(p.url(), /#deals$/);
  for (let i = 0; i < 3; i++) { await p.click('#talkBtn'); await on('chat'); await p.click('nav [data-tab=deals]'); await on('deals'); }
  await p.waitForTimeout(100); assert.ok(await p.evaluate(() => history.length) <= len + 1);
  await p.click('#who'); await opened('sheet'); await p.click('#sheet [data-go=open]'); await shut();
  assert.match(p.url(), /#open$/); assert.equal(await p.evaluate(() => document.body.dataset.tab), 'open');
  // Switching person from the menu isn't undone by going back.
  await p.click('#who'); await opened('sheet'); await p.selectOption('#as', 'alex'); await p.waitForFunction(() => /^Alex/.test(document.title) || /Alex/.test(document.title));
  await p.goBack(); await shut(); assert.doesNotMatch(p.url(), /as=you/); assert.match(await p.title(), /Alex/);
  // Going forward again opens nothing, and with nothing open, back leaves as it always did.
  await p.goForward(); assert.equal(await open(), ''); assert.ok(await inApp());
  await p.goBack(); await p.goBack(); assert.match(p.url(), /docs\/api/);
  assert.deepEqual(p.errors, []); await p.context().close();
});

test('a fault or a price over the limit is never folded away', { skip, timeout: 60_000 }, async () => {
  const m = app.market, l = m.createListing('you', { title: 'Garden bench', desc: 'Solid, but one leg is cracked.', price: 50, floor: 38, cat: 'Furniture', cond: 'Lightly used' });
  m.createWatch('alex', { listing: l.id, max: 48 }); for (let i = 0; i < 20 && m.replyAll(); i++);
  const d = m.s.deals.find(x => x.lid === l.id); m.confirm(d.id, 'alex', true, null, 40); m.confirm(d.id, 'you', true, null, 60);
  const a = await phone('/?as=alex#deals'), c = a.locator(`[data-card="${d.id}"]`);
  await c.locator('[data-wants]').waitFor();
  assert.ok(await c.locator('.spots').getByText('one leg is cracked').isVisible()); assert.ok(await c.getByText('Over your top price (S$48)').isVisible());
  assert.ok((await c.innerText()).split(/\s+/).length <= 45, 'and the card stays short');
  // Passing takes the same tap as any other answer, and says why.
  await c.locator('.opts > summary').click(); await c.locator('[data-no]').click(); await c.locator('[data-nowhy=too_expensive]').click();
  await a.waitForFunction(id => !document.querySelector(`[data-card="${id}"] [data-yes]`), d.id);
  assert.equal(d.state, 'no_deal');
  await done(a);
});

test('one thing first: every deal card folds the rest, and a new stage starts folded', { skip, timeout: 60_000 }, async () => {
  const { d } = deal('Plant stand'), a = await phone('/?as=alex#deals'), r = await phone('/?as=you#deals'), on = p => p.locator(`[data-card="${d.id}"]`);
  const seen = (p, sel) => on(p).locator(sel).evaluateAll(xs => xs.filter(x => x.checkVisibility()).length);
  // Deciding on an offer: the price, what's unknown and Offer. Asking closes the options again.
  await on(a).locator('[data-yes]').waitFor();
  assert.equal(await seen(a, '[data-askmore], [data-no], .path, summary[aria-label="What the agents said"]'), 0);
  await tap(on(a).locator('[data-askmore]')); await on(a).locator('form[data-ask] input').fill('Does it wobble?'); await on(a).locator('form[data-ask] button').click();
  await a.waitForFunction(id => !document.querySelector(`[data-card="${id}"] .opts`).open, d.id);
  // A question from Alex is something to do, so Robin sees it without opening anything.
  await on(r).locator('form[data-reply]:not([data-about]) input').waitFor(); assert.match(await on(r).innerText(), /Does it wobble\?/);
  await on(r).locator('form[data-reply]:not([data-about]) input').fill('No.'); await on(r).locator('form[data-reply]:not([data-about]) button').click();
  // Agreed: the options were open on the last card, and are folded on the next.
  await on(a).locator('.msg', { hasText: /No\.$/ }).first().waitFor();
  await on(a).locator('.opts > summary').click(); await on(a).locator('[data-yes]').click();
  await on(r).locator('[data-yes]').click(); await on(a).locator('[data-pkok]').waitFor();
  assert.equal(await seen(a, '[data-off]'), 0); assert.equal(await seen(a, '[data-people]'), 1, 'the chat with Robin stays in view');
  await on(a).locator('[data-pkok]').click(); await on(r).getByText('Alex said yes').waitFor(); await on(r).locator('[data-pkok]').click();
  await a.waitForSelector(`.ticket[data-card="${d.id}"]`); assert.equal(await seen(a, '[data-off], summary[aria-label="Change the place or time"]'), 0);
  await on(a).locator('.opts > summary').click(); assert.equal(await seen(a, '[data-off], summary[aria-label="Change the place or time"]'), 2);
  // On your own item, what only you see is one line that still says what matters.
  const other = app.market.createListing('you', { title: 'Shoe rack', desc: 'Tidy.', price: 20, floor: 12, cat: 'Furniture', cond: 'Lightly used' });
  await r.reload(); await a.reload();
  await r.click('nav [data-tab=sell]'); await r.click(`#mine [data-open="${other.id}"]`);
  assert.match(await r.locator('#item .fold > summary').innerText(), /^Only you see: S\$12 min(, price may drop)?$/); assert.equal(await r.locator('#item [data-fresh]').isVisible(), false);
  await r.locator('#item .fold > summary').click(); assert.ok(await r.locator('#item [data-fresh]').isVisible());
  await a.click('nav [data-tab=buy]'); await a.locator(`#feed [data-open="${other.id}"]`).first().click();
  assert.doesNotMatch(await a.innerText('#item'), /S\$12|Only you see/); 
  await done(a, r);
});
