'use strict';
// Alerts on a phone-sized screen, for a buyer and a seller, with a stand-in for Telegram. Skipped without Playwright.
const test = require('node:test');
const tap = require('./ui-tap');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { fakeTelegram, TOKEN, until } = require('./fake-telegram');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch (e) { /* not installed */ }
const skip = chromium ? false : 'Playwright is not installed';
const SHOTS = process.env.UI_SHOTS;

const tg = fakeTelegram();
let server, base, browser, app;
test.before(async () => {
  if (skip) return;
  const api = await tg.start();
  Object.assign(process.env, { MARKET_DATA: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cm-uial-')), 'market.json'), MARKET_TIMER: 'off', MARKET_LOG: 'off', MARKET_LOG_FILE: 'off', MARKET_ENV_FILE: 'off',
    CORNER_MARKET_TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_API_BASE: api, ALERT_BUNDLE_SECONDS: '0' });
  delete process.env.OPENROUTER_API_KEY; delete process.env.MARKET_URL;
  app = require('../server/server'); server = app.server;
  await new Promise(ok => server.listen(0, ok));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.MARKET_URL = base;
  app.telegram.start({ sending: false });
  await until(() => app.telegram.status('you').on);
  browser = await chromium.launch();
});
test.after(async () => {
  if (browser) await browser.close();
  if (server) { app.telegram.stop(); server.closeAllConnections?.(); await new Promise(ok => server.close(ok)); }
  tg.stop();
});

async function phone(url) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, isMobile: true, hasTouch: true });
  const p = await ctx.newPage(); p.errors = [];
  p.on('pageerror', e => p.errors.push(e.message));
  await p.goto(url); await p.waitForSelector('#asWrap:not([hidden])', { state: 'attached' });
  return p;
}
const shot = async (p, n) => { if (SHOTS) { await p.waitForTimeout(500); await p.screenshot({ path: path.join(SHOTS, n + '.png') }); } };
// The number on the Deals tab and in the browser tab's title, which always agree.
const badge = (p, n) => p.waitForFunction(x => { const e = document.getElementById('dealN'); return x ? !e.hidden && +e.textContent === x && document.title.startsWith(`(${x}) `) : e.hidden && !document.title.startsWith('('); }, n);
const sentTo = (chat, re) => until(async () => { await app.telegram.deliver(); return tg.sent.some(s => s.chat_id === chat && re.test(s.text)); });
const linkIn = (chat, re) => tg.sent.findLast(s => s.chat_id === chat && re.test(s.text)).text.match(/http\S+/)[0];
async function connect(p, chat) {
  await p.click('#who');
  await p.waitForSelector('#tgLink:not([hidden])');
  const href = await p.getAttribute('#tgLink', 'href');
  if (chat === 1) { await p.locator('#tgWrap').scrollIntoViewIfNeeded(); await shot(p, '1-connect'); }
  tg.type(chat, '/start ' + new URL(href).searchParams.get('start'));
  await p.waitForSelector('#tgOff:not([hidden])');
  assert.equal(await p.isVisible('#tgLink'), false);
  if (chat === 1) await shot(p, '2-connected');
  await p.click('#sheet form[method=dialog] button');
}

test('buyer and seller: connect, get alerted, follow the link, decide, and the list empties', { skip, timeout: 90_000 }, async () => {
  const robin = await phone(base + '/?as=you'), alex = await phone(base + '/?as=alex');
  await connect(robin, 1); await connect(alex, 2);
  const m = app.market, l = m.createListing('you', { title: 'Oak bookcase', desc: 'Five shelves.', price: 50, floor: 38, cat: 'Furniture', cond: 'Used, good' });
  m.createWatch('alex', { q: 'bookcase', max: 48 });
  await alex.click('nav [data-tab=deals]');
  await alex.waitForSelector('[data-interest]');
  await badge(alex, 0); // a match is on the page, but it isn't something that needs Alex
  await alex.click('[data-interest]');
  for (let i = 0; i < 20 && m.replyAll(); i++);
  const d = m.s.deals.find(x => x.lid === l.id); assert.equal(d.state, 'ready');

  // The alert opens the deal on the right person's screen, and Alex makes the offer there.
  await sentTo(2, /^Ready for you/);
  await alex.goto(linkIn(2, /^Ready for you/));
  await alex.waitForSelector(`[data-card="${d.id}"].here`);
  await badge(alex, 1);
  assert.doesNotMatch(alex.url(), /deal=/);
  await shot(alex, '3-buyer-from-alert');
  await alex.click('[data-yes]');
  await badge(alex, 0);

  // Robin lets it run to the last day.
  await sentTo(1, /Alex offers/);
  m.tick(); m.tick();
  await sentTo(1, /^Last day to decide/);
  await robin.goto(linkIn(1, /^Last day/));
  await robin.waitForSelector('.urgent');
  await badge(robin, 1);
  await shot(robin, '4-seller-last-day');
  await robin.click('[data-yes]');
  // The price is agreed. Both still have to confirm the place and time.
  await badge(robin, 1); await badge(alex, 1);
  await sentTo(2, /agreed on S\$\d+ for the Oak bookcase\. Next, confirm the place and time/);
  await alex.goto(linkIn(2, /Next, confirm the place/)); await alex.waitForSelector(`[data-card="${d.id}"].here`);
  await robin.click('[data-pkok]'); await badge(robin, 0);
  await alex.getByText('Robin said yes').waitFor(); assert.equal(d.state, 'pickup');
  await alex.click('[data-pkok]'); await badge(alex, 0);
  await robin.waitForSelector('.ticket');
  assert.match(await robin.textContent('.ticket .where'), /Ada\u2019s corner shop|door/);

  // Robin is looking at the ticket, so "Agreed" isn't also listed as something to do. A message comes next.
  await badge(robin, 0); assert.equal(await robin.locator('.news').count(), 0);
  await robin.waitForFunction(() => fetch('/api/news', { headers: { 'x-person': 'you' } }).then(r => r.json()).then(n => !JSON.stringify(n).includes('"agreed"')));
  await shot(robin, '5-agreed');
  await robin.click('.ticket [data-people]'); await robin.fill('#psayT', 'See you at 10?'); await robin.click('#psay button');
  await sentTo(2, /sent you a message/);
  assert.doesNotMatch(tg.sent.at(-1).text, /See you/);
  await alex.goto(linkIn(2, /sent you a message/));
  await alex.waitForSelector('#ptalk .msg >> text=See you at 10?'); await badge(alex, 0); // straight to the chat, and that counts as reading it
  await alex.click('#pchat form[method=dialog] button'); await robin.click('#pchat form[method=dialog] button');

  // On the day, both are reminded, until it's collected.
  d.pickup.time = '22:00'; // so it's still ahead, whatever time this test runs
  for (let i = 0; i < 8 && m.today() !== d.pickup.date; i++) m.tick();
  if (!d.pickup.reminded) m.remindPickups({ anyHour: true });
  await sentTo(1, /^Pickup today/); await sentTo(2, /^Pickup today/);
  await alex.waitForFunction(() => /Pickup today/.test(document.querySelector('.news')?.textContent || ''));
  await shot(alex, '6-pickup-today');
  await alex.click('[data-collected]');
  await badge(alex, 0); await badge(robin, 0);
  for (const p of [robin, alex]) { assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); assert.deepEqual(p.errors, []); }
  if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'telegram.txt'), tg.sent.map(s => `[${s.chat_id === 1 ? 'Robin' : 'Alex'}] ${s.text}`).join('\n\n'));
  // Turning it off works from the app.
  await robin.click('#who'); await robin.click('#tgOff'); await robin.waitForSelector('#tgLink:not([hidden])');
  assert.equal(m.s.people.you.tg, undefined);
});

test('a question reaches the seller, and a pass clears it and tells them', { skip, timeout: 60_000 }, async () => {
  const m = app.market, l = m.createListing('you', { title: 'Desk lamp', desc: 'Brass.', price: 30, floor: 20 });
  m.createWatch('alex', { listing: l.id, max: 28 }); for (let i = 0; i < 20 && m.replyAll(); i++);
  const d = m.s.deals.find(x => x.lid === l.id), alex = await phone(`${base}/?as=alex&deal=${d.id}#deals`), robin = await phone(`${base}/?as=you#deals`);
  await tap(alex.locator('[data-askmore]')); await alex.fill('form[data-ask] input', 'Which bulb does it take?'); await alex.click('form[data-ask] button');
  await robin.waitForSelector('form[data-reply]');
  await robin.fill('form[data-reply] input', 'E27'); await robin.click('form[data-reply] button');
  await alex.waitForFunction(() => /E27/.test(document.getElementById('deals').textContent));
  await tap(alex.locator('[data-no]')); await alex.click('[data-nowhy=not_for_me]');
  await robin.waitForSelector('.news'); await badge(robin, 1);
  assert.match(await robin.textContent('.news'), /Alex backed out of your Desk lamp/);
  await shot(robin, '7-backed-out');
  await robin.click('.news'); await badge(robin, 0);
  assert.deepEqual([...robin.errors, ...alex.errors], []);
});
