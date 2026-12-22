'use strict';
// Phone-sized browser journey through the app, against the real server.
// Needs Playwright with a Chromium. Skipped when Playwright isn't installed, so `npm test` still runs anywhere.
const test = require('node:test');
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

test('on a phone: tabs sit at the bottom, and nothing scrolls sideways', { skip }, async () => {
  const p = await phone('you');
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
  await shot(p, '01-sell');
  assert.equal(await p.isVisible('#describe'), false, 'no Write button until there is something to write from');
  await p.fill('#note', 'kids bike, blue, 20 inch wheels, bit of rust on the chain');
  await p.click('#describe');
  await p.waitForSelector('#publish');
  assert.equal(await p.isVisible('.compose'), false, 'the note form steps aside for the draft');
  assert.equal(await p.isVisible('#dFloor'), false, 'extra fields are tucked away');
  // One tap answers the agent's question, and the price follows the answer.
  assert.equal(await p.textContent('#pvPrice'), 'S$40');
  await p.click('[data-qa="Well used"]');
  await p.waitForFunction(() => document.querySelector('#pvPrice').textContent === 'S$32');
  assert.match(await p.textContent('#pvDesc'), /Condition: well used/);
  await shot(p, '02-draft');
  await p.click('#publish');
  await p.waitForSelector('#mine details[open]');
  assert.equal(await p.isVisible('.compose'), true);
  assert.equal(await p.inputValue('#note'), '');
  const row = await p.textContent('#mine details[open] summary');
  assert.match(row, /Kids bike/);
  assert.match(row, /S\$32/);
  await shot(p, '03-listed');
  // Priya watches for a kids bike, so her agent is straight on it.
  const sub = await p.textContent('#mine details[open] .sub');
  assert.match(sub, /1 buyer interested|offered|looks likely/);
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('a photo with no AI on asks for a few words instead of guessing', { skip }, async () => {
  const p = await phone('alex');
  await p.setInputFiles('#photo', { name: 'bike.png', mimeType: 'image/png', buffer: PNG });
  await p.waitForFunction(() => /few words/.test(document.querySelector('#aiState').textContent));
  assert.equal(await p.isVisible('.compose'), true);
  assert.equal(await p.textContent('#photoLabel'), 'Photo added');
  await p.fill('#note', 'camping tent');
  await p.click('#describe');
  await p.waitForSelector('#draft img.big');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('the 4-second refresh keeps an opened listing open', { skip }, async () => {
  const p = await phone('you');
  await p.click('#mine details summary');
  await wait(4600);
  assert.equal(await p.locator('#mine details').first().evaluate(d => d.open), true);
  await p.context().close();
});

// Alex's requests over the API, to move days along or set a scene.
const as = (who, method, p, body) => fetch(base + p, { method, headers: { 'content-type': 'application/json', 'x-person': who }, body: body && JSON.stringify(body) }).then(r => r.json());
const card = (p, title) => p.locator('#deals .deal').filter({ has: p.locator('h3', { hasText: title }) });
const settle = () => { const { market } = require('../server/server'); for (let i = 0; i < 30 && market.replyAll(); i++); };

test('buyer: "I\u2019m interested" commits to nothing; the agent comes back with a summary, and Alex makes the offer', { skip }, async () => {
  const p = await phone('alex');
  await tab(p, 'buy');
  await shot(p, '04-find');
  const desk = p.locator('#feed details', { hasText: 'Pine desk' });
  await desk.locator('summary').click();
  assert.match(await desk.innerText(), /You decide after/);
  await desk.locator('[data-get1]').click();
  await as('alex', 'POST', '/api/tick'); await as('alex', 'POST', '/api/tick');
  await tab(p, 'deals');
  const c = card(p, 'Pine desk');
  await c.locator('[data-yes]').waitFor({ timeout: 10000 });
  const text = await c.innerText();
  assert.match(text, /Ready for you/i);
  assert.match(text, /Condition\s+Used, good/);
  assert.match(text, /If you go ahead: Weekday evening.*Ash Lane, at the seller\u2019s door/);
  assert.match(await c.locator('[data-yes]').innerText(), /^Make offer: S\$\d+$/);
  assert.equal(await c.locator('.steps [aria-current]').innerText(), 'Ready');
  assert.equal(await c.locator('details.fold', { hasText: 'What the agents said' }).evaluate(d => d.open), false, 'the chat is folded away');
  await shot(p, '05-ready-for-you');
  // Grace is a demo resident who is happy with the price, so Alex's offer settles it.
  await c.locator('[data-yes]').click();
  await p.waitForSelector('#deals form.say');
  await p.fill('#deals form.say input', 'Could I collect Saturday morning instead?');
  await p.click('#deals form.say button');
  await p.waitForSelector('#deals .chat .msg >> text=Saturday morning instead');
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
  await p.waitForFunction(() => /Spotted 1 for you/.test(document.querySelector('#wantState').textContent));
  await tab(p, 'deals');
  const c = card(p, 'Cello');
  await c.waitFor();
  assert.equal(await p.locator('#deals .sec h2', { hasText: 'Spotted for you' }).count(), 1);
  assert.match(await c.innerText(), /asking price, over your S\$85/);
  await shot(p, '16-spotted');
  const r = await phone('you');
  await tab(r, 'deals');
  assert.equal(await card(r, 'Cello').count(), 0, 'Robin isn\u2019t told');
  await c.locator('[data-interest]').click();
  await card(r, 'Cello').waitFor({ timeout: 10000 });
  assert.match(await card(r, 'Cello').innerText(), /is interested\. Your agent is finding a likely price\. You haven\u2019t agreed to anything/);
  await c.locator('text=interested, nothing more').waitFor();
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
  await a.locator('[data-askmore]').click();
  await a.locator('form[data-ask] input').fill('Does it need new strings?');
  await a.locator('form[data-ask] button').click();
  await b.locator('form[data-reply] input').fill('No, changed last month.');
  await b.locator('form[data-reply] button').click();
  await a.locator('.msg', { hasText: 'changed last month' }).first().waitFor({ timeout: 10000 });
  await a.locator('[data-ownopen]').click();
  await a.locator('form.own input').fill('75');
  await wait(4600); // the refresh doesn't wipe what Alex typed
  assert.equal(await a.locator('form.own input').inputValue(), '75');
  await a.locator('form.own button[type=submit]').click();
  await a.locator('text=You made this offer. Waiting for Robin').waitFor();
  await b.locator('[data-yes]', { hasText: 'Accept offer: S$75' }).waitFor({ timeout: 10000 });
  assert.match(await b.innerText(), /below your lowest price \(S\$80\)/);
  assert.doesNotMatch(await a.innerText(), /S\$80/, 'Alex never learns the lowest price');
  await b.scrollIntoViewIfNeeded();
  await shot(r, '18-seller-offer');
  assert.equal(await r.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await b.locator('[data-yes]').click();
  await a.locator('form.say').waitFor({ timeout: 10000 });
  assert.equal((await as('alex', 'GET', `/deals/${id}`)).price, 75);
  assert.deepEqual([...p.errors, ...r.errors], []);
  await p.context().close(); await r.context().close();
});

test('"make the offer for me" is off by default, and only there at S$20 or less', { skip }, async () => {
  await as('you', 'POST', '/listings', { title: 'Tin whistle', desc: 'Key of D.', price: 9, floor: 6, cat: 'Music', circle: 4 });
  const p = await phone('alex');
  await tab(p, 'buy');
  const item = p.locator('#feed details', { hasText: 'Tin whistle' });
  await item.locator('summary').click();
  await item.locator('[data-get]').click();
  assert.equal(await p.isChecked('#gAuto'), false);
  await p.check('#gAuto');
  await p.fill('#gMax', '25');
  assert.equal(await p.isVisible('#gAuto'), false);
  await p.fill('#gMax', '9');
  assert.equal(await p.isChecked('#gAuto'), false, 'going over S$20 unticks it');
  await p.check('#gAuto');
  await p.click('form.get button[type=submit]');
  await tab(p, 'deals');
  await card(p, 'Tin whistle').waitFor();
  settle();
  await card(p, 'Tin whistle').locator('text=Your agent said yes for you, as you asked').waitFor({ timeout: 10000 });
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
  assert.match(await p.innerText('body'), /could work\. Nothing is agreed until you both say yes[\s\S]*Small chip on the body[\s\S]*Pickup, if you go ahead/);
  await p.fill('#ask', 'Does it hold its tuning?');
  await p.click('button:has-text("Ask more")');
  await p.waitForSelector('text=Does it hold its tuning?');
  await shot(p, '19-confirm-link');
  await p.click('button:has-text("Make offer")');
  await p.waitForSelector('text=Your yes is in. Waiting for the seller');
  await ctx.close();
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
  const item = p.locator('#feed details').first();
  await item.locator('summary').click();
  await item.locator('[data-get]').click();
  assert.equal(await p.textContent('label[for=gMax]'), "Most you'd pay, S$");
  await shot(p, '20-sgd-buy');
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
  assert.match(await p.textContent('#deals .sec h2'), /Needs you/);
  await shot(p, '08-seller-question');
  await p.fill(`#deals form[data-reply="${id}"] input`, 'Yes, two brackets.');
  await p.click(`#deals form[data-reply="${id}"] button`);
  await p.waitForSelector(`#deals form[data-reply="${id}"]`, { state: 'detached' });
  const d = await fetch(base + '/deals/' + id, { headers: { 'x-person': 'alex' } }).then(r => r.json());
  assert.equal(d.moves.filter(m => m.type === 'answer').at(-1).text, 'Yes, two brackets.');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});

test('pickup settings: tick the times that suit you in the menu', { skip }, async () => {
  const p = await phone('alex');
  await p.click('#who');
  await p.waitForSelector('#prefSlots [data-pslot]');
  await p.click('#prefSlots [data-pslot="Sunday morning"]');
  await p.waitForSelector('#prefSlots [data-pslot="Sunday morning"][aria-pressed=true]');
  await shot(p, '09-pickup-settings');
  const v = await fetch(base + '/api/view', { headers: { 'x-person': 'alex' } }).then(r => r.json());
  assert.ok(v.prefs.slots.includes('Sunday morning'));
  assert.deepEqual(p.errors, []);
  await p.context().close();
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

test('bundle, swap and hold: one tap each from the deal\u2019s More options, and the seller decides a swap', { skip }, async () => {
  const H = { 'content-type': 'application/json' };
  const post = (who, path, body) => fetch(base + path, { method: 'POST', headers: { ...H, 'x-person': who }, body: JSON.stringify(body) }).then(r => r.json());
  const a = await post('you', '/listings', { title: 'Garden chair', desc: 'Folding chair.', price: 20, floor: 15, cat: 'Furniture', circle: 4, compete: true });
  const b = await post('you', '/listings', { title: 'Garden table', desc: 'Folding table.', price: 25, floor: 18, cat: 'Furniture', circle: 4, compete: true });
  const mine = await post('alex', '/listings', { title: 'Rose bush cuttings', desc: 'Six cuttings.', price: 12, floor: 8, cat: 'Home', circle: 4 });
  await post('alex', '/watches', { listing: a.id, max: 14 });
  const p = await phone('alex');
  await tab(p, 'deals');
  const card = p.locator('#deals .deal').filter({ has: p.locator('h3', { hasText: /^Garden chair$/ }) });
  await card.locator('summary', { hasText: 'More options' }).click();
  await shot(p, '10-more-options');
  await card.locator(`[data-bundle="${b.id}"]`).click();
  await p.waitForSelector('#deals .deal >> text=Garden chair + Garden table');
  // Swap on the bundle deal: only Robin can decide it.
  const bundle = p.locator('#deals .deal').filter({ has: p.locator('h3', { hasText: 'Garden chair + Garden table' }) });
  await bundle.locator('summary', { hasText: 'More options' }).click();
  await bundle.locator(`[data-swap="${mine.id}"]`).click();
  await p.waitForSelector('#deals >> text=Waiting for Robin');
  const r = await phone('you');
  await tab(r, 'deals');
  await r.waitForSelector('#deals [data-swapok]');
  await shot(r, '11-seller-swap');
  await r.click('#deals [data-swapok]');
  await r.waitForSelector('#deals >> text=Waiting for Alex');
  assert.deepEqual([...p.errors, ...r.errors], []);
  await p.context().close(); await r.context().close();
});

test('Agents tab: a ready-to-paste Claude setup and HTTP snippet for this server, and a watch that lets the market haggle', { skip }, async () => {
  const H = { 'content-type': 'application/json', 'x-person': 'you' };
  await fetch(base + '/listings', { method: 'POST', headers: H, body: JSON.stringify({ title: 'Pine desk', desc: 'Small pine desk.', price: 30, floor: 22, cat: 'Furniture', circle: 4, compete: true }) });
  const p = await phone('you');
  await tab(p, 'open');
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

test('polish: competing offers sit together, best price first, and a long chat shows only the latest messages', { skip }, async () => {
  const { market } = require('../server/server');
  const H = { 'content-type': 'application/json' };
  const post = (who, p, body) => fetch(base + p, { method: 'POST', headers: { ...H, 'x-person': who }, body: JSON.stringify(body) }).then(r => r.json());
  const l = await post('you', '/listings', { title: 'Oak bookshelf', desc: 'Five shelves, solid oak.', price: 50, floor: 30, cat: 'Furniture', circle: 4, compete: true });
  await post('alex', '/watches', { listing: l.id, max: 34 });
  await post('tom', '/watches', { listing: l.id, max: 45 });
  for (let i = 0; i < 30 && market.replyAll(); i++);
  const p = await phone('you');
  await tab(p, 'deals');
  const prices = (await p.locator('#deals .deal').filter({ has: p.locator('h3', { hasText: /^Oak bookshelf$/ }) }).locator('button[data-yes]').allTextContents()).map(t => +t.match(/S\$(\d+)/)[1]);
  assert.equal(prices.length, 2, 'both offers need Robin');
  assert.ok(prices[0] > prices[1], `best price first: ${prices}`);
  // A talking deal with a few questions: only the last three messages show, the rest fold away.
  const l2 = await post('you', '/listings', { title: 'Brass doorstop', desc: 'Heavy brass doorstop.', price: 20, floor: 15, cat: 'Home', circle: 4 });
  const w = await post('alex', '/watches', { listing: l2.id, max: 18 });
  const d = w.deals[0];
  for (const t of ['Is it heavy?', 'Is it brass all through?', 'Any dents?']) await post('alex', `/deals/${d.id}/moves`, { type: 'ask', text: t });
  const a = await phone('alex');
  await tab(a, 'deals');
  const card = a.locator('#deals .deal').filter({ has: a.locator('h3', { hasText: /^Brass doorstop$/ }) });
  await card.locator('summary', { hasText: /Earlier messages/ }).waitFor();
  assert.equal(await card.locator('.chat > .msg:not(.typing):visible').count(), 3, 'three latest messages show');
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
