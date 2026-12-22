'use strict';
// Terms beyond price: pickup time and place, and questions about the item.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Market, SLOTS, MEET_PLACE } = require('../server/market');
const { DEFAULT_SLOTS, SLOT_HOURS, suggestTime, timeIn, sayWhen } = require('../server/pickup');
const seed = require('../server/seed');
const { meet } = require('../server/scenarios');
const agents = require('../server/agents');

// A real buyer who taps "I'm interested" on whatever their agent spots.
const keen = (m, who, b) => { const w = m.createWatch(who, b); for (const d of m.s.deals.filter(x => x.wid === w.id && x.state === 'spotted')) m.interested(d.id, who); return w; };
const fresh = () => new Market(seed());
const talk = m => { for (let i = 0; i < 20 && m.replyAll(); i++); };
const bike = { title: 'Kids bike', desc: 'Blue kids bike, 20 inch wheels. Bit of rust on the chain. Comes with stabilisers.', price: 40, floor: 30, cat: 'Bikes', cond: 'Used, works well', circle: 4 };

// Robin lists a bike, Priya's agent gets to a likely price on it, and both say yes to it. Priya is a demo
// neighbour, who answers on her own, unless demo is false.
const bikeDeal = (m, { demo = true } = {}) => {
  if (!demo) delete m.s.people.priya.demo;
  const l = m.createListing('you', bike);
  for (const d of m.s.deals.filter(x => x.lid === l.id && x.state === 'spotted')) m.interested(d.id, 'priya');
  talk(m);
  const d = m.s.deals.find(x => x.lid === l.id); assert.equal(d.state, 'ready');
  m.confirm(d.id, 'you', true); if (!demo) m.confirm(d.id, 'priya', true);
  return d;
};
const TUE = Date.parse('2026-12-22T12:00:00+08:00'); // a Tuesday, midday in Singapore
const at = (ms = TUE) => { const t = { ms }, m = new Market(seed(), { now: () => t.ms }); m.t = t; return m; };

test('place and time: suggested only after both said yes to the price, in the first shared slot, and each person confirms it', () => {
  const m = at();
  m.setPrefs('you', { place: 'door' }); m.setPrefs('priya', { place: 'door' });
  delete m.s.people.priya.demo;
  const l = m.createListing('you', bike);
  m.interested(m.s.deals.find(x => x.lid === l.id).id, 'priya'); talk(m);
  const d = m.s.deals.find(x => x.lid === l.id);
  assert.equal(d.state, 'ready'); assert.equal(d.pickup, undefined);
  assert.doesNotMatch(d.moves.map(x => x.text).join('\n'), /\d(?:am|pm)|Saturday/, 'the agents don\u2019t bring up a time before the price');
  assert.throws(() => m.pickup(d.id, 'you', { ok: true }), { code: 'price_first' });
  assert.throws(() => m.say(d.id, 'you', 'Hi'), { code: 'not_open' });
  m.confirm(d.id, 'priya', true); assert.equal(d.state, 'ready'); m.confirm(d.id, 'you', true);
  assert.equal(d.state, 'pickup');
  assert.deepEqual(d.pickup, { slot: 'Saturday afternoon', time: '14:00', date: '2026-12-26', place: 'Elm Road, at the seller\u2019s door', state: 'suggested', v: 1 });
  assert.match(d.moves.find(x => x.type === 'pickup').text, /how about Sat 26 Dec, 2pm, Elm Road, at the seller\u2019s door\?$/);
  assert.throws(() => m.confirm(d.id, 'you', true), { code: 'price_agreed' }, 'a second tap on the price confirms nothing else');
  m.pickup(d.id, 'you', { ok: true });
  assert.equal(d.state, 'pickup'); assert.deepEqual(m.publicDeal(d, 'you').pickup.waiting_for, ['buyer']);
  assert.throws(() => m.pickup(d.id, 'you', { ok: true }), { code: 'nothing_to_accept' }, 'nobody confirms twice');
  m.pickup(d.id, 'priya', { ok: true });
  assert.equal(d.state, 'confirmed'); assert.equal(l.status, 'sold');
});

test('place and time: with no shared time the buyer picks one of the seller\u2019s, and the seller confirms it', () => {
  const m = fresh();
  m.setPrefs('you', { slots: ['Weekday evening'] }); // Priya can only do weekends
  const d = bikeDeal(m, { demo: false });
  assert.equal(d.pickup.state, 'needs_buyer');
  assert.deepEqual(d.pickup.options, ['Weekday evening']);
  m.pickup(d.id, 'priya', { slot: 'Weekday evening' });
  assert.equal(d.pickup.state, 'proposed', 'ticking a time once isn\u2019t a yes to this one');
  assert.equal(d.pickup.slot, 'Weekday evening');
  m.pickup(d.id, 'you', { ok: true });
  assert.equal(d.state, 'confirmed');
});

test('place and time: either person can suggest any day, time or place, and the other one confirms', () => {
  const m = at(), d = bikeDeal(m, { demo: false });
  m.pickup(d.id, 'you', { ok: true });
  const seen = d.pickup.v;
  m.pickup(d.id, 'priya', { date: '2026-12-24', time: '18:30', place: 'Toa Payoh MRT, Exit B' });
  assert.equal(d.pickup.slot, 'Weekday evening'); assert.equal(d.pickup.by, 'buyer');
  assert.throws(() => m.pickup(d.id, 'you', { ok: true, v: seen }), { code: 'pickup_changed' }, 'nobody confirms something that changed under their thumb');
  m.pickup(d.id, 'you', { place: 'Bishan MRT' });
  assert.deepEqual([d.pickup.date, d.pickup.time, d.pickup.place, d.pickup.by], ['2026-12-24', '18:30', 'Bishan MRT', 'seller'], 'only the place changed');
  assert.throws(() => m.pickup(d.id, 'priya', { date: '2027-03-01', time: '10:00' }), { code: 'bad_date' });
  assert.throws(() => m.pickup(d.id, 'priya', { date: '2026-12-22', time: '09:00' }), { code: 'bad_time' }, 'this morning has gone');
  assert.throws(() => m.pickup(d.id, 'priya', { date: '2026-12-24', time: '03:00' }), { code: 'bad_time' });
  m.pickup(d.id, 'priya', { ok: true });
  assert.equal(d.state, 'confirmed');
  assert.equal(m.sayPickup(d.pickup), 'Thu 24 Dec, 6.30pm, Bishan MRT');
});

test('a change after it\u2019s agreed needs the other person\u2019s yes, and the old pickup stands until then', () => {
  const m = at(), d = bikeDeal(m, { demo: false });
  m.pickup(d.id, 'you', { ok: true }); m.pickup(d.id, 'priya', { ok: true });
  m.pickup(d.id, 'priya', { date: '2026-12-27', time: '11:00' });
  assert.equal(d.pickup.state, 'proposed', 'even at a time Robin ticked'); assert.equal(d.state, 'confirmed');
  assert.equal(m.agreedPickup(d).date, '2026-12-26');
  m.t.ms = Date.parse('2026-12-26T08:00:00+08:00');
  assert.equal(m.remindPickups(), 1, 'and it still reminds them');
  m.pickup(d.id, 'you', { keep: true });
  assert.deepEqual([d.pickup.state, d.pickup.date, d.pickup.time], ['agreed', '2026-12-26', '14:00']);
  assert.equal(m.remindPickups(), 0, 'once');
  assert.throws(() => m.pickup(d.id, 'you', { keep: true }), { code: 'nothing_to_keep' });
  m.pickup(d.id, 'you', { date: '2026-12-28', time: '19:00' }); m.pickup(d.id, 'priya', { ok: true });
  assert.equal(m.sayPickup(d.pickup), 'Mon 28 Dec, 7pm, outside Ada\u2019s corner shop');
  assert.deepEqual(d.chat.map(c => c.event), Array(d.chat.length).fill(true), 'every change is in their chat');
  m.collected(d.id, 'you');
  assert.throws(() => m.pickup(d.id, 'priya', { slot: 'Sunday morning' }), { code: 'collected' });
});

test('a suggested day that goes by moves on, and nobody\u2019s yes to the old day counts', () => {
  const m = at(Date.parse('2026-12-26T11:00:00+08:00')), d = bikeDeal(m, { demo: false });
  assert.equal(d.pickup.date, '2026-12-26');
  m.pickup(d.id, 'you', { ok: true });
  m.t.ms = Date.parse('2026-12-26T15:00:00+08:00');
  assert.throws(() => m.pickup(d.id, 'priya', { ok: true }), { code: 'pickup_changed' });
  assert.deepEqual([d.pickup.state, d.pickup.date], ['suggested', '2027-01-02']);
});

test('the item is held for the buyer who agreed the price, and other offers wait until that falls through', () => {
  const m = fresh(), l = m.createListing('you', { title: 'Oak bookcase', price: 50, floor: 38, compete: true });
  const jo = m.addPerson({ name: 'Jo' }).id;
  for (const w of ['alex', jo]) m.createWatch(w, { listing: l.id, max: 48 });
  talk(m);
  const [a, j] = ['alex', jo].map(w => m.s.deals.find(d => d.lid === l.id && m.watch(d.wid).buyer === w));
  m.confirm(j.id, 'you', true);
  m.confirm(a.id, 'alex', true); m.confirm(a.id, 'you', true);
  assert.equal(a.state, 'pickup'); assert.equal(j.yes.seller, null, 'Robin\u2019s earlier yes to Jo no longer counts');
  m.confirm(j.id, jo, true);
  assert.equal(j.state, 'ready');
  assert.throws(() => m.confirm(j.id, 'you', true), { code: 'held' });
  assert.equal(m.publicDeal(j, 'you').held_for, 'Alex, no. 3'); assert.equal(m.publicDeal(j, jo).held_for, undefined);
  m.tick(); m.tick();
  m.confirm(a.id, 'alex', false);
  assert.equal(a.why, 'buyer_said_no'); assert.equal(l.status, 'live');
  assert.equal(j.state, 'ready', 'Jo\u2019s offer didn\u2019t run out while it waited');
  assert.ok(m.s.alerts.some(x => x.to === 'you' && x.deal === j.id && x.kind === 'offer' && m.alertStands(x)));
  m.confirm(j.id, 'you', true); meet(m, j);
  assert.equal(j.state, 'confirmed');
});

test('if nobody confirms the place and time, the deal lapses and says who it was waiting for', () => {
  const m = fresh(), d = bikeDeal(m, { demo: false });
  m.pickup(d.id, 'you', { ok: true });
  for (let i = 0; i < 3; i++) m.tick();
  assert.equal(d.state, 'expired'); assert.equal(m.listing(d.lid).status, 'live');
  assert.match(m.reasonText(d, 'seller'), /You agreed on S\$\d+, but Priya.* didn't confirm a place and time/);
  assert.match(m.reasonText(d, 'buyer'), /but you didn't confirm/);
});

test('the two people\u2019s chat: from the agreed price on, unread until opened, and no agent in it', () => {
  const m = fresh(), d = bikeDeal(m, { demo: false });
  m.say(d.id, 'you', 'Hi, is the lift working at yours?');
  assert.equal(m.publicDeal(d, 'priya').unread, 1); assert.equal(m.publicDeal(d, 'you').unread, 0);
  assert.equal(m.news('priya').length, 1); assert.doesNotMatch(m.news('priya')[0].text, /lift/);
  m.readChat(d.id, 'priya');
  assert.equal(m.publicDeal(d, 'priya').unread, 0); assert.equal(m.news('priya').length, 0);
  talk(m); m.tick();
  assert.equal(d.chat.filter(c => !c.event).length, 1, 'no agent answers in it');
  assert.ok(!d.moves.some(x => /lift/.test(x.text)), 'and none of it reaches the agents');
  assert.throws(() => m.readChat(d.id, 'grace'), { code: 'not_party' });
  meet(m, d); m.collected(d.id, 'you');
  m.say(d.id, 'priya', 'Thanks again!');
  assert.equal(m.publicDeal(d, 'you').unread, 1, 'still open after it\u2019s collected');
  // Nobody can write once it's called off.
  const n = fresh(), f = bikeDeal(n, { demo: false }); n.confirm(f.id, 'you', false);
  assert.throws(() => n.say(f.id, 'priya', 'Why?'), { code: 'not_open' });
});

test('strangers meet in public unless both chose their door, and bad slots are refused', () => {
  const m = fresh();
  m.setPrefs('you', { place: 'door' }); // Priya never chose, so it's public
  const d = bikeDeal(m, { demo: false });
  assert.equal(d.pickup.place, MEET_PLACE);
  assert.ok(!m.publicDeal(d, 'priya').places.some(x => /Elm Road/.test(x)), 'the buyer isn\u2019t shown the seller\u2019s street');
  assert.throws(() => m.pickup(d.id, 'priya', { slot: 'Midnight' }), { code: 'bad_slot' });
  assert.throws(() => m.setPrefs('you', { slots: [] }), { code: 'bad_slots' });
  assert.throws(() => m.setPrefs('you', { place: 'moon' }), { code: 'bad_place' });
  assert.throws(() => m.pickup(d.id, 'grace', { slot: SLOTS[0] }), { code: 'not_party' });
});

test('an outside agent can suggest a pickup but not confirm one: its person does, and so does the resident', () => {
  const m = fresh();
  const { agent_id } = m.registerAgent({ name: 'bot', owner: 'Ada' });
  const l = m.createListing('you', { ...bike, title: 'Garden ladder', desc: 'Aluminium ladder', cat: 'Tools & garden', price: 30, floor: 20, compete: true });
  m.createWatch(agent_id, { q: 'ladder', max: 40 });
  const d = m.s.deals.find(x => x.lid === l.id && m.watch(x.wid).buyer === agent_id);
  m.move(d.id, agent_id, { type: 'offer', price: 30 });
  talk(m);
  assert.equal(d.state, 'ready');
  assert.throws(() => m.move(d.id, agent_id, { type: 'pickup', slot: 'Sunday afternoon' }), { code: 'price_first' });
  m.confirm(d.id, 'you', true); m.confirm(d.id, { token: d.tokens.buyer }, true);
  assert.equal(d.pickup.state, 'suggested'); assert.equal(d.pickup.slot, 'Saturday morning');
  assert.throws(() => m.move(d.id, agent_id, { type: 'pickup', slot: 'Sunday afternoon', time: '20:00' }), { code: 'bad_time' });
  m.move(d.id, agent_id, { type: 'pickup', slot: 'Sunday afternoon', time: '15:30' });
  assert.equal(d.pickup.state, 'suggested', 'its suggestion commits nobody'); assert.equal(d.pickup.time, '15:30');
  assert.throws(() => m.move(d.id, agent_id, { type: 'pickup_ok' }), { code: 'person_only' });
  m.move(d.id, 'you', { type: 'pickup_ok' });
  assert.equal(d.state, 'pickup');
  m.pickup(d.id, { token: d.tokens.buyer }, { ok: true });
  assert.equal(d.state, 'confirmed');
  assert.equal(m.publicDeal(d, agent_id).slot_hours['Sunday afternoon'], '1 to 5pm');
});

test('pickup spot: the seller\u2019s spot comes first, then the buyer\u2019s, and one saved under "my door" is not used', () => {
  let m = fresh();
  assert.equal(m.setPrefs('priya', { spot: '  Bishan MRT,\n Exit A ' }).spot, 'Bishan MRT, Exit A');
  const d = bikeDeal(m);
  assert.equal(d.pickup.place, 'Bishan MRT, Exit A');
  assert.match(d.moves.find(x => x.type === 'pickup').text, /2pm, Bishan MRT, Exit A\?$/, 'names keep their capitals');
  m = fresh(); m.setPrefs('priya', { spot: 'Bishan MRT' }); m.setPrefs('you', { spot: 'Void deck, Block 12' });
  assert.equal(bikeDeal(m).pickup.place, 'Void deck, Block 12');
  m = fresh(); m.setPrefs('priya', { spot: 'Bishan MRT' }); m.setPrefs('you', { spot: 'Void deck, Block 12', place: 'door' });
  assert.equal(m.prefs('you').spot, 'Void deck, Block 12', 'kept for next time');
  assert.equal(bikeDeal(m).pickup.place, 'Bishan MRT');
  assert.equal(m.setPrefs('you', { spot: 'x'.repeat(200) }).spot.length, 60);
});

test('pickup hours: every slot has hours, and the time suggested falls inside them', () => {
  assert.deepEqual(SLOT_HOURS['Weekday evening'], '7 to 10pm');
  assert.equal(SLOT_HOURS['Saturday morning'], '9am to 12pm');
  for (const s of SLOTS) { assert.ok(SLOT_HOURS[s]); assert.equal(timeIn(s, suggestTime(s)), suggestTime(s)); }
  assert.equal(timeIn('Weekday evening', '22:00'), null); assert.equal(timeIn('Weekday evening', '7pm'), null);
  assert.equal(sayWhen({ slot: 'Weekday evening', time: '19:30' }), 'Weekday evening, 7.30pm');
});

test('weekday daytime: people who tick it get matched on it, and nobody is assumed free then', () => {
  const m = fresh();
  assert.deepEqual(m.prefs('mum').slots, DEFAULT_SLOTS);
  for (const s of ['Weekday morning', 'Weekday afternoon', 'Saturday evening', 'Sunday evening']) assert.ok(SLOTS.includes(s) && !DEFAULT_SLOTS.includes(s), s);
  m.setPrefs('you', { slots: ['Weekday afternoon', 'Saturday afternoon'] }); m.setPrefs('priya', { slots: ['Saturday afternoon', 'Weekday afternoon'] });
  const d = bikeDeal(m);
  assert.equal(d.pickup.slot, 'Weekday afternoon'); assert.equal(d.pickup.time, '14:00');
});

test('agents never mix one day\u2019s times with another\u2019s: weekday evenings and Saturday mornings is not Saturday evenings', () => {
  const m = fresh();
  m.setPrefs('you', { slots: ['Weekday evening', 'Saturday morning'] }); m.setPrefs('priya', { slots: ['Weekday morning', 'Saturday evening'] });
  const d = bikeDeal(m, { demo: false });
  assert.equal(d.pickup.state, 'needs_buyer', 'nothing is agreed for them');
  assert.deepEqual(d.pickup.options, ['Weekday evening', 'Saturday morning']);
});

test('saved before: ticked times and a chosen door stay, no choice becomes public, and deals in progress carry on', () => {
  const s = seed(); s.people.you.place = 'door';
  const m = new Market(s);
  assert.equal(m.prefs('you').place, 'door'); assert.deepEqual(m.prefs('you').slots, seed().people.you.slots);
  assert.equal(m.prefs('alex').place, 'meet');
  const d = bikeDeal(m);
  // As saved before the place and time had their own step: agreed with no day on it, and one still being decided.
  Object.assign(d, { state: 'confirmed', pickup: { slot: 'Saturday afternoon', place: 'Elm Road, at the seller\u2019s door', state: 'agreed' } });
  m.s.v = 2;
  const again = new Market(JSON.parse(JSON.stringify(m.s))), old = again.deal(d.id);
  assert.equal(old.pickup.place, 'Elm Road, at the seller\u2019s door'); assert.equal(old.pickup.time, undefined);
  assert.equal(again.sayPickup(old.pickup), 'Saturday afternoon, Elm Road, at the seller\u2019s door');
  Object.assign(d, { state: 'ready', yes: { seller: null, buyer: true } });
  const then = new Market(JSON.parse(JSON.stringify({ ...m.s, v: 2 }))), open = then.deal(d.id);
  assert.equal(open.pickup, undefined, 'the agents\u2019 early pickup goes');
  then.confirm(open.id, 'you', true);
  assert.equal(open.state, 'pickup'); assert.ok(open.pickup.date);
});

test('questions: the seller\u2019s agent answers from the listing, and asks its person only when the listing doesn\u2019t say', () => {
  const m = fresh();
  const l = m.createListing('you', bike);
  const d = m.s.deals.find(x => x.lid === l.id);
  m.move(d.id, 'priya', { type: 'ask', text: 'Does it come with stabilisers?' });
  assert.match(d.moves.at(-1).text, /From the listing: "Comes with stabilisers\."/);
  assert.equal(d.question, undefined);
  m.move(d.id, 'priya', { type: 'ask', text: 'Is the frame aluminium?' });
  assert.equal(d.question.text, 'Is the frame aluminium?', 'not in the listing: the seller is asked');
  assert.equal(m.publicDeal(d, 'you').question.text, 'Is the frame aluminium?');
  m.move(d.id, 'you', { type: 'answer', text: 'Steel, I think.' });
  assert.equal(d.question, null);
  assert.equal(m.publicDeal(d, 'you').question, undefined);
});

test('questions: an agent never talks about the lowest price, and a buyer\u2019s question can ride along with "get this for me"', () => {
  const m = fresh();
  assert.doesNotMatch(agents.answer({ desc: 'Lowest price S$30', cond: 'Used' }, 'What is your lowest price?'), /30/);
  const l = m.createListing('you', { ...bike, title: 'Bookcase', desc: 'Tall pine bookcase. Five shelves.', cat: 'Furniture', price: 25, floor: 18 });
  keen(m, 'alex', { listing: l.id, max: 25, ask: 'How many shelves?' });
  const d = m.s.deals.find(x => x.lid === l.id);
  assert.deepEqual(d.moves.map(x => x.type), ['ask', 'answer', 'ask', 'answer', 'ask', 'offer'], 'condition, then Alex\u2019s question, then what the agent wants to know, then the price');
  assert.match(d.moves[1].text, /Condition: Lightly used/);
  assert.match(d.moves[3].text, /Five shelves/);
});

// ---------- bundles, holds and swaps ----------
const lamp = { title: 'Brass reading lamp', desc: 'Warm light, works fine.', price: 15, floor: 10, cat: 'Home', cond: 'Used, good', circle: 4 };
const desk = { title: 'Small white desk', desc: 'Compact desk, one drawer.', price: 30, floor: 22, cat: 'Furniture', cond: 'Used, good', circle: 4 };

test('bundle: "both for S$X" opens one deal for both items, haggled on the totals, and both sell together', () => {
  const m = fresh();
  const dk = m.createListing('you', desk), lp = m.createListing('you', lamp);
  keen(m, 'alex', { listing: dk.id, max: 28 });
  const first = m.s.deals.find(d => d.lid === dk.id && m.watch(d.wid).buyer === 'alex');
  const b = m.bundle(first.id, 'alex', { listing: lp.id, max: 12 });
  assert.equal(first.state, 'withdrawn');
  assert.equal(first.why, 'bundled');
  assert.deepEqual(b.extra, [lp.id]);
  assert.equal(m.askOf(b), 45);
  assert.equal(m.floorOf(b), 32);
  assert.equal(m.maxOf(b), 40);
  assert.equal(m.s.deals.filter(x => ['talking', 'ready'].includes(x.state) && m.watch(x.wid).buyer === 'alex').length, 1, 'the old talks don\u2019t reopen next to the bundle');
  const opening = b.moves[0];
  assert.ok(opening.price < 45 && opening.price <= 40, 'Alex\u2019s agent opens on the total, within the combined budget');
  // The walls work on the totals: Robin's agent can't go under S$32, Alex's can't go over S$40.
  assert.throws(() => m.move(b.id, 'alex', { type: 'offer', price: 41 }), { code: /not_your_turn|above_max/ });
  talk(m);
  assert.equal(b.state, 'ready');
  assert.ok(b.price >= 32 && b.price <= 40);
  m.confirm(b.id, 'you', true); m.confirm(b.id, 'alex', true); meet(m, b);
  assert.equal(m.listing(dk.id).status, 'sold');
  assert.equal(m.listing(lp.id).status, 'sold');
  const pub = m.publicDeal(b, 'alex');
  assert.equal(pub.bundle.items.length, 2);
  assert.equal(pub.watch.max, 40);
});

test('bundle: only the buyer, only the same seller, and not an item someone else is haggling over', () => {
  const m = fresh();
  const dk = m.createListing('you', desk);
  keen(m, 'alex', { listing: dk.id, max: 28 });
  const d = m.s.deals.find(x => x.lid === dk.id);
  assert.throws(() => m.bundle(d.id, 'you', { listing: 1 }), { code: 'buyer_only' });
  assert.throws(() => m.bundle(d.id, 'alex', { listing: 1 }), { code: 'other_seller' }); // Grace's desk
  const lp = m.createListing('you', lamp);
  m.createWatch('grace', { listing: lp.id, max: 14 });
  assert.throws(() => m.bundle(d.id, 'alex', { listing: lp.id }), { code: 'busy' });
});

test('hold: the seller\u2019s agent agrees a short hold with a small deposit, and a long one goes to the seller', () => {
  const m = fresh();
  const l = m.createListing('you', bike);
  talk(m);
  const d = m.s.deals.find(x => x.lid === l.id);
  assert.throws(() => m.move(d.id, 'priya', { type: 'hold', days: 2 }), { code: 'not_agreed' }, 'interest alone can\u2019t tie up an item');
  m.confirm(d.id, 'you', true); meet(m, d);
  m.move(d.id, 'priya', { type: 'hold', days: 2 });
  assert.equal(d.hold.state, 'agreed', 'within Robin\u2019s 3-day hold limit: no need to ask Robin');
  assert.equal(d.hold.deposit, Math.min(10, Math.max(2, Math.round(d.price * 0.1))));
  assert.match(d.moves.findLast(x => x.type === 'hold_ok').text, /deposit/);
  m.move(d.id, 'priya', { type: 'hold', days: 6 });
  assert.equal(d.hold.state, 'asked', 'longer than Robin allows: Robin decides');
  assert.throws(() => m.move(d.id, 'priya', { type: 'hold_ok' }), { code: 'seller_only' });
  m.move(d.id, 'you', { type: 'hold_no' });
  assert.equal(d.hold, null);
  assert.throws(() => m.move(d.id, 'priya', { type: 'hold', days: 9 }), { code: 'bad_days' });
  const cheap = m.createListing('you', { ...lamp, price: 8, floor: 6, title: 'Brass doorbell' });
  const cw = keen(m, 'alex', { listing: cheap.id, max: 8 });
  talk(m);
  const c = m.s.deals.find(x => x.wid === cw.id);
  m.confirm(c.id, 'alex', true); m.confirm(c.id, 'you', true); meet(m, c);
  m.move(c.id, 'alex', { type: 'hold', days: 1 });
  assert.equal(c.hold.deposit, 0, 'no deposit on small items');
});

test('swap: the buyer offers their own item plus cash; only the seller decides, and both items sell', () => {
  const m = fresh();
  const dk = m.createListing('you', desk);
  const alexLamp = m.createListing('alex', lamp);
  const w = keen(m, 'alex', { listing: dk.id, max: 28 });
  const live = m.s.deals.find(x => x.wid === w.id);
  assert.throws(() => m.move(live.id, 'alex', { type: 'swap', listing: dk.id }), { code: 'not_yours' });
  if (live.turn !== 'buyer') m.move(live.id, 'you', { type: 'counter', price: 29 });
  m.move(live.id, 'alex', { type: 'swap', listing: alexLamp.id, price: 15 });
  assert.equal(live.swap.state, 'asked');
  assert.equal(m.agentTurn(live), null, 'no agent decides a swap');
  assert.throws(() => m.move(live.id, 'alex', { type: 'offer', price: 20 }), { code: 'swap_pending' });
  m.move(live.id, 'you', { type: 'swap_ok' });
  assert.equal(live.state, 'ready');
  assert.equal(live.price, 15);
  m.confirm(live.id, 'you', true); m.confirm(live.id, 'alex', true); meet(m, live);
  assert.equal(m.listing(dk.id).status, 'sold');
  assert.equal(m.listing(alexLamp.id).status, 'sold');
  assert.equal(m.publicDeal(live, 'you').swap.listing.title, 'Brass reading lamp');
});

test('swap: a no hands the turn back to the buyer\u2019s agent for a cash offer', () => {
  const m = fresh();
  const dk = m.createListing('you', { ...desk, compete: true });
  const mine = m.createListing('priya', { ...lamp, circle: 4 });
  const w = m.createWatch('priya', { listing: dk.id, max: 26 });
  const d = m.s.deals.find(x => x.wid === w.id);
  if (d.turn !== 'buyer') m.move(d.id, 'you', { type: 'counter', price: 29 });
  m.move(d.id, 'priya', { type: 'swap', listing: mine.id });
  m.move(d.id, 'you', { type: 'swap_no' });
  assert.equal(d.swap, null);
  assert.equal(d.turn, 'buyer');
  assert.equal(d.state, 'talking');
});

// ---------- asking people only when it's really needed ----------
test('say yes for me: off unless asked for, and only for items of S$20 or less', () => {
  const m = fresh();
  const l = m.createListing('you', { ...lamp, compete: true });
  const plain = m.createWatch('alex', { listing: l.id, max: 14 });
  talk(m);
  const d = m.s.deals.find(x => x.wid === plain.id);
  assert.equal(d.state, 'ready');
  assert.deepEqual(d.yes, { seller: null, buyer: null }, 'by default nobody\u2019s agent says yes for them');
  assert.throws(() => m.createWatch('alex', { listing: m.createListing('you', desk).id, max: 28, auto_yes: true }), { code: 'auto_yes_too_high' });
  assert.throws(() => m.createListing('you', { ...bike, auto_yes: 35 }), { code: 'auto_yes_too_high' });

  const m2 = fresh();
  const l2 = m2.createListing('you', { ...lamp, compete: true });
  const w2 = m2.createWatch('alex', { listing: l2.id, max: 14, auto_yes: true });
  talk(m2);
  const d2 = m2.s.deals.find(x => x.wid === w2.id);
  assert.equal(d2.yes.buyer, true, 'Alex asked for it, so the offer is made for Alex');
  assert.equal(d2.yes.seller, null, 'Robin still decides');
  assert.deepEqual(m2.publicDeal(d2, 'alex').auto_yes, { buyer: true });
  m2.updateWatch('alex', w2.id, { max: 30 });
  assert.equal(w2.autoYes, false, 'a top price over S$20 switches it off');
});

test('say yes for me: a seller\u2019s auto yes on a cheap item works at or above their chosen price; a swap needs the seller\u2019s own tap', () => {
  const m = fresh();
  const cheap = { ...lamp, title: 'Kids bike bell', cat: 'Bikes', auto_yes: 11 }; // Priya's agent watches for kids bike things
  const l = m.createListing('you', cheap);
  talk(m);
  const d = m.s.deals.find(x => x.lid === l.id);
  assert.ok(d.price >= 11);
  assert.equal(d.state, 'pickup', 'Priya is a demo resident, and Robin\u2019s agent said yes to the price for Robin');
  assert.deepEqual(m.pickupWaits(d), ['seller'], 'but never to a place and time');
  assert.equal(m.createListing('you', { ...lamp, auto_yes: 5 }).autoYes, 10, 'never below the lowest price');
  const sw = m.createListing('you', { ...lamp, title: 'Swap lamp', auto_yes: 10, compete: true });
  m.updateListing('you', sw.id, { price: 25 });
  assert.equal(sw.autoYes, null, 'a price over S$20 switches it off');
  m.updateListing('you', sw.id, { price: 15, auto_yes: 10 });
  const mine = m.createListing('alex', { ...lamp, title: 'Wool rug' });
  const w = m.createWatch('alex', { listing: sw.id, max: 9 });
  const sd = m.s.deals.find(x => x.wid === w.id);
  if (sd.turn !== 'buyer') m.move(sd.id, 'you', { type: 'counter', price: 14 });
  m.move(sd.id, 'alex', { type: 'swap', listing: mine.id, price: 0 });
  m.move(sd.id, 'you', { type: 'swap_ok' });
  assert.equal(sd.yes.seller, true, 'Robin\u2019s own Accept swap tap is Robin\u2019s yes, not the auto yes');
  assert.equal(sd.autoYes?.seller, undefined);
});
