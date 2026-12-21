'use strict';
// Terms beyond price: pickup time and place, and questions about the item.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Market, SLOTS, MEET_PLACE } = require('../server/market');
const seed = require('../server/seed');
const agents = require('../server/agents');

const fresh = () => new Market(seed());
const talk = m => { for (let i = 0; i < 20 && m.replyAll(); i++); };
const bike = { title: 'Kids bike', desc: 'Blue kids bike, 20 inch wheels. Bit of rust on the chain. Comes with stabilisers.', price: 40, floor: 30, cat: 'Bikes', cond: 'Used, works well', circle: 4 };

test('pickup: when both people\u2019s times overlap, the agents agree the first shared time and the seller\u2019s door', () => {
  const m = fresh();
  const l = m.createListing('you', bike); // Priya's agent watches for a kids bike
  talk(m);
  const d = m.s.deals.find(x => x.lid === l.id);
  assert.equal(d.state, 'agreed');
  assert.deepEqual(d.pickup, { slot: 'Saturday afternoon', place: 'Elm Road, at the seller\u2019s door', state: 'agreed' });
  const pk = d.moves.filter(x => x.type.startsWith('pickup'));
  assert.equal(pk.length, 2, 'the seller\u2019s agent suggests, the buyer\u2019s agent agrees');
  assert.equal(m.publicDeal(d, 'you').pickup.slot, 'Saturday afternoon');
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

test('pickup: someone who prefers to meet in public gets a public place, and bad slots are refused', () => {
  const m = fresh();
  m.setPrefs('you', { place: 'meet' });
  const l = m.createListing('you', bike);
  talk(m);
  const d = m.s.deals.find(x => x.lid === l.id);
  assert.equal(d.pickup.place, MEET_PLACE);
  assert.throws(() => m.pickup(d.id, 'priya', { slot: 'Midnight' }), { code: 'bad_slot' });
  assert.throws(() => m.setPrefs('you', { slots: [] }), { code: 'bad_slots' });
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
  assert.equal(d.state, 'agreed');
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
  assert.doesNotMatch(agents.answer({ desc: 'Lowest price £30', cond: 'Used' }, 'What is your lowest price?'), /30/);
  const l = m.createListing('you', { ...bike, title: 'Bookcase', desc: 'Tall pine bookcase. Five shelves.', cat: 'Furniture', price: 25, floor: 18 });
  m.createWatch('alex', { listing: l.id, max: 25, ask: 'How many shelves?' });
  const d = m.s.deals.find(x => x.lid === l.id);
  assert.equal(d.moves[0].type, 'ask');
  assert.equal(d.moves[1].type, 'answer');
  assert.match(d.moves[1].text, /Five shelves/);
  assert.equal(d.moves[2].type, 'offer', 'then the agent gets on with the offer');
});
