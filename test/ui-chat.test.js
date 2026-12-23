'use strict';
// Talking to your own agent on a phone-sized screen, as a buyer and as a seller. Skipped without Playwright.
const test = require('node:test');
const tap = require('./ui-tap');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch (e) { /* not installed */ }
const skip = chromium ? false : 'Playwright is not installed';
const SHOTS = process.env.UI_SHOTS;

let app, base, browser;
test.before(async () => {
  if (skip) return;
  Object.assign(process.env, { MARKET_DATA: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cm-uichat-')), 'market.json'), MARKET_TIMER: 'off', MARKET_LOG: 'off', MARKET_LOG_FILE: 'off', MARKET_ENV_FILE: 'off' });
  delete process.env.OPENROUTER_API_KEY;
  app = require('../server/server');
  await new Promise(ok => app.server.listen(0, ok));
  base = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch();
});
test.after(async () => {
  if (browser) await browser.close();
  if (app) { app.server.closeAllConnections?.(); await new Promise(ok => app.server.close(ok)); }
});
async function phone(who, width = 390) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); p.errors = [];
  p.on('pageerror', e => p.errors.push(e.message));
  await p.goto(`${base}/?as=${who}`); await p.waitForSelector('#talkBtn:not([hidden])');
  return p;
}
const shot = async (p, n) => { if (SHOTS) { await p.waitForTimeout(500); await p.screenshot({ path: path.join(SHOTS, n + '.png') }); } };
// Send something and wait for the agent's reply to it.
async function said(p, act) {
  const n = await p.locator('#talk .msg.mine').count(); await act();
  await p.waitForFunction(n => !document.querySelector('#talk .think') && document.querySelectorAll('#talk .msg.mine').length > n, n, { timeout: 8000 });
  return p.locator('#talk .msg:not(.mine) p').last().innerText();
}
const tell = (p, text) => said(p, async () => { await p.fill('#sayT', text); await p.click('#say button'); });

test('buyer and seller: steer the agent in words, ask what is going on, and still decide with a tap', { skip, timeout: 90_000 }, async () => {
  const m = app.market, l = m.createListing('you', { title: 'Oak bookcase', desc: 'Five shelves.', price: 50, floor: 38, cat: 'Furniture', cond: 'Used, good' });
  const alex = await phone('alex'), robin = await phone('you');
  const deal = () => m.s.deals.find(d => d.lid === l.id && m.watch(d.wid).buyer === 'alex');

  // Alex, buying: find it, show interest, raise the top price, undo, and ask how it's going.
  await alex.click('#talkBtn'); await alex.waitForSelector('#tab-chat:not([hidden]) #ideas button'); await shot(alex, '1-start');
  assert.match(await tell(alex, 'Find me a bookcase'), /most you’d pay/);
  assert.match(await tell(alex, '42'), /I found Oak bookcase at S\$50/);
  assert.match(await tell(alex, "I'm interested in the bookcase"), /Nothing is promised/); assert.equal(deal().state, 'talking');
  await tell(alex, 'Go up to S$48'); assert.equal(m.watch(deal().wid).max, 48); await shot(alex, '2-buyer');
  await alex.locator('[data-undo]').last().click(); await alex.waitForSelector('.did .undone'); assert.equal(m.watch(deal().wid).max, 42);
  await tell(alex, 'Go up to S$48');
  for (let i = 0; i < 20 && m.replyAll(); i++);
  assert.equal(deal().state, 'ready');
  assert.match(await tell(alex, "What's happening with the bookcase?"), /waiting for you to decide/); await shot(alex, '3-status');

  // "Offer S$44" fills in the price, and only Alex's tap sends it.
  assert.match(await tell(alex, 'Offer S$44 for the bookcase'), /Only you/);
  await alex.click('[data-todeal][data-price="44"]');
  await alex.waitForSelector(`[data-card="${deal().id}"].here`); assert.equal(await alex.isVisible('#tab-chat'), false);
  assert.equal(await alex.inputValue('form.own input'), '44'); assert.equal(deal().yes.buyer, null); await shot(alex, '4-offer-filled-in');
  await alex.click('[data-yes]'); await alex.waitForFunction(() => /You offered/.test(document.getElementById('deals').innerText));

  // Robin, selling: asks, sets weekends, is warned before a pause ends the offer, then accepts on the deal.
  await robin.click('#talkBtn'); await robin.waitForSelector('#tab-chat:not([hidden])');
  assert.match(await tell(robin, "What's happening?"), /Alex offers S\$44/);
  await tell(robin, 'Only Saturdays'); assert.deepEqual(m.slotsOf('you'), ['Saturday morning', 'Saturday afternoon']);
  assert.match(await tell(robin, 'Pause the bookcase'), /ends the deal with Alex at S\$44/); assert.equal(l.status, 'live'); await shot(robin, '5-seller');
  await tell(robin, 'no'); await tell(robin, 'accept it'); assert.equal(deal().state, 'ready');
  await robin.click('[data-todeal]'); await robin.click(`[data-yes="${deal().id}"]`);
  await robin.waitForSelector('[data-pkok]'); assert.equal(deal().state, 'pickup'); assert.equal(deal().price, 44);
  await robin.click('[data-pkok]'); await alex.waitForSelector('text=Robin said yes'); await alex.click('[data-pkok]'); await robin.waitForSelector('.ticket'); assert.equal(deal().state, 'confirmed');
  assert.deepEqual([...alex.errors, ...robin.errors], []);
  await alex.context().close(); await robin.context().close();
});

test('the chat is kept, belongs to one person, opens from a deal, and fits a small phone', { skip, timeout: 60_000 }, async () => {
  const m = app.market, jo = m.addPerson({ name: 'Jo' }).id, p = await phone(jo, 320);
  m.createListing('you', { title: 'Garden swing', desc: 'Holds two.', price: 60, floor: 50, cat: 'Outdoors' });
  const w = m.createWatch(jo, { q: 'swing', max: 55 }), d = m.s.deals.find(x => x.wid === w.id);
  const other = m.createWatch(jo, { q: 'kettle', max: 9 }); m.interested(d.id, jo);
  await p.click('nav [data-tab=deals]'); await tap(p.locator(`[data-talk][data-about="${d.id}"]`));
  await p.waitForSelector('#aboutWhat:not([hidden])'); assert.match(await p.innerText('#aboutWhat'), /About Garden swing/);
  await tell(p, 'go up to 58');
  assert.deepEqual([w.max, other.max], [58, 9], 'it means the deal the chat was opened from');
  assert.equal(await p.evaluate(() => document.querySelector('#talk').scrollWidth > document.querySelector('#talk').clientWidth || document.documentElement.scrollWidth > innerWidth), false);
  const say = await p.locator('#say').boundingBox(); assert.ok(say.y + say.height <= 845, 'the box to type in is on screen');
  await p.reload(); await p.waitForSelector('#talkBtn:not([hidden])'); await p.click('#talkBtn');
  await p.waitForSelector('#talk .did'); assert.match(await p.innerText('#talk'), /S\$55 to S\$58/);
  await p.click('#who'); await p.selectOption('#as', 'you'); await p.click('#sheet form[method=dialog] button');
  await p.click('#talkBtn'); await p.waitForSelector('#tab-chat:not([hidden])');
  assert.doesNotMatch(await p.innerText('#talk'), /58/);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('a message that could not be sent goes back in the box', { skip, timeout: 60_000 }, async () => {
  const p = await phone('alex'); await p.click('#talkBtn'); await p.waitForSelector('#tab-chat:not([hidden])');
  await p.route('**/api/agent/chat', r => r.request().method() === 'POST' ? r.abort() : r.continue());
  await p.fill('#sayT', 'only weekends'); await p.click('#say button');
  await p.waitForFunction(() => document.getElementById('sayT').value === 'only weekends');
  await p.context().close();
});

// ---------- the page, and someone new ----------
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4/58BK2IYlRhUEgCvHn4QV7y6+gAAAABJRU5ErkJggg==', 'base64');
const pic = { name: 'a.png', mimeType: 'image/png', buffer: PNG };
const tabIs = (p, t) => p.waitForFunction(t => document.body.dataset.tab === t, t);

test('someone new meets their agent in conversation: finds, says when, adds family, sells from a photo', { skip, timeout: 90_000 }, async () => {
  const m = app.market, mei = m.addPerson({ name: 'Mei' }).id, p = await phone(mei);
  await tabIs(p, 'chat'); await p.waitForSelector('#talk .msg >> text=Hi Mei'); await shot(p, '10-welcome');
  assert.equal(await p.locator('#chat .chips button:visible').count(), 0, 'a question, not a menu');
  assert.ok((await p.innerText('#talk')).split(/\s+/).length <= 45, 'a few words');
  assert.match(await tell(p, 'a desk under S$40'), /looking for one, or selling one/);
  assert.match(await said(p, () => p.click('#talk .chips button >> text=Looking')), /usually meet/);
  assert.equal(m.s.watches.find(w => w.buyer === mei).max, 40);
  assert.match(await tell(p, 'weekday evenings'), /family or friends/); assert.deepEqual(m.slotsOf(mei), ['Weekday evening']);
  await tell(p, 'Mum is family'); assert.equal(m.level(mei, 'mum'), 1); await shot(p, '11-first-things');

  // A photo, a few words, a look at the draft. Only the tap on "List it" lists it.
  assert.match(await said(p, () => p.setInputFiles('#sayPic', pic)), /What is it/);
  await tell(p, 'Walnut bench, solid, S$45'); await p.waitForSelector('.wrote'); await shot(p, '12-written');
  assert.match(await p.innerText('.wrote'), /Walnut bench[\s\S]*S\$45/);
  assert.equal(m.s.listings.some(l => l.seller === mei), false);
  await p.reload(); await p.waitForSelector('.wrote'); // still there after a refresh
  await p.click('[data-check]'); await tabIs(p, 'sell'); assert.equal(await p.locator('#dPhotos img').count(), 1);
  await p.click('#publish'); await tabIs(p, 'chat'); await p.waitForSelector('#talk >> text=is up at S$45');
  const l = m.s.listings.find(x => x.seller === mei); assert.ok(l.img); assert.equal(l.price, 45);
  assert.equal(await p.locator('.wrote').count(), 0);
  assert.deepEqual(p.errors, []); await p.context().close();
});

test('the page: welcome is once, everyone else starts on Around, and it stays over the keyboard', { skip, timeout: 60_000 }, async () => {
  const noor = app.market.addPerson({ name: 'Noor' }).id, p = await phone(noor); await p.waitForSelector('#talk .msg');
  await p.click('nav [data-tab=buy]'); await p.waitForSelector('#feed .tile'); await p.waitForTimeout(300);
  await p.goto(`${base}/?as=${noor}`); await p.waitForSelector('#feed .tile'); await p.waitForTimeout(400); assert.equal(await p.evaluate(() => document.body.dataset.tab), 'buy');
  await p.click('#talkBtn'); await p.waitForSelector('#talk >> text=Hi Noor'); assert.equal(await p.locator('#talk >> text=Hi Noor').count(), 1);
  const r = await phone('you'); await r.waitForSelector('#feed .tile'); await r.waitForTimeout(400); assert.equal(await r.evaluate(() => document.body.dataset.tab), 'buy');
  // Every page has the way in. With the keyboard up the menu makes way and the box sits at the bottom of what's left.
  for (const t of ['sell', 'deals', 'buy']) { await r.click(`nav [data-tab=${t}]`); assert.ok(await r.isVisible('#talkBtn')); }
  await r.click('#talkBtn'); await r.evaluate(() => Object.defineProperty(screen, 'height', { value: 844 }));
  await r.focus('#sayT'); await r.setViewportSize({ width: 390, height: 480 }); await r.waitForSelector('body.typing');
  const b = await r.locator('#say').boundingBox(); assert.ok(b.y + b.height > 470 && b.y + b.height <= 481); assert.equal(await r.isVisible('nav.tabs'), false);
  await r.evaluate(() => document.activeElement.blur()); await r.waitForSelector('nav.tabs', { state: 'visible' });
  assert.deepEqual([...p.errors, ...r.errors], []); await p.context().close(); await r.context().close();
});

test('a listing already started on Sell is never thrown away by the chat', { skip, timeout: 60_000 }, async () => {
  const p = await phone('tom'); await p.click('nav [data-tab=sell]');
  await p.fill('#note', 'Garden chair, S$20'); await p.click('#describe'); await p.waitForSelector('#publish');
  await p.click('#talkBtn'); await p.waitForSelector('#tab-chat:not([hidden])');
  await tell(p, 'I want to sell a brass lamp, S$40'); await p.waitForSelector('.wrote');
  assert.match(await p.innerText('.wrote'), /Garden chair/);
  await p.click('[data-write=over]'); await p.waitForFunction(() => /Brass lamp/i.test(document.querySelector('.wrote')?.innerText));
  assert.deepEqual(p.errors, []); await p.context().close();
});
