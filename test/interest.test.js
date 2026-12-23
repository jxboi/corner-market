'use strict';
// Agents show interest, people commit: Watching, Interested, Price, Place and time, Agreed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Market } = require('../server/market');
const seed = require('../server/seed');
const { meet } = require('../server/scenarios');

const fresh = () => new Market(seed());
const talk = m => { for (let i = 0; i < 20 && m.replyAll(); i++); };
const bookcase = { title: 'Oak bookcase', desc: 'Five shelves, one small scratch.', price: 50, floor: 38, cat: 'Furniture', cond: 'Used, good', circle: 4 };
const on = (m, l, who) => m.s.deals.filter(d => d.lid === l.id && m.watch(d.wid).buyer === who).at(-1);
// Robin's bookcase and Alex, whose agent watches for one, up to the ready stage. Neither is a demo resident.
function ready(over = {}) {
  const m = fresh(), l = m.createListing('you', { ...bookcase, ...over });
  m.createWatch('alex', { q: 'bookcase', max: 48 });
  const d = on(m, l, 'alex');
  m.interested(d.id, 'alex');
  talk(m);
  assert.equal(d.state, 'ready');
  return { m, l, d };
}

test('watching: a match is only told to the buyer, with no message or trace on the seller\u2019s side', () => {
  const m = fresh(), l = m.createListing('you', bookcase);
  m.createWatch('alex', { q: 'bookcase', max: 48 });
  const d = on(m, l, 'alex');
  assert.equal(d.state, 'spotted');
  m.tick(); talk(m);
  assert.equal(d.state, 'spotted', 'days pass and the agent still doesn\u2019t get in touch');
  assert.equal(d.moves.length, 0);
  assert.equal(m.view('alex').deals.length, 1);
  assert.equal(m.view('you').deals.length, 0);
  assert.throws(() => m.publicDeal(d, 'you'), { code: 'no_deal' });
  assert.ok(!l.log.some(x => /Alex/.test(x.text)));
  assert.throws(() => m.confirm(d.id, 'alex', true), { code: 'not_ready' });
  assert.throws(() => m.interested(d.id, 'grace'), { code: 'not_party' });
});

test('watching: "not for me" is quiet and sticks, and a match goes away when the item does', () => {
  const m = fresh(), l = m.createListing('you', bookcase);
  m.createWatch('alex', { q: 'bookcase', max: 48 });
  m.confirm(on(m, l, 'alex').id, 'alex', false, 'not_for_me');
  m.updateListing('you', l.id, { price: 45 });
  assert.equal(m.view('alex').deals.length, 0);
  assert.equal(m.view('you').deals.length, 0);
  assert.ok(!l.log.some(x => /Alex/.test(x.text)), 'Robin never hears about it');
  // Changing your mind from the listing itself still works.
  m.createWatch('alex', { listing: l.id, max: 45 });
  assert.equal(on(m, l, 'alex').state, 'talking');

  const m2 = fresh(), l2 = m2.createListing('you', bookcase);
  const w2 = m2.createWatch('alex', { q: 'bookcase', max: 48 });
  m2.updateListing('you', l2.id, { status: 'paused' });
  assert.equal(m2.view('alex').deals.length, 0, 'paused: no longer spotted');
  m2.updateListing('you', l2.id, { status: 'live' });
  assert.equal(on(m2, l2, 'alex').state, 'spotted', 'back again once relisted');
  m2.updateWatch('alex', w2.id, { stop: true });
  assert.equal(m2.view('alex').deals.length, 0, 'and gone when the watch stops');
});

test('interested: the agents ask about condition, then find a likely price, always subject to their people\u2019s OK', () => {
  const { m, d } = ready();
  assert.match(d.moves[0].text, /interested, but nothing is decided yet.*What condition is it in\?/);
  assert.match(d.moves[1].text, /Condition: Lightly used\. Five shelves, one small scratch\./);
  assert.match(d.moves.find(x => x.type === 'accept').text, /could work, subject to my person\u2019s OK/);
  assert.ok(!d.moves.some(x => x.type.startsWith('pickup')), 'no place or time before the price is agreed');
  for (const x of d.moves) assert.doesNotMatch(x.text, /\bdeal\b|it is\.|\bagreed\b|\bsold\b/i, x.text);
  assert.equal(m.listing(d.lid).status, 'live');
});

test('ready: nobody has said yes; the buyer offers, and it\u2019s agreed only when the seller accepts', () => {
  const { m, l, d } = ready();
  assert.deepEqual(d.yes, { seller: null, buyer: null });
  m.tick(); m.tick();
  m.confirm(d.id, 'alex', true);
  assert.equal(d.state, 'ready');
  assert.equal(l.status, 'live');
  assert.equal(m.publicDeal(d, 'you').yes_by_day, m.s.day + 2, 'Robin gets the full time to answer an offer');
  m.confirm(d.id, 'you', true);
  assert.equal(d.state, 'pickup');
  assert.equal(l.status, 'live', 'price agreed, but not sold until both confirm the place and time');
  meet(m, d);
  assert.equal(d.state, 'confirmed');
  assert.equal(l.status, 'sold');
});

test('either person can pass at any point before both say yes, even after their own offer', () => {
  const a = ready();
  a.m.confirm(a.d.id, 'alex', true);
  a.m.confirm(a.d.id, 'alex', false);
  assert.equal(a.d.why, 'buyer_said_no');
  assert.throws(() => a.m.confirm(a.d.id, 'you', true), { code: 'not_ready' });
  const m = fresh(), l = m.createListing('you', bookcase);
  m.createWatch('alex', { listing: l.id, max: 40 });
  const d = on(m, l, 'alex');
  assert.equal(d.state, 'talking');
  m.confirm(d.id, 'you', false);
  assert.equal(d.why, 'seller_said_no', 'the seller can stop during the chat too');
});

test('a person can name their own price, and the other person decides on it afresh', () => {
  const { m, d } = ready();
  assert.throws(() => m.confirm(d.id, 'you', true), { code: 'no_offer' });
  m.confirm(d.id, 'alex', true);
  m.confirm(d.id, 'you', true, undefined, 47);
  assert.deepEqual(d.yes, { seller: true, buyer: null });
  m.confirm(d.id, 'alex', true, undefined, 35);           // under Robin's S$38 lowest: Robin's call, not the market's
  assert.equal(d.state, 'ready');
  assert.equal(d.price, 35);
  assert.deepEqual(d.yes, { buyer: true, seller: null }, 'Robin\u2019s yes was for the old price');
  m.confirm(d.id, 'you', true, undefined, 42);
  assert.deepEqual(d.yes, { seller: true, buyer: null });
  m.confirm(d.id, 'alex', true);
  assert.equal(d.state, 'pickup');
  assert.equal(d.price, 42);
  assert.throws(() => ready().m.confirm(ready().d.id, 'alex', true, undefined, -1), /more than S\$0|No deal/);
});

test('a demo neighbour turns down a price under their lowest without naming it, and the likely price still stands', () => {
  const m = fresh();
  m.createWatch('alex', { listing: 1, max: 28 }); // Grace's desk: asking S$30, lowest S$22
  talk(m);
  const d = m.s.deals.at(-1), before = d.price;
  m.confirm(d.id, 'alex', true, undefined, 10);
  assert.equal(d.state, 'ready');
  assert.equal(d.price, before);
  assert.deepEqual(d.yes, { buyer: null, seller: true });
  assert.doesNotMatch(d.moves.at(-1).text, /22/);
  m.confirm(d.id, 'alex', true, undefined, 24);
  assert.equal(d.state, 'pickup');
  assert.equal(d.price, 24);
});

test('ask more: either person can ask from the ready stage, and an answer gives time to think', () => {
  const { m, d } = ready();
  m.move(d.id, 'alex', { type: 'ask', text: 'Will it fit in a lift?' });
  assert.equal(m.publicDeal(d, 'you').question.text, 'Will it fit in a lift?');
  m.move(d.id, 'you', { type: 'ask', text: 'Could you collect before Sunday?' });
  assert.equal(m.publicDeal(d, 'alex').buyer_question.text, 'Could you collect before Sunday?');
  assert.ok(d.question, 'one question doesn\u2019t replace the other');
  m.tick();
  m.move(d.id, 'alex', { type: 'answer', text: 'Yes, Saturday.' });
  assert.equal(d.buyerQuestion, null);
  assert.ok(d.question);
  m.move(d.id, 'you', { type: 'answer', text: 'It comes apart, so yes.' });
  assert.equal(d.question, null);
  assert.equal(m.publicDeal(d, 'alex').yes_by_day, m.s.day + 2);
});

test('nobody waits in line: everyone interested starts at once, and the seller picks from the offers', () => {
  const m = fresh(), l = m.createListing('you', bookcase);
  const who = ['alex', ...['Jo', 'Kim', 'Lee', 'Max'].map(name => m.addPerson({ name }).id)];
  for (const w of who) { m.createWatch(w, { q: 'bookcase', max: 48 }); m.interested(on(m, l, w).id, w); }
  assert.deepEqual(who.map(w => on(m, l, w).state), who.map(() => 'talking'));
  talk(m);
  const [a, b, c] = who.map(w => on(m, l, w));
  m.confirm(a.id, who[0], true); m.confirm(b.id, who[1], true);
  assert.equal(m.publicDeal(a, 'you').rivals.filter(r => r.buyer_said_yes).length, 1);
  assert.throws(() => m.confirm(c.id, 'you', true), { code: 'no_offer' }, 'Kim hasn\u2019t offered');
  m.confirm(b.id, 'you', true);
  assert.equal(b.state, 'pickup');
  assert.equal(m.publicDeal(a, who[0]).backup, true, 'Alex is told someone else is ahead');
  assert.equal(m.publicDeal(b, who[1]).backup, undefined);
  meet(m, b);
  for (const w of who) if (w !== who[1]) assert.equal(on(m, l, w).why, 'sold_to_other');
  assert.match(m.publicDeal(a, who[0]).end_reason.text, /went with another buyer/);
});

test('a market saved while buyers waited in line: they all start when it opens, and old settings are dropped', () => {
  const m = fresh(), l = m.createListing('you', bookcase);
  m.createWatch('alex', { q: 'bookcase', max: 48 });
  const s = JSON.parse(JSON.stringify(m.s)), old = s.listings.find(x => x.id === l.id);
  s.v = 3; old.compete = false; old.autoYes = 40;
  const w = s.deals.find(d => d.lid === l.id); w.waiting = true;
  const n = new Market(s), d = n.deal(w.id);
  assert.equal(d.state, 'talking');
  assert.equal(d.waiting, undefined);
  assert.equal(n.listing(l.id).compete, undefined);
  assert.equal(n.listing(l.id).autoYes, undefined);
  assert.equal(n.s.v, 4);
});

test('an outside agent can\u2019t commit its person: it hears once there\u2019s an offer, with the link', () => {
  const m = fresh();
  const { agent_id } = m.registerAgent({ name: 'bot', owner: 'Ada' });
  const l = m.createListing(agent_id, { ...bookcase, delegate: true });
  m.createWatch('alex', { listing: l.id, max: 48 });
  talk(m);
  const d = on(m, l, 'alex'), inbox = m.s.people[agent_id].inbox;
  assert.deepEqual(d.yes, { seller: null, buyer: null });
  m.confirm(d.id, 'alex', true);
  assert.deepEqual(inbox.filter(e => e.confirm_path).map(e => e.kind), ['offer']);
  assert.match(inbox.at(-1).text, /The buyer offers S\$\d+/);
  m.confirm(d.id, { token: d.tokens.seller }, true);
  assert.equal(d.state, 'pickup');
  assert.throws(() => m.move(d.id, agent_id, { type: 'pickup_ok' }), { code: 'person_only' }, 'nor confirm the place and time');
  const told = m.s.people[agent_id].inbox.at(-1);
  assert.ok(told.kind === 'pickup' && told.confirm_path);
  meet(m, d);
  assert.equal(d.state, 'confirmed');
});

test('a market saved by the older version opens safely: agreed becomes ready, and no agent can say yes for anyone', () => {
  const s = seed();
  s.day = 4;
  s.listings.push({ ...s.listings[0], id: 101, seller: 'you', price: 40, floor: 30, autoYes: 35, log: [] });
  s.watches.push({ ...s.watches[0], id: 102, buyer: 'alex', max: 40, autoYes: true, expires: 20 });
  s.deals.push({ id: 103, lid: 101, wid: 102, state: 'agreed', turn: 'seller', moves: [], day: 3, lastDay: 3, agreedDay: 3, price: 35, yes: { seller: null, buyer: null }, tokens: { seller: 'a', buyer: 'b' } });
  const m = new Market(s), d = m.deal(103);
  assert.equal(d.state, 'ready');
  assert.equal(m.publicDeal(d, 'you').yes_by_day, 5);
  assert.equal(m.watch(102).autoYes, undefined);
  assert.equal(m.listing(101).autoYes, undefined);
  m.confirm(103, 'alex', true); m.confirm(103, 'you', true); meet(m, d);
  assert.equal(d.state, 'confirmed');
});
