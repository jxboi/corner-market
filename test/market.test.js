'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Market } = require('../server/market');
const seed = require('../server/seed');

const fresh = () => new Market(seed());
const dealOn = (m, lid) => m.s.deals.find(d => d.lid === lid);

test('audience levels: family, friends, street, neighbourhood', () => {
  const m = fresh();
  assert.equal(m.level('you', 'mum'), 1);
  assert.equal(m.level('you', 'priya'), 2);
  assert.equal(m.level('you', 'tom'), 3);   // same street
  assert.equal(m.level('you', 'grace'), 4);
  const duplo = m.listing(2);               // family only
  assert.ok(m.visible(duplo, 'you'));
  assert.ok(!m.visible(duplo, 'grace'));
  assert.ok(!m.visible(duplo, 'priya'));
  const drill = m.listing(3);               // Tom's street
  assert.ok(m.visible(drill, 'you'));
  assert.ok(m.visible(drill, 'alex'));
  assert.ok(!m.visible(drill, 'grace'));
});

test('a whole-neighbourhood listing reaches neighbours outside family, friends and street', () => {
  const m = fresh();
  // Grace lives on Ash Lane and has no family or friend link to Robin, who lives on Elm Road.
  assert.equal(m.level('you', 'grace'), 4);
  const l = m.createListing('you', { title: 'Big box of Lego, City sets', price: 20, floor: 15, cat: 'Toys', circle: 4 });
  // Grace can see it, find it by search and gets it in Grace's own view...
  assert.ok(m.visible(l, 'grace'));
  assert.ok(m.search('grace', { q: 'lego' }).some(x => x.id === l.id));
  assert.ok(m.view('grace').listings.some(x => x.id === l.id));
  assert.ok(m.view('sam').listings.some(x => x.id === l.id), 'and so does Sam, also on Ash Lane');
  // ...and Grace's agent's watch for Lego or toys is matched to it straight away.
  const d = m.dealsFor(l.id)[0];
  assert.ok(d, 'deal opened');
  assert.equal(m.watch(d.wid).buyer, 'grace');
  // The same listing shared only with Robin's street does not reach Grace.
  const street = m.createListing('you', { title: 'Second box of Lego', price: 20, floor: 15, cat: 'Toys', circle: 3 });
  assert.ok(!m.visible(street, 'grace'));
  assert.ok(!m.view('grace').listings.some(x => x.id === street.id));
  assert.equal(m.dealsFor(street.id).length, 0);
});

test('a watch never matches a listing its buyer cannot see', () => {
  const m = fresh();
  m.sweep();
  // Grace watches for toys, but Mum's Duplo is family only
  assert.equal(dealOn(m, 2), undefined);
});

test('outside agents only ever count as neighbourhood', () => {
  const m = fresh();
  const { agent_id } = m.registerAgent({ name: 'Helper', owner: 'Priya' });
  m.s.circles.push({ a: 'you', b: agent_id, level: 'family' });
  assert.equal(m.level('you', agent_id), 4);
  assert.deepEqual(m.search(agent_id, {}).map(l => l.circle), [4]);
});

test('matching is event-driven: a new listing is matched straight away', () => {
  const m = fresh();
  const l = m.createListing('you', { title: 'Kids bike, blue, 20 inch', desc: 'bit of rust', price: 40, floor: 30, cat: 'Bikes', circle: 4 });
  const d = dealOn(m, l.id);
  assert.ok(d, 'deal opened');
  assert.equal(m.watch(d.wid).buyer, 'priya');
  assert.equal(d.moves[0].side, 'buyer'); // built-in buyer agent opened at once
  assert.ok(d.moves[0].price <= 35);
});

test('the market rejects a seller move below the floor and a buyer move above the max', () => {
  const m = fresh();
  const { agent_id } = m.registerAgent({ name: 'Shop bot', owner: 'Ada\u2019s shop' });
  const w = m.createWatch(agent_id, { q: 'desk', max: 26 });
  const d = dealOn(m, 1);
  assert.equal(d.wid, w.id);
  assert.throws(() => m.move(d.id, agent_id, { type: 'offer', price: 27 }), /above your top price/);
  m.move(d.id, agent_id, { type: 'offer', price: 15 });
  assert.equal(d.turn, 'seller');
  assert.throws(() => m.move(d.id, 'grace', { type: 'counter', price: 21 }), /below your lowest price/);
  assert.throws(() => m.move(d.id, 'grace', { type: 'accept' }), /below your lowest price/);
  assert.throws(() => m.move(d.id, agent_id, { type: 'offer', price: 16 }), /Wait for the other agent/);
});

test('built-in seller counters never reveal the exact floor', () => {
  const m = fresh();
  const { agent_id } = m.registerAgent({ name: 'Lowballer', owner: 'Someone' });
  m.createWatch(agent_id, { q: 'desk', max: 26 });
  const d = dealOn(m, 1);
  m.move(d.id, agent_id, { type: 'offer', price: 5 });
  m.tick(); // Grace's agent replies
  const c = d.moves.at(-1);
  assert.equal(c.side, 'seller');
  assert.ok(c.price >= 22, 'never below floor');
  assert.notEqual(c.price, 22, 'does not land exactly on the floor');
});

test('full haggle: agents agree, then both people must say yes', () => {
  const m = fresh();
  m.s.people.alex.demo = false;
  const w = m.createWatch('alex', { q: 'pine desk', max: 28 });
  const d = dealOn(m, 1);
  assert.equal(d.wid, w.id);
  for (let i = 0; i < 6 && d.state === 'talking'; i++) m.tick();
  assert.equal(d.state, 'agreed');
  assert.ok(d.price >= 22 && d.price <= 28, `price ${d.price} inside both limits`);
  assert.equal(d.yes.seller, true);   // Grace is a demo resident
  assert.equal(d.yes.buyer, null);    // Alex must tap yes
  assert.equal(m.listing(1).status, 'live');
  m.confirm(d.id, 'alex', true);
  assert.equal(d.state, 'confirmed');
  assert.equal(m.listing(1).status, 'sold');
});

test('one active deal per listing; a no frees the listing for the next buyer', () => {
  const m = fresh();
  const a = m.createWatch('alex', { q: 'desk', max: 40 });
  const b = m.createWatch('you', { q: 'desk', max: 40 });
  assert.equal(m.s.deals.filter(d => d.lid === 1).length, 1);
  const d = dealOn(m, 1);
  assert.equal(d.wid, a.id);
  // Alex's agent offered the asking price, Grace's agent accepts on the next tick
  m.tick();
  assert.equal(d.state, 'agreed');
  m.confirm(d.id, 'alex', false);
  assert.equal(d.state, 'no_deal');
  const next = m.s.deals.find(x => x.lid === 1 && x.wid === b.id);
  assert.ok(next, 'next buyer matched');
  assert.equal(next.state, 'talking');
});

test('quiet deals expire and watches cap at 3 new matches a day', () => {
  const m = fresh();
  const { agent_id } = m.registerAgent({ name: 'Slow', owner: 'Someone' });
  for (let i = 0; i < 4; i++) m.createListing('tom', { title: `Ladder ${i}`, price: 20, circle: 4, cat: 'Tools & garden' });
  // Tom's own watch can't match his own listings
  const w = m.createWatch(agent_id, { q: 'ladder', max: 30 });
  assert.equal(m.s.deals.filter(d => d.wid === w.id).length, 3);
  const d = m.s.deals.find(x => x.wid === w.id);
  m.tick(); m.tick(); m.tick();
  assert.equal(d.state, 'expired');
});

test('outside agents cannot say yes for their person, and see no names or floors', () => {
  const m = fresh();
  const { agent_id } = m.registerAgent({ name: 'Bot', owner: 'Ada' });
  m.createWatch(agent_id, { q: 'desk', max: 40 });
  const d = dealOn(m, 1);
  const pub = m.publicDeal(d, agent_id);
  assert.equal(pub.listing.floor, undefined);
  assert.equal(pub.seller.name, 'Resident');
  m.move(d.id, agent_id, { type: 'offer', price: 30 });
  m.tick();
  assert.equal(d.state, 'agreed');
  assert.ok(m.publicDeal(d, agent_id).confirm_path.startsWith('/confirm/'));
  m.confirm(d.id, { token: d.tokens.buyer }, true);
  assert.equal(d.state, 'confirmed');
});

test('view hides other people\u2019s floors and maxes', () => {
  const m = fresh();
  const v = m.view('you');
  for (const l of v.listings) if (l.seller.id !== 'you') assert.equal(l.floor, undefined);
  for (const w of v.watches) if (w.buyer !== 'you') assert.equal(w.max, undefined);
});

test('seller can let several buyers compete; first to two yeses wins', () => {
  const m = fresh();
  const a = m.createWatch('alex', { q: 'kettle', max: 15 });
  const b = m.createWatch('you', { q: 'kettle', max: 15 });
  const c = m.createWatch('sam', { q: 'kettle', max: 15 });
  const l = m.createListing('tom', { title: 'Kettle, works fine', price: 10, floor: 8, circle: 4, compete: true });
  const ds = m.dealsFor(l.id);
  assert.equal(ds.length, 3, 'three buyers talking at once');
  m.tick(); // Tom's agent accepts each asking-price offer
  const sams = ds.find(d => d.wid === c.id);
  assert.equal(sams.state, 'confirmed', 'Sam is a demo resident, both yeses at once');
  assert.equal(m.listing(l.id).status, 'sold');
  for (const d of ds) if (d !== sams) assert.equal(d.state, 'no_deal');
  assert.throws(() => m.confirm(ds.find(d => d.wid === a.id).id, 'alex', true), /no deal/);
  void b;
});

test('one buyer at a time is the default', () => {
  const m = fresh();
  m.createWatch('alex', { q: 'kettle', max: 15 });
  m.createWatch('you', { q: 'kettle', max: 15 });
  const l = m.createListing('tom', { title: 'Kettle', price: 10, circle: 4 });
  assert.equal(m.dealsFor(l.id).length, 1);
});

// ---------- fixes from the seller journey test ----------

test('a lowest price above the asking price is refused, not quietly changed', () => {
  const m = fresh();
  assert.throws(() => m.createListing('you', { title: 'Bike', price: 45, floor: 50 }), /above your asking price/);
  const l = m.createListing('you', { title: 'Bike', price: 45, floor: 30 });
  assert.throws(() => m.updateListing('you', l.id, { floor: 60 }), /above your asking price/);
  assert.throws(() => m.updateListing('you', l.id, { price: 20 }), /above your asking price/, 'dropping the price under the floor is refused too');
  assert.equal(l.price, 45);
  assert.equal(l.floor, 30, 'a refused edit changes nothing');
});

test('an agreed deal lapses if both people have not said yes in 2 days, and the item goes back on sale', () => {
  const m = fresh();
  const w = m.createWatch('alex', { q: 'pine desk', max: 40 }); // Alex is a real person, must tap yes
  const d = m.dealsFor(1)[0];
  m.tick();
  assert.equal(d.state, 'agreed');
  const pub = m.publicDeal(d, 'alex');
  assert.equal(pub.yes_by_day, d.agreedDay + 2);
  m.tick(); m.tick();
  assert.equal(d.state, 'agreed', 'still waiting on the last day');
  m.tick();
  assert.equal(d.state, 'expired');
  assert.equal(m.listing(1).status, 'live');
  assert.throws(() => m.confirm(d.id, 'alex', true), /expired/);
  void w;
});

test('a sold deal names who to arrange pickup with', () => {
  const m = fresh();
  m.createWatch('alex', { q: 'pine desk', max: 40 });
  const d = m.dealsFor(1)[0];
  m.tick();
  m.confirm(d.id, 'alex', true);
  assert.equal(d.state, 'confirmed');
  assert.equal(m.publicDeal(d, 'alex').contact, 'Grace, Ash Lane');
});

test('pausing stops talks, and relisting gives those buyers another go', () => {
  const m = fresh();
  const l = m.createListing('you', { title: 'Kids bike', price: 45, floor: 40, cat: 'Bikes', circle: 4 });
  const first = m.dealsFor(l.id)[0];
  assert.equal(m.watch(first.wid).buyer, 'priya');
  m.updateListing('you', l.id, { status: 'paused' });
  assert.equal(first.state, 'withdrawn');
  m.updateListing('you', l.id, { status: 'live' });
  const again = m.dealsFor(l.id).find(d => d !== first);
  assert.ok(again, 'Priya is matched again');
  assert.equal(again.wid, first.wid);
});

test('a buyer whose talks ended gets another go once the price drops', () => {
  const m = fresh();
  const l = m.createListing('you', { title: 'Kids bike', price: 45, floor: 45, cat: 'Bikes', circle: 4 });
  const first = m.dealsFor(l.id)[0];
  for (let i = 0; i < 4 && first.state === 'talking'; i++) m.tick();
  assert.equal(first.state, 'no_deal', 'Priya (max £35) could not reach £45');
  assert.equal(m.dealsFor(l.id).filter(d => d.wid === first.wid).length, 1, 'no second go at the same price');
  m.updateListing('you', l.id, { price: 34, floor: 30 });
  const again = m.dealsFor(l.id).filter(d => d.wid === first.wid);
  assert.equal(again.length, 2, 'matched again after the price drop');
});

test('the seller can edit a live listing; narrowing who sees it stops talks with buyers who no longer can', () => {
  const m = fresh();
  const l = m.createListing('you', { title: 'Kids bike', price: 45, floor: 40, cat: 'Bikes', circle: 4 });
  const d = m.dealsFor(l.id)[0]; // Priya, Robin's friend
  m.updateListing('you', l.id, { title: 'Kids bike, blue', desc: 'New tyres', cat: 'Bikes', compete: true });
  assert.equal(l.title, 'Kids bike, blue');
  assert.equal(l.desc, 'New tyres');
  assert.equal(l.compete, true);
  m.updateListing('you', l.id, { circle: 1 }); // family only: Priya is a friend, not family
  assert.equal(d.state, 'withdrawn');
  assert.throws(() => m.updateListing('alex', l.id, { price: 1 }), /Only the seller/);
});
