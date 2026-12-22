'use strict';
// Terms beyond price: pickup time and place, and questions about the item.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Market, SLOTS, MEET_PLACE } = require('../server/market');
const { DEFAULT_SLOTS, SLOT_HOURS, suggestTime, timeIn, sayWhen } = require('../server/pickup');
const seed = require('../server/seed');
const agents = require('../server/agents');

// A real buyer who taps "I'm interested" on whatever their agent spots.
const keen = (m, who, b) => { const w = m.createWatch(who, b); for (const d of m.s.deals.filter(x => x.wid === w.id && x.state === 'spotted')) m.interested(d.id, who); return w; };
const fresh = () => new Market(seed());
const talk = m => { for (let i = 0; i < 20 && m.replyAll(); i++); };
const bike = { title: 'Kids bike', desc: 'Blue kids bike, 20 inch wheels. Bit of rust on the chain. Comes with stabilisers.', price: 40, floor: 30, cat: 'Bikes', cond: 'Used, works well', circle: 4 };

test('pickup: when both people\u2019s times overlap, the agents agree a real time in the first shared slot, at the seller\u2019s door if both chose door', () => {
  const m = fresh();
  m.setPrefs('you', { place: 'door' }); m.setPrefs('priya', { place: 'door' });
  const l = m.createListing('you', bike); // Priya's agent watches for a kids bike
  talk(m);
  const d = m.s.deals.find(x => x.lid === l.id);
  assert.equal(d.state, 'ready');
  assert.deepEqual(d.pickup, { slot: 'Saturday afternoon', time: '14:00', place: 'Elm Road, at the seller\u2019s door', state: 'agreed' });
  const pk = d.moves.filter(x => x.type.startsWith('pickup'));
  assert.equal(pk.length, 2, 'the seller\u2019s agent suggests, the buyer\u2019s agent agrees');
  assert.match(pk[0].text, /Saturday afternoon, 2pm, Elm Road, at the seller\u2019s door\?$/);
  assert.equal(m.publicDeal(d, 'you').pickup.time, '14:00');
});

test('pickup: with no shared time, only the buyer is asked, and one tap from the seller\u2019s times settles it', () => {
  const m = fresh();
  m.setPrefs('you', { slots: ['Weekday evening'] }); // Priya can only do weekends
  const l = m.createListing('you', bike);
  talk(m);
  const d = m.s.deals.find(x => x.lid === l.id);
  assert.equal(d.pickup.state, 'needs_buyer');
  assert.deepEqual(d.pickup.options, ['Weekday evening']);
  // Priya picks one of Robin's times: Robin's agent agrees for Robin, because Robin ticked it.
  m.pickup(d.id, 'priya', { slot: 'Weekday evening' });
  assert.equal(d.pickup.state, 'agreed');
  assert.equal(d.pickup.slot, 'Weekday evening');
});

test('pickup: strangers meet in public unless both chose their door, and bad slots are refused', () => {
  const m = fresh();
  m.setPrefs('you', { place: 'door' }); // Priya never chose, so it's public
  const l = m.createListing('you', bike);
  talk(m);
  const d = m.s.deals.find(x => x.lid === l.id);
  assert.equal(d.pickup.place, MEET_PLACE);
  assert.throws(() => m.pickup(d.id, 'priya', { slot: 'Midnight' }), { code: 'bad_slot' });
  assert.throws(() => m.setPrefs('you', { slots: [] }), { code: 'bad_slots' });
  assert.throws(() => m.setPrefs('you', { place: 'moon' }), { code: 'bad_place' });
  assert.throws(() => m.pickup(d.id, 'grace', { slot: SLOTS[0] }), { code: 'not_party' });
});

test('pickup: with an outside agent, the resident\u2019s agent suggests a time and the outside agent agrees or suggests another', () => {
  const m = fresh();
  const { agent_id } = m.registerAgent({ name: 'bot', owner: 'Ada' });
  const l = m.createListing('you', { ...bike, title: 'Garden ladder', desc: 'Aluminium ladder', cat: 'Tools & garden', price: 30, floor: 20, compete: true });
  m.createWatch(agent_id, { q: 'ladder', max: 40 });
  const d = m.s.deals.find(x => x.lid === l.id && m.watch(x.wid).buyer === agent_id);
  m.move(d.id, agent_id, { type: 'offer', price: 30 });
  talk(m);
  assert.equal(d.state, 'ready');
  assert.equal(d.pickup.state, 'proposed');
  assert.equal(d.pickup.by, 'seller');
  assert.equal(d.pickup.slot, 'Saturday morning');
  assert.ok(m.s.people[agent_id].inbox.some(e => e.kind === 'pickup'), 'the outside agent is told');
  // The outside agent suggests another time Robin ticked: Robin's agent agrees for Robin.
  m.move(d.id, agent_id, { type: 'pickup', slot: 'Sunday afternoon' });
  assert.equal(d.pickup.state, 'agreed');
  assert.equal(d.pickup.slot, 'Sunday afternoon');
  // A time Robin didn't tick stays a suggestion for Robin.
  m.move(d.id, agent_id, { type: 'pickup', slot: 'Weekday evening' });
  assert.equal(d.pickup.state, 'proposed');
  m.move(d.id, 'you', { type: 'pickup_ok' });
  assert.equal(d.pickup.state, 'agreed');
});

// Robin lists a bike and Priya's agent gets to a likely price on it.
const bikeDeal = m => { const l = m.createListing('you', bike); talk(m); return m.s.deals.find(x => x.lid === l.id); };

test('pickup spot: the seller\u2019s spot comes first, then the buyer\u2019s, and one saved under "my door" is not used', () => {
  let m = fresh();
  assert.equal(m.setPrefs('priya', { spot: '  Bishan MRT,\n Exit A ' }).spot, 'Bishan MRT, Exit A');
  const d = bikeDeal(m);
  assert.equal(d.pickup.place, 'Bishan MRT, Exit A');
  assert.match(d.moves.find(x => x.type === 'pickup').text, /2pm, Bishan MRT, Exit A\?$/, 'names keep their capitals');
  m = fresh(); m.setPrefs('priya', { spot: 'Bishan MRT' }); m.setPrefs('you', { spot: 'Void deck, Block 12' });
  assert.equal(bikeDeal(m).pickup.place, 'Void deck, Block 12');
  m.setPrefs('you', { place: 'door' });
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
  const d = bikeDeal(m);
  assert.equal(d.pickup.state, 'needs_buyer', 'nothing is agreed for them');
  assert.deepEqual(d.pickup.options, ['Weekday evening', 'Saturday morning']);
});

test('saved before: ticked times and a chosen door stay, no choice becomes public, and a deal in progress keeps its place', () => {
  const s = seed(); s.people.you.place = 'door';
  const m = new Market(s);
  assert.equal(m.prefs('you').place, 'door'); assert.deepEqual(m.prefs('you').slots, seed().people.you.slots);
  assert.equal(m.prefs('alex').place, 'meet');
  const d = bikeDeal(m); d.pickup = { slot: 'Saturday afternoon', place: 'Elm Road, at the seller\u2019s door', state: 'agreed' };
  const again = new Market(JSON.parse(JSON.stringify(m.s))), old = again.deal(d.id);
  again.confirm(old.id, 'you', true); // Priya is a demo neighbour, so that settles it
  assert.equal(old.state, 'confirmed'); assert.ok(old.pickup.date);
  assert.equal(old.pickup.place, 'Elm Road, at the seller\u2019s door'); assert.equal(old.pickup.time, undefined);
});

test('an outside agent can name its own time inside the slot, and the hours are on the deal', () => {
  const m = fresh();
  const { agent_id } = m.registerAgent({ name: 'bot', owner: 'Ada' });
  const l = m.createListing('you', { ...bike, title: 'Garden ladder', desc: 'Aluminium ladder', cat: 'Tools & garden', price: 30, floor: 20, compete: true });
  m.createWatch(agent_id, { q: 'ladder', max: 40 });
  const d = m.s.deals.find(x => x.lid === l.id && m.watch(x.wid).buyer === agent_id);
  m.move(d.id, agent_id, { type: 'offer', price: 30 }); talk(m);
  assert.equal(m.publicDeal(d, agent_id).slot_hours['Sunday afternoon'], '1 to 5pm');
  assert.throws(() => m.move(d.id, agent_id, { type: 'pickup', slot: 'Sunday afternoon', time: '20:00' }), { code: 'bad_time' });
  m.move(d.id, agent_id, { type: 'pickup', slot: 'Sunday afternoon', time: '15:30' });
  assert.equal(d.pickup.state, 'agreed'); assert.equal(d.pickup.time, '15:30');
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
  m.confirm(b.id, 'you', true); m.confirm(b.id, 'alex', true);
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
  m.confirm(d.id, 'you', true);
  m.move(d.id, 'priya', { type: 'hold', days: 2 });
  assert.equal(d.hold.state, 'agreed', 'within Robin\u2019s 3-day hold limit: no need to ask Robin');
  assert.equal(d.hold.deposit, Math.min(10, Math.max(2, Math.round(d.price * 0.1))));
  assert.match(d.moves.at(-1).text, /deposit/);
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
  m.confirm(c.id, 'alex', true); m.confirm(c.id, 'you', true);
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
  m.confirm(live.id, 'you', true); m.confirm(live.id, 'alex', true);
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
  assert.equal(d.state, 'confirmed', 'Priya is a demo resident, and Robin\u2019s agent said yes for Robin');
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
