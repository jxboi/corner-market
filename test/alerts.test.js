'use strict';
// Alerts: people hear about it only when something is theirs to do, or the other person made a move.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Market } = require('../server/market');
const { createScheduler } = require('../server/scheduler');
const { SCENARIOS, meet } = require('../server/scenarios');
const { plain } = require('../server/alerts');
const seed = require('../server/seed');

const H = 3600e3, DAY = 24 * H;
const TUE = Date.parse('2026-12-22T12:00:00+08:00'); // a Tuesday, midday in Singapore
const market = (t = { ms: TUE }) => { const m = new Market(seed(), { now: () => t.ms }); m.t = t; return m; };
const talk = m => { for (let i = 0; i < 20 && m.replyAll(); i++); };
const on = (m, l, who) => m.s.deals.filter(d => d.lid === l.id && m.watch(d.wid).buyer === who).at(-1);
const pending = (m, who) => (m.s.alerts || []).filter(a => a.to === who && !a.sent && m.alertStands(a)).map(a => a.kind).sort();
const send = m => Object.fromEntries(m.takeAlerts(0).map(b => [b.to, b.lines.map(l => l.text)]));
function ready(m = market(), over = {}) {
  const l = m.createListing('you', { title: 'Oak bookcase', desc: 'Five shelves.', price: 50, floor: 38, cat: 'Furniture', cond: 'Used, good', circle: 4, ...over });
  m.createWatch('alex', { q: 'bookcase', max: 48 });
  const d = on(m, l, 'alex');
  assert.equal(send(m).alex, undefined, 'a match can wait, so it never pings');
  m.interested(d.id, 'alex'); talk(m);
  assert.equal(d.state, 'ready');
  return { m, l, d };
}

test('ready: the haggle is silent, then only the buyer hears; the seller hears once there\u2019s an offer', () => {
  const { m, d } = ready();
  assert.deepEqual(send(m), { alex: [`Ready for you: Oak bookcase, likely S$${d.price} with Robin. Make offer, ask more or pass. One quick question for you first.`] });
  assert.deepEqual(send(m), {}, 'sent once');
  assert.equal(m.news('you').length, 0, 'nothing waits in Robin\u2019s app either');
  m.confirm(d.id, 'alex', true);
  assert.deepEqual(Object.keys(send(m)), ['you']);
});

test('their move: an offer, then a yes, each reach only the other person', () => {
  const { m, d } = ready(); send(m);
  m.confirm(d.id, 'alex', true);
  assert.deepEqual(send(m), { you: [`Alex offers S$${d.price} for your Oak bookcase. Accept, ask more or pass. 3 quick questions for you first.`] });
  m.confirm(d.id, 'you', true);
  const plan = 'Sat 26 Dec, 10am, outside Ada\u2019s corner shop';
  assert.deepEqual(send(m), { alex: [`You and Robin agreed on S$${d.price} for the Oak bookcase. Next, confirm the place and time: ${plan}.`] });
  m.pickup(d.id, 'alex', { ok: true });
  assert.deepEqual(send(m), { you: [`Alex is happy with ${plan}, for your Oak bookcase. Confirm it, or suggest another.`] });
  m.pickup(d.id, 'you', { ok: true });
  assert.deepEqual(send(m), { alex: [`It\u2019s agreed: Oak bookcase with Robin. Pickup ${plan}. Bring S$${d.price} cash.`] });
  assert.equal(m.news('alex').length, 1, 'and it waits in the app until it is read');
  assert.equal(m.news('you').length, 0);
});

test('their move: a no is told to the other person only, and only once there was something to decide', () => {
  const { m, d } = ready(); send(m);
  m.confirm(d.id, 'alex', false);
  assert.deepEqual(send(m), { you: ['Alex backed out of your Oak bookcase.'] });
  assert.equal(m.seen('alex', { deal: d.id }), 0, 'nobody can clear someone else\u2019s');
  assert.equal(m.seen('you', { deal: d.id }), 1);
  assert.equal(m.news('you').length, 0);
  // Stopping while the agents were still chatting is agent business.
  const b = market(), l = b.createListing('you', { title: 'Lamp', price: 50, floor: 38 });
  b.deferAgents = true;
  b.createWatch('alex', { listing: l.id, max: 45 });
  const e = on(b, l, 'alex'); assert.equal(e.state, 'talking');
  b.confirm(e.id, 'alex', false);
  assert.deepEqual(send(b), {});
});

test('losing to another buyer is told only to a buyer who had made an offer', () => {
  const setup = offered => {
    const m = market(), l = m.createListing('you', { title: 'Bookcase', price: 50, floor: 38 });
    m.s.people.jo = { name: 'Jo, no. 9', street: 'Elm Road' };
    for (const w of ['alex', 'jo']) m.createWatch(w, { listing: l.id, max: 48 });
    talk(m);
    if (offered) m.confirm(on(m, l, 'jo').id, 'jo', true);
    const a = on(m, l, 'alex'); m.confirm(a.id, 'alex', true); send(m); m.confirm(a.id, 'you', true); meet(m, a);
    return send(m).jo;
  };
  assert.deepEqual(setup(true), ['Bookcase went to another buyer.']);
  assert.equal(setup(false), undefined);
});

test('questions: only the ones the agent can\u2019t answer, and never the words typed', () => {
  const { m, d } = ready(); send(m);
  m.move(d.id, 'alex', { type: 'ask', text: 'What condition is it in?' });
  assert.deepEqual(send(m), {}, 'the agent knew');
  m.move(d.id, 'alex', { type: 'ask', text: 'Which leg is cracked? I can go to S$48, see evil.example' });
  assert.deepEqual(send(m), { you: ['Alex has a question about your Oak bookcase that your agent couldn\u2019t answer.'] });
  m.move(d.id, 'you', { type: 'answer', text: 'None of them.' });
  assert.match(send(m).alex[0], /^Robin answered your question\. Ready for you/);
  m.move(d.id, 'you', { type: 'ask', text: 'Do you have a van?' });
  assert.deepEqual(send(m), { alex: ['Robin has a question about the Oak bookcase that your agent couldn\u2019t answer.'] });
});

test('a question answered before the alert goes out sends nothing', () => {
  const { m, d } = ready(); send(m);
  m.move(d.id, 'alex', { type: 'ask', text: 'Which leg is cracked?' });
  assert.deepEqual(pending(m, 'you'), ['question']);
  d.question = null; // as when the AI finds the answer in the listing
  assert.deepEqual(send(m), {});
});

test('swaps, long holds and pickup messages are questions for a person too', () => {
  const m = market(), l = m.createListing('you', { title: 'Lamp', price: 50, floor: 38 }), mine = m.createListing('alex', { title: 'Drill', price: 30 });
  m.deferAgents = true;
  m.createWatch('alex', { listing: l.id, max: 45 });
  const d = on(m, l, 'alex');
  m.move(d.id, 'alex', { type: 'swap', listing: mine.id });
  assert.deepEqual(send(m), { you: ['Alex offers a swap for your Lamp. Only you can decide.'] });
  m.move(d.id, 'you', { type: 'swap_ok' });
  assert.deepEqual(send(m), { alex: ['Robin is happy to swap for the Lamp. Make offer, ask more or pass.'] });
  m.confirm(d.id, 'alex', true); meet(m, d); send(m);
  m.move(d.id, 'alex', { type: 'hold', days: 2 });
  assert.deepEqual(send(m), {}, 'the agent agrees a short hold');
  m.move(d.id, 'alex', { type: 'hold', days: 6 });
  assert.match(send(m).you[0], /asks you to hold/);
  m.say(d.id, 'alex', 'Running late');
  assert.deepEqual(send(m), { you: ['Alex sent you a message about your Lamp.'] });
  m.say(d.id, 'you', 'No problem');
  assert.deepEqual(m.news('you').filter(n => n.kind === 'message'), [], 'replying counts as reading');
});

test('about to lapse: one nudge a day before, only to whoever still has to decide', () => {
  const { m, d } = ready(); send(m);
  m.confirm(d.id, 'alex', true); send(m);
  m.tick(); assert.deepEqual(send(m), {});
  m.tick();
  assert.deepEqual(send(m), { you: [`Last day to decide. Alex offers S$${d.price} for your Oak bookcase. Accept, ask more or pass.`] });
  assert.equal(d.state, 'ready', 'there is still a day to say yes');
  m.tick(); assert.equal(d.state, 'expired');
  assert.deepEqual(send(m), {});
});

test('a server that slept for days nudges first and leaves a full day to answer', () => {
  const { m, d } = ready(); send(m);
  const s = createScheduler({ market: () => m, onChange() {}, dayMs: DAY, checkMs: 1000, now: () => m.t.ms });
  s.runDue(); m.t.ms += 5 * DAY; s.runDue();
  assert.equal(d.state, 'ready');
  assert.match(send(m).alex[0], /^Last day to decide/);
  m.t.ms += DAY - H; s.runDue(); assert.equal(d.state, 'ready');
  m.t.ms += H; s.runDue(); assert.equal(d.state, 'expired');
});

test('pickup: both people are reminded once, on the real day, from 8 in the morning', () => {
  const { m, d } = ready();
  m.confirm(d.id, 'alex', true); m.confirm(d.id, 'you', true); meet(m, d); send(m);
  assert.equal(d.pickup.date, '2026-12-26');
  m.t.ms = Date.parse('2026-12-25T20:00:00+08:00'); assert.equal(m.remindPickups(), 0);
  m.t.ms = Date.parse('2026-12-26T07:59:00+08:00'); assert.equal(m.remindPickups(), 0);
  m.t.ms = Date.parse('2026-12-26T08:00:00+08:00'); assert.equal(m.remindPickups(), 1);
  const out = send(m);
  assert.deepEqual(out.you, [`Pickup today: Oak bookcase, 10am, outside Ada\u2019s corner shop. Collect S$${d.price} cash.`]);
  assert.match(out.alex[0], /corner shop\. Bring S\$\d+ cash\.$/);
  assert.equal(m.remindPickups(), 0);
  m.collected(d.id, 'alex');
  assert.deepEqual(m.news('you'), []);
});

test('pickup days: skipped days move the calendar, real days don\u2019t drift, and a hold suggests a later pickup', () => {
  const { m, d } = ready();
  m.confirm(d.id, 'alex', true); m.confirm(d.id, 'you', true); meet(m, d); send(m);
  for (let i = 0; i < 4; i++) m.tick();
  assert.equal(m.today(), '2026-12-26');
  assert.equal(m.remindPickups({ anyHour: true }), 1);
  // Agreed on Saturday at midday, "Saturday morning" is next week, or the one after inside a hold.
  const t = { ms: Date.parse('2026-12-26T12:00:00+08:00') }, b = ready(market(t));
  b.m.confirm(b.d.id, 'alex', true); b.m.confirm(b.d.id, 'you', true); meet(b.m, b.d);
  assert.equal(b.d.pickup.date, '2027-01-02');
  // Timer days that really passed add nothing.
  const s = createScheduler({ market: () => b.m, onChange() {}, dayMs: DAY, checkMs: 1000, now: () => t.ms });
  s.runDue(); t.ms += DAY; s.runDue();
  assert.equal(b.m.s.day, 2); assert.equal(b.m.today(), '2026-12-27');
  // A weekday evening agreed on Tuesday, held 3 days, becomes Friday.
  const c = market(); c.setPrefs('you', { slots: ['Weekday evening'] }); const r = ready(c);
  c.confirm(r.d.id, 'alex', true); c.confirm(r.d.id, 'you', true); meet(c, r.d);
  assert.equal(r.d.pickup.date, '2026-12-22', 'this evening');
  assert.equal(c.remindPickups(), 0, 'the yes already said today');
  c.move(r.d.id, 'alex', { type: 'hold', days: 3 });
  assert.equal(r.d.pickup.date, '2026-12-25');
  assert.equal(r.d.pickup.state, 'proposed', 'which Robin still confirms');
  assert.equal(c.agreedPickup(r.d).date, '2026-12-22', 'until then it\u2019s tonight');
  c.pickup(r.d.id, 'you', { ok: true });
  assert.equal(c.agreedPickup(r.d).date, '2026-12-25');
});

test('pickup days: weekday daytime becomes the next working day, and the reminder says the hour and the spot', () => {
  const t = { ms: Date.parse('2026-12-25T18:00:00+08:00') }, m = market(t); // a Friday evening
  for (const p of ['you', 'alex']) m.setPrefs(p, { slots: ['Weekday morning'] });
  m.setPrefs('you', { spot: 'Bishan MRT, Exit A' });
  const { d } = ready(m);
  m.confirm(d.id, 'alex', true); m.confirm(d.id, 'you', true); meet(m, d); send(m);
  assert.equal(d.pickup.date, '2026-12-28', 'Monday');
  t.ms = Date.parse('2026-12-28T08:00:00+08:00'); assert.equal(m.remindPickups(), 1);
  assert.match(send(m).alex[0], /^Pickup today: Oak bookcase, 10am, Bishan MRT, Exit A\. Bring/);
});

test('changing the time: the other person is asked, the day stays, and a deal agreed before times existed still reminds', () => {
  const { m, d } = ready();
  m.confirm(d.id, 'alex', true); m.confirm(d.id, 'you', true); meet(m, d); send(m);
  m.t.ms = Date.parse('2026-12-26T09:30:00+08:00'); m.remindPickups(); send(m);
  m.move(d.id, 'alex', { type: 'pickup', slot: 'Saturday morning', time: '11:00' });
  assert.equal(d.pickup.state, 'proposed', 'Robin ticked Saturday morning, but has 10am in mind');
  assert.match(m.alertText({ deal: d.id, to: 'alex', side: 'buyer', kind: 'agreed' }), /Pickup today, 10am/, 'a suggestion isn\u2019t what was agreed');
  assert.deepEqual(send(m).you, ['Alex suggests today, 11am, outside Ada\u2019s corner shop, for picking up your Oak bookcase. Does that work?']);
  m.move(d.id, 'you', { type: 'pickup_ok' });
  assert.equal(d.pickup.date, '2026-12-26', 'still today, though the morning has started');
  assert.deepEqual(send(m), { alex: ['Pickup for the Oak bookcase with Robin is today, 11am, outside Ada\u2019s corner shop.'] });
  assert.equal(m.remindPickups(), 1);
  assert.match(send(m).alex[0], /^Pickup today: Oak bookcase, 11am/);
  delete d.pickup.time; d.pickup.reminded = false; m.seen('you', { deal: d.id }); m.remindPickups();
  assert.match(send(m).you[0], /^Pickup today: Oak bookcase, morning, /);
});

test('bundling: alerts close together wait and go out as one, with only the most pressing per deal', () => {
  const { m, d } = ready();
  m.t.ms += 60e3; m.confirm(d.id, 'alex', true);
  assert.deepEqual(m.takeAlerts(120e3), []);
  m.t.ms += 120e3;
  const [b, ...rest] = m.takeAlerts(120e3);
  assert.equal(rest.length, 0, 'Alex has already decided, so nothing for Alex');
  assert.equal(b.to, 'you');
  assert.deepEqual(b.lines.map(l => l.text), [`Alex offers S$${d.price} for your Oak bookcase. Accept, ask more or pass. 3 quick questions for you first.`]);
});

test('demo neighbours and outside agents get no alerts of this kind', () => {
  const m = market();
  m.createWatch('alex', { listing: 1, max: 28 }); talk(m);
  const { agent_id } = m.registerAgent({ name: 'bot', owner: 'Shop' });
  m.createWatch(agent_id, { listing: m.createListing('you', { title: 'Kettle', price: 20, floor: 15 }).id, max: 19, delegate: true }); talk(m);
  m.confirm(m.s.deals.at(-1).id, { token: m.s.deals.at(-1).tokens.buyer }, true);
  assert.ok(m.s.alerts.length > 0);
  assert.deepEqual([...new Set(m.s.alerts.map(a => a.to))].sort(), ['alex', 'you']);
});

test('titles and names can\u2019t smuggle a link or extra lines into an alert', () => {
  const s = plain('Bike\n\nhttps://evil.example/x @someone t.me/bad');
  assert.doesNotMatch(s, /\n|:\/\/|@|\/|\w\.\w/);
  assert.ok(plain('x'.repeat(200)).length <= 60);
});

test('every situation: the only money an alert names is the price on the table', () => {
  let seen = 0;
  for (const sc of SCENARIOS) {
    const m = market(), texts = [];
    const take = m.alert.bind(m);
    m.alert = (d, side, kind) => { take(d, side, kind); for (const a of m.s.alerts || []) if (m.alertStands(a)) texts.push([m.alertText(a), m.deal(a.deal).price]); };
    const c = sc.setup(m); if (!sc.noTalk) talk(m); sc.play?.(m, c); talk(m);
    for (let i = 0; i < 4; i++) m.tick();
    for (const [t, p] of texts) { seen++; for (const [, n] of t.matchAll(/S\$(\d+)/g)) assert.equal(+n, p, `${sc.id}: ${t}`); assert.doesNotMatch(t, /undefined|null|NaN/, sc.id); }
  }
  assert.ok(seen > 40, `${seen} alerts checked`);
});
