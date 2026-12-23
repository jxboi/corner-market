'use strict';
// When an agreed deal doesn't go to plan: calling it off, a pickup that came and went, and counter-offers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Market } = require('../server/market');
const chat = require('../server/chat');
const seed = require('../server/seed');
const { meet } = require('../server/scenarios');

const TUE = Date.parse('2026-12-22T12:00:00+08:00'); // a Tuesday, midday in Singapore
const at = () => { const t = { ms: TUE }, m = new Market(seed(), { now: () => t.ms }); m.t = t; m.s.people.jordan = { name: 'Jordan, no. 21', street: 'Elm Road' }; return m; };
const talk = m => { for (let i = 0; i < 30 && m.replyAll(); i++); };
const dealOf = (m, l, who) => m.s.deals.filter(d => d.lid === l.id && m.watch(d.wid).buyer === who).at(-1);
const shelf = { title: 'Oak bookcase', desc: 'Five shelves.', price: 50, floor: 38, cat: 'Furniture', cond: 'Lightly used', circle: 4 };
// Alex gets to a likely price on Robin's bookcase.
function likely(m, who = 'alex') {
  const l = m.s.listings.find(x => x.title === shelf.title) || m.createListing('you', shelf);
  const w = m.createWatch(who, { q: 'bookcase', max: 48 });
  m.interested(m.s.deals.find(d => d.wid === w.id).id, who); talk(m);
  const d = dealOf(m, l, who); assert.equal(d.state, 'ready');
  return { l, w, d };
}
function agreed(m) { const x = likely(m); m.confirm(x.d.id, 'alex', true); m.confirm(x.d.id, 'you', true); meet(m, x.d); assert.equal(x.d.state, 'confirmed'); return x; }
const alerts = (m, who) => { m.t.ms += 10 * 60e3; return m.takeAlerts(0).filter(b => b.to === who).flatMap(b => b.lines.map(x => x.text)); };

test('the seller calls off an agreed deal: it goes back on sale, the buyer is told and keeps looking', () => {
  const m = at(), { l, w, d } = agreed(m);
  assert.equal(l.status, 'sold'); alerts(m, 'alex');
  m.confirm(d.id, 'you', false);
  assert.equal(d.state, 'no_deal'); assert.equal(l.status, 'live'); assert.equal(w.done, false);
  assert.deepEqual(alerts(m, 'alex'), ['Robin called off the deal for the Oak bookcase.']);
  assert.equal(m.publicDeal(d, 'alex').end_reason.text, 'Robin, no. 7 called it off.');
  assert.equal(m.publicDeal(d, 'you').end_reason.text, 'You called it off. It went back on sale.');
  assert.equal(m.s.deals.filter(x => x.lid === l.id && x.state === 'spotted' && m.watch(x.wid).buyer === 'alex').length, 0, 'the same item isn\u2019t offered to Alex again');
  assert.throws(() => m.confirm(d.id, 'alex', false), { code: 'not_ready' }, 'once is enough');
});

test('the buyer calls it off: the seller is told it\u2019s back on sale, and the buyer isn\u2019t asked again', () => {
  const m = at(), { l, w, d } = agreed(m);
  alerts(m, 'you');
  m.confirm(d.id, 'alex', false);
  assert.equal(l.status, 'live'); assert.equal(w.done, true);
  assert.deepEqual(alerts(m, 'you'), ['Alex called off the deal for your Oak bookcase. It\u2019s back on sale.']);
  assert.equal(m.publicDeal(d, 'you').end_reason.code, 'buyer_called_off');
});

test('a buyer who lost out hears about it again when the sale is called off', () => {
  const m = at(), { l, d } = likely(m), j = likely(m, 'jordan').d;
  m.confirm(j.id, 'jordan', true); m.confirm(d.id, 'alex', true); m.confirm(d.id, 'you', true); meet(m, d);
  assert.equal(j.why, 'sold_to_other');
  m.confirm(d.id, 'alex', false);
  const again = dealOf(m, l, 'jordan');
  assert.notEqual(again.id, j.id); assert.equal(again.state, 'spotted');
});

test('calling off a swap puts both items back, and a collected deal can\u2019t be called off', () => {
  const m = at(), l = m.createListing('you', shelf), mine = m.createListing('alex', { title: 'Fern cuttings', desc: 'Six.', price: 12, floor: 8, cat: 'Home', circle: 4 });
  m.createWatch('alex', { listing: l.id, max: 48 });
  const d = dealOf(m, l, 'alex');
  m.move(d.id, 'alex', { type: 'swap', listing: mine.id, price: 0 }); m.move(d.id, 'you', { type: 'swap_ok' });
  m.confirm(d.id, 'alex', true); meet(m, d);
  assert.deepEqual([l.status, mine.status], ['sold', 'sold']);
  m.confirm(d.id, 'you', false);
  assert.deepEqual([l.status, mine.status], ['live', 'live']);

  const n = at(), x = agreed(n);
  n.collected(x.d.id, 'alex');
  assert.throws(() => n.confirm(x.d.id, 'you', false), { code: 'collected' });
  assert.equal(x.l.status, 'sold');
});

test('two hours after the pickup time both people are asked once if it happened', async () => {
  const m = at(), { l, d } = agreed(m), pk = d.pickup, over = () => !!m.publicDeal(d, 'you').pickup.over;
  const on = t => { m.t.ms = Date.parse(`${pk.date}T${t}:00+08:00`); return m.remindPickups(); };
  assert.equal(pk.time, '10:00');
  on('09:00'); alerts(m, 'you');
  assert.equal(on('11:59'), 0); assert.equal(over(), false);
  assert.equal(on('12:00'), 1); assert.equal(over(), true);
  const sent = m.takeAlerts(0);
  assert.deepEqual(sent.map(b => b.to).sort(), ['alex', 'you']);
  for (const b of sent) assert.match(b.lines[0].text, /^Did the pickup happen\? Oak bookcase with (Alex|Robin), today, 10am/);
  assert.equal(on('13:00'), 0, 'once');
  assert.match((await chat.send(m, 'you', { text: 'what\u2019s happening with the bookcase?' })).messages[1].text, /Did it happen\?/);

  // A new time stops the question, and it's asked again if that one passes too.
  const later = m.nextDays(3)[2].date;
  m.pickup(d.id, 'you', { date: later, time: '15:00' }); assert.equal(over(), false);
  m.pickup(d.id, 'alex', { ok: true }); assert.equal(over(), false);
  m.t.ms = Date.parse(`${later}T17:30:00+08:00`);
  assert.equal(m.remindPickups(), 1); assert.equal(over(), true);
  m.confirm(d.id, 'you', false);
  assert.equal(m.publicDeal(d, 'alex').end_reason.text, 'The pickup didn\u2019t happen. Robin, no. 7 called it off.');
  assert.equal(l.status, 'live');
});

test('a server that slept past the pickup asks what happened instead of reminding', () => {
  const m = at(), { d } = agreed(m); alerts(m, 'you');
  m.t.ms = Date.parse(`${d.pickup.date}T09:00:00+08:00`) + 2 * 864e5;
  assert.equal(m.remindPickups(), 1);
  assert.match(m.takeAlerts(0)[0].lines.map(x => x.text).join(), /^Did the pickup happen\?/);
  m.collected(d.id, 'you');
  assert.equal(m.publicDeal(d, 'alex').pickup.over, undefined);
});

test('a counter-offer: each side can see both numbers, and the alert says accept', () => {
  const m = at(), { d } = likely(m);
  alerts(m, 'alex');
  m.confirm(d.id, 'alex', true, null, 40);
  assert.deepEqual(m.publicDeal(d, 'you').said, { buyer: 40 });
  m.confirm(d.id, 'you', true, null, 45);
  assert.deepEqual(m.publicDeal(d, 'alex').said, { buyer: 40, seller: 45 });
  assert.equal(d.state, 'ready', 'a counter-offer agrees nothing by itself');
  assert.match(alerts(m, 'alex').join(), /^Robin wants S\$45 for the Oak bookcase\. You said S\$40\. Accept, ask more or pass\./);
  m.confirm(d.id, 'alex', true);
  assert.equal(d.state, 'pickup'); assert.equal(d.price, 45);
});

test('the agent never takes "cancel the deal" for "stop looking"', async () => {
  const m = at(), { d } = agreed(m), w = m.createWatch('you', { q: 'bookcase', max: 40 });
  const tent = m.createWatch('you', { q: 'camp stove', max: 40 });
  for (const t of ['cancel the bookcase deal, alex is not coming', 'call it off with Alex', 'Cancel']) {
    const a = (await chat.send(m, 'you', { text: t })).messages[1];
    assert.match(a.text, /Only you can call off a deal/, t);
    assert.equal(a.links[0].deal, d.id, t);
    assert.equal(w.done, false, t); assert.equal(d.state, 'confirmed', t);
  }
  await chat.send(m, 'you', { text: 'cancel my camp stove search' });
  assert.equal(tent.done, true, 'a search can still be cancelled');
});
