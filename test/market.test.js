'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Market } = require('../server/market');
const seed = require('../server/seed');
const { meet } = require('../server/scenarios');

// A real buyer who taps "I'm interested" on whatever their agent spots.
const tap = m => { for (const d of m.s.deals.filter(x => x.state === 'spotted' && !x.waiting)) m.interested(d.id, m.watch(d.wid).buyer); };
const keen = (m, who, b) => { const w = m.createWatch(who, b); tap(m); return w; };
const firstOffer = d => d.moves.find(x => x.type === 'offer');
const fresh = () => new Market(seed());
const dealOn = (m, lid) => m.s.deals.find(d => d.lid === lid);
// Let the built-in agents keep replying until nobody has a move left (minutes apart in real time).
const talk = m => { for (let i = 0; i < 20 && m.replyAll(); i++); };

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

test('full haggle: agents find a likely price, then both people must say yes', () => {
  const m = fresh();
  m.s.people.alex.demo = false;
  const w = keen(m, 'alex', { q: 'pine desk', max: 28 });
  const d = dealOn(m, 1);
  assert.equal(d.wid, w.id);
  for (let i = 0; i < 6 && d.state === 'talking'; i++) m.tick();
  assert.equal(d.state, 'ready');
  assert.ok(d.price >= 22 && d.price <= 28, `price ${d.price} inside both limits`);
  assert.equal(d.yes.seller, true);   // Grace is a demo resident
  assert.equal(d.yes.buyer, null);    // Alex must tap yes
  assert.equal(m.listing(1).status, 'live');
  m.confirm(d.id, 'alex', true); meet(m, d);
  assert.equal(d.state, 'confirmed');
  assert.equal(m.listing(1).status, 'sold');
});

test('one active deal per listing; a no frees the listing for the next buyer', () => {
  const m = fresh();
  const a = keen(m, 'alex', { q: 'desk', max: 40 });
  const b = keen(m, 'you', { q: 'desk', max: 40 });
  assert.equal(m.s.deals.filter(d => d.lid === 1 && d.state === 'talking').length, 1);
  assert.equal(m.publicDeal(m.s.deals.find(d => d.wid === b.id), 'you').waiting, true, 'the second buyer is next in line');
  const d = dealOn(m, 1);
  assert.equal(d.wid, a.id);
  // The agents haggle and agree within budget
  talk(m);
  assert.equal(d.state, 'ready');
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
  // Tom's own watch can't match Tom's own listings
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
  assert.equal(d.state, 'ready');
  assert.ok(m.publicDeal(d, agent_id).confirm_path.startsWith('/confirm/'));
  m.confirm(d.id, { token: d.tokens.buyer }, true); meet(m, d);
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
  const a = keen(m, 'alex', { q: 'kettle', max: 15 });
  const b = keen(m, 'you', { q: 'kettle', max: 15 });
  const c = m.createWatch('sam', { q: 'kettle', max: 15 });
  const l = m.createListing('tom', { title: 'Kettle, works fine', price: 10, floor: 8, circle: 4, compete: true });
  tap(m);
  const ds = m.dealsFor(l.id);
  assert.equal(ds.length, 3, 'three buyers talking at once');
  talk(m); // the agents haggle; all three agree within budget
  const sams = ds.find(d => d.wid === c.id);
  assert.equal(sams.state, 'confirmed', 'Sam is a demo resident, both yeses at once');
  assert.equal(m.listing(l.id).status, 'sold');
  for (const d of ds) if (d !== sams) assert.equal(d.state, 'no_deal');
  assert.throws(() => m.confirm(ds.find(d => d.wid === a.id).id, 'alex', true), /no deal/);
  void b;
});

test('one buyer at a time is the default', () => {
  const m = fresh();
  keen(m, 'alex', { q: 'kettle', max: 15 });
  keen(m, 'you', { q: 'kettle', max: 15 });
  const l = m.createListing('tom', { title: 'Kettle', price: 10, circle: 4 });
  assert.deepEqual(m.dealsFor(l.id).map(d => d.state), ['spotted', 'spotted'], 'both are told');
  tap(m);
  assert.deepEqual(m.dealsFor(l.id).map(d => d.state), ['talking', 'spotted'], 'one chats, the other waits');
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
  const w = keen(m, 'alex', { q: 'pine desk', max: 40 }); // Alex is a real person, must tap yes
  const d = m.dealsFor(1)[0];
  talk(m);
  assert.equal(d.state, 'ready');
  const pub = m.publicDeal(d, 'alex');
  assert.equal(pub.yes_by_day, d.readyDay + 2);
  m.tick(); m.tick();
  assert.equal(d.state, 'ready', 'still waiting on the last day');
  m.tick();
  assert.equal(d.state, 'expired');
  assert.equal(m.listing(1).status, 'live');
  assert.throws(() => m.confirm(d.id, 'alex', true), /expired/);
  void w;
});

test('a sold deal names who to arrange pickup with', () => {
  const m = fresh();
  keen(m, 'alex', { q: 'pine desk', max: 40 });
  const d = m.dealsFor(1)[0];
  talk(m);
  m.confirm(d.id, 'alex', true); meet(m, d);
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
  assert.equal(first.state, 'no_deal', 'Priya (max S$35) could not reach S$45');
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

// ---------- fixes from the buyer journey test ----------

const { cleanQ } = require('../server/market');

test('no agent message ever reveals the seller\u2019s lowest price or the buyer\u2019s top price', () => {
  // Many price, floor and budget combinations, haggled out by the built-in agents.
  let seed = 7; const rnd = n => { seed = (seed * 16807) % 2147483647; return seed % n; };
  let deals = 0, agreedInBudget = 0;
  for (let i = 0; i < 400; i++) {
    const m = fresh();
    const price = 6 + rnd(120), floor = Math.max(1, price - rnd(Math.ceil(price * 0.6))), max = Math.max(1, Math.round(price * (0.6 + rnd(70) / 100)));
    const w = keen(m, 'alex', { q: `garden bench, up to S$${max}`, max });
    const l = m.createListing('tom', { title: 'Garden bench', price, floor, circle: 4 });
    tap(m);
    talk(m);
    for (const d of m.dealsFor(l.id)) {
      deals++;
      if (max >= price) { assert.ok(['ready', 'confirmed'].includes(d.state), `in budget always finds a likely price (${price}/${floor}/${max})`); agreedInBudget++; }
      let last = { seller: price, buyer: null };
      for (const mv of d.moves) {
        const other = mv.side === 'seller' ? 'buyer' : 'seller';
        const allowed = new Set([mv.price, last[other]].filter(x => x != null).map(x => 'S$' + x));
        for (const amt of mv.text.match(/S\$\d+/g) || []) assert.ok(allowed.has(amt), `${mv.side} said "${mv.text}" (${price}/${floor}/${max})`);
        if (mv.side === 'seller' && mv.type !== 'accept' && floor < price) assert.notEqual(mv.price, floor, `seller named the floor (${price}/${floor}/${max})`);
        if (mv.side === 'buyer' && mv.type !== 'accept') assert.notEqual(mv.price, max, `buyer named the top price (${price}/${floor}/${max})`);
        assert.ok(!/up to|garden bench, /i.test(mv.text), 'the buyer\u2019s own words are never quoted');
        if (mv.price != null) last[mv.side] = mv.price;
      }
    }
    void w;
  }
  assert.ok(deals > 300 && agreedInBudget > 50, `${deals} deals, ${agreedInBudget} in budget`);
});

test('what a buyer typed is shown to others without the price', () => {
  assert.equal(cleanQ('kids bike, up to S$44'), 'kids bike');
  assert.equal(cleanQ('a desk for my daughter, under S$40'), 'a desk for my daughter');
  assert.equal(cleanQ('sofa under 100'), 'sofa');
  const m = fresh();
  keen(m, 'alex', { q: 'kids bike, up to S$44', max: 44 });
  const l = m.createListing('you', { title: 'Kids bike', price: 45, floor: 38, cat: 'Bikes', circle: 4 });
  const d = m.dealsFor(l.id).find(x => m.watch(x.wid).buyer === 'alex') || m.dealsFor(l.id)[0];
  assert.ok(!JSON.stringify(m.view('you')).includes('S$44'), 'not in the seller\u2019s view');
  assert.ok(!JSON.stringify(m.view('grace').watches).includes('S$'), 'not in the neighbours\u2019 list');
  void d;
});

test('money in what a buyer typed is caught however they write dollars', () => {
  for (const q of ['kids bike, up to S$44', 'kids bike under $44', 'kids bike max 44 dollars', 'kids bike, SGD 44', 'kids bike 44 SGD', 'kids bike (S$44)', 'kids bike under S$1,200', 'kids bike, up to \u00a344'])
    assert.equal(cleanQ(q), 'kids bike', q);
  assert.equal(cleanQ('bike for a 6 year old, 20 inch'), 'bike for a 6 year old, 20 inch', 'other numbers stay');
});

test('listings say their prices are in Singapore dollars', () => {
  const m = fresh();
  assert.ok(m.view('alex').listings.every(l => l.currency === 'SGD'));
});

test('the buyer\u2019s agent starts below the asking price and only mentions other buyers when there are some', () => {
  const m = fresh();
  keen(m, 'alex', { q: 'desk', max: 40 });
  const d = dealOn(m, 1);
  assert.equal(firstOffer(d).price, Math.round(30 * 0.85));
  m.replyAll();
  assert.ok(!/Another buyer/i.test(d.moves.at(-1).text), 'nobody else is talking');
  const k = m.createListing('tom', { title: 'Kettle', price: 20, floor: 12, circle: 4, compete: true });
  keen(m, 'alex', { q: 'kettle', max: 30 });
  keen(m, 'you', { q: 'kettle', max: 30 });
  m.replyAll();
  assert.ok(m.dealsFor(k.id).some(x => x.moves.some(y => /Another buyer is interested/.test(y.text))));
});

test('every ended deal says why, in each side\u2019s words', () => {
  const m = fresh();
  // Lost to another buyer: the first buyer to agree everything with the seller wins.
  const l = m.createListing('you', { title: 'Lego box', price: 30, floor: 22, cat: 'Toys', circle: 4, compete: true });
  keen(m, 'alex', { q: 'lego', max: 30 });
  talk(m);
  const alexD = m.dealsFor(l.id).find(d => m.watch(d.wid).buyer === 'alex');
  const graceD = m.dealsFor(l.id).find(d => m.watch(d.wid).buyer === 'grace');
  m.confirm(alexD.id, 'alex', true);
  m.confirm(graceD.id, 'you', true); meet(m, graceD);
  assert.equal(alexD.state, 'no_deal');
  assert.match(m.publicDeal(alexD, 'alex').end_reason.text, /Robin, no\. 7 went with another buyer/);
  // The seller's agent couldn't come down far enough.
  keen(m, 'alex', { q: 'cordless drill', max: 34 });
  talk(m);
  const drill = m.dealsFor(3).at(-1);
  assert.equal(drill.state, 'no_deal');
  const buyerSees = m.publicDeal(drill, 'alex').end_reason.text, sellerSees = m.publicDeal(drill, 'tom').end_reason.text;
  assert.match(buyerSees, /couldn't come down/);
  assert.ok(!buyerSees.includes('S$35'), 'the buyer never learns the floor');
  assert.match(sellerSees, /below your lowest price \(S\$35\)/);
});

test('"No thanks, not for me" sticks; "too expensive" tries again after a price drop', () => {
  const m = fresh();
  const a = keen(m, 'alex', { q: 'cordless drill', max: 45 });
  talk(m);
  const d1 = m.dealsFor(3)[0];
  m.confirm(d1.id, 'alex', false, 'not_for_me');
  keen(m, 'alex', { q: 'drill', max: 45 }); // a second watch for the same thing
  m.updateListing('tom', 3, { price: 40 });
  assert.equal(m.dealsFor(3).length, 1, 'not matched again, by either watch');
  assert.match(m.publicDeal(d1, 'alex').end_reason.text, /won.t bring this one up again/);

  const m2 = fresh();
  keen(m2, 'alex', { q: 'cordless drill', max: 45 });
  talk(m2);
  m2.confirm(m2.dealsFor(3)[0].id, 'alex', false, 'too_expensive');
  m2.updateListing('tom', 3, { title: 'Bosch cordless drill, two batteries' });
  assert.equal(m2.dealsFor(3).length, 1, 'an edit at the same price is no new go');
  m2.updateListing('tom', 3, { price: 40 });
  assert.equal(m2.dealsFor(3).length, 2, 'cheaper, another go');
  void a;
});

test('one deal per buyer per listing, even with two similar watches', () => {
  const m = fresh();
  keen(m, 'alex', { q: 'cordless drill', max: 34 });
  keen(m, 'alex', { q: 'drill', max: 45 });
  assert.equal(m.dealsFor(3).filter(d => ['talking', 'ready'].includes(d.state)).length, 1);
});

test('a buyer can raise a watch\u2019s top price, or stop it', () => {
  const m = fresh();
  const w = keen(m, 'alex', { q: 'cordless drill', max: 34 });
  talk(m);
  assert.equal(m.dealsFor(3)[0].state, 'no_deal');
  m.updateWatch('alex', w.id, { max: 45 });
  const again = m.dealsFor(3)[1];
  assert.ok(again, 'raising the top price gives another go');
  m.updateWatch('alex', w.id, { stop: true });
  assert.equal(w.done, true);
  assert.equal(again.state, 'withdrawn');
  assert.equal(m.publicDeal(again, 'alex').end_reason.text, 'You stopped watching for this.');
  assert.throws(() => m.updateWatch('grace', w.id, { max: 50 }), /Only the buyer/);
});

test('"get this for me" pins a watch to one listing, and waits its turn', () => {
  const m = fresh();
  const l = m.createListing('you', { title: 'Kids bike', price: 45, floor: 38, cat: 'Bikes', circle: 4 });
  assert.equal(m.dealsFor(l.id).length, 1, 'Priya\u2019s agent got there first');
  const w = keen(m, 'alex', { listing: l.id, max: 44 });
  assert.equal(w.q, 'Kids bike');
  assert.equal(m.dealsFor(l.id).length, 1, 'waiting behind Priya');
  talk(m);
  const mine = m.dealsFor(l.id).find(d => d.wid === w.id);
  assert.ok(mine, 'Alex\u2019s agent got its turn once Priya\u2019s talks ended');
  assert.ok(!m.s.deals.some(d => d.wid === w.id && d.lid !== l.id), 'pinned: no other listings');
  assert.throws(() => keen(m, 'you', { listing: l.id, max: 10 }), /your own listing/);
});

test('items too far over budget are offered as a hint, not haggled', () => {
  const m = fresh();
  const w = keen(m, 'alex', { q: 'cordless drill', max: 20 });
  assert.equal(m.dealsFor(3).length, 0);
  assert.deepEqual(m.nearMisses(w).map(l => l.id), [3]);
});

test('competing buyers are told so, and the seller sees every offer', () => {
  const m = fresh();
  const l = m.createListing('you', { title: 'Lego box', price: 30, floor: 22, cat: 'Toys', circle: 4, compete: true });
  keen(m, 'alex', { q: 'lego', max: 30 });
  talk(m);
  const alexD = m.dealsFor(l.id).find(d => m.watch(d.wid).buyer === 'alex');
  const pub = m.publicDeal(alexD, 'alex');
  assert.equal(pub.compete, true);
  assert.equal(pub.others_talking, 1);
  assert.equal(pub.rivals, undefined, 'buyers don\u2019t see each other');
  const sellerView = m.publicDeal(alexD, 'you');
  assert.equal(sellerView.rivals.length, 1);
  assert.equal(sellerView.rivals[0].buyer, 'Grace, Ash Lane');
  assert.equal(sellerView.rivals[0].buyer_said_yes, true);
});

test('once the price is agreed the two people can message, and mark it collected after the pickup is confirmed', () => {
  const m = fresh();
  keen(m, 'alex', { q: 'pine desk', max: 40 });
  const d = m.dealsFor(1)[0];
  talk(m);
  assert.throws(() => m.say(d.id, 'alex', 'hi'), /once you\u2019ve both said yes to the price/);
  m.confirm(d.id, 'alex', true);
  m.say(d.id, 'alex', 'Hello!');
  assert.throws(() => m.collected(d.id, 'alex'), { code: 'not_confirmed' });
  meet(m, d);
  const pub = m.publicDeal(d, 'alex');
  assert.equal(pub.contact, 'Grace, Ash Lane');
  assert.equal(pub.contact_street, 'Ash Lane');
  m.say(d.id, 'alex', 'Saturday morning OK?');
  m.say(d.id, 'grace', 'Yes, any time after 10.');
  assert.deepEqual(m.publicDeal(d, 'grace').chat.filter(c => !c.event).map(c => c.side), ['buyer', 'buyer', 'seller']);
  assert.throws(() => m.say(d.id, 'tom', 'me too'), /not part of this deal/);
  m.collected(d.id, 'alex');
  assert.equal(m.publicDeal(d, 'grace').collected, true);
});

test('a side that has used all its offers can still accept or walk away', () => {
  const m = fresh();
  const s = m.registerAgent({ name: 'shop-bot', owner: 'Ada\u2019s shop' }).agent_id;
  const b = m.registerAgent({ name: 'buy-bot', owner: 'Kim' }).agent_id;
  const l = m.createListing(s, { title: 'Oak bookcase', description: 'Five shelves.', price: 60, floor: 30, category: 'Furniture', condition: 'Used' });
  m.createWatch(b, { q: 'oak bookcase', max: 55 });
  const d = dealOn(m, l.id);
  for (let i = 0; i < 6; i++) {
    m.move(d.id, b, { type: 'offer', price: 31 + i });
    m.move(d.id, s, { type: 'counter', price: 58 - i });
  }
  assert.throws(() => m.move(d.id, b, { type: 'offer', price: 40 }), { code: 'too_many_moves' });
  m.move(d.id, b, { type: 'accept' });
  assert.equal(d.state, 'ready');
  assert.equal(d.price, 53);
});

test('the seller\u2019s agent doesn\u2019t repeat the same counter: it says it\u2019s final, then ends the talks', () => {
  const m = fresh();
  const b = m.registerAgent({ name: 'lowball-bot', owner: 'Dave' }).agent_id;
  m.createWatch(b, { q: 'pine desk', max: 40 });   // Grace's pine desk: asking S$30, lowest S$22
  const d = dealOn(m, 1);
  for (const p of [8, 10, 12, 14, 16, 18]) {
    if (d.state !== 'talking') break;
    m.move(d.id, b, { type: 'offer', price: p });
    talk(m);
  }
  const counters = d.moves.filter(x => x.side === 'seller' && x.type === 'counter');
  const prices = counters.map(x => x.price);
  assert.ok(prices.length <= 2, `seller countered ${prices.join(', ')}`);
  assert.ok(counters.at(-1).final, 'the repeated price is marked final');
  assert.equal(d.state, 'no_deal');
  assert.equal(d.why, 'seller_agent_declined');
  assert.ok(!d.moves.some(x => x.side === 'seller' && /\b22\b/.test(x.text)), 'never names the lowest price');
});

// Robin's bike as an older version saved it: agreed at S$35 with Priya, then ended with no reason kept.
function oldBikeDeal(end) {
  const s = seed();
  s.day = 9;
  s.listings.push({ ...s.listings[0], id: 101, seller: 'you', title: 'Kids bike, blue', price: 40, floor: 30, circle: 4, kw: ['bike'], log: [] });
  s.deals.push({
    id: 102, lid: 101, wid: 11, turn: 'seller', day: 1, lastDay: 1, tokens: null, endPrice: 40,
    moves: [
      { side: 'buyer', type: 'offer', price: 32, text: 'We can do £32.', final: false, day: 1 },
      { side: 'seller', type: 'counter', price: 36, text: 'Could you meet in the middle at £36?', final: false, day: 1 },
      { side: 'buyer', type: 'offer', price: 35, text: '£35 is the most we can do.', final: true, day: 1 },
      { side: 'seller', type: 'accept', price: 35, text: 'Fair enough, £35 it is.', final: false, day: 1 }
    ],
    price: 35, agreedDay: 1, yes: { seller: null, buyer: true }, ...end
  });
  return new Market(s).publicDeal(s.deals[0], 'you').end_reason;
}

test('an agreed deal saved without an end reason still says it was agreed and why it ended', () => {
  const r = oldBikeDeal({ state: 'expired' });
  assert.equal(r?.code, 'lapsed');
  assert.equal(r.text, "The agents got to S$35, but you didn't say yes within 2 days, so it lapsed.");
  assert.equal(oldBikeDeal({ state: 'no_deal' }).code, 'sold_to_other');
  assert.equal(oldBikeDeal({ state: 'withdrawn' }).code, 'stopped');
  assert.equal(oldBikeDeal({ state: 'no_deal', yes: { seller: false, buyer: true } }).code, 'seller_said_no');
  const talks = { price: null, agreedDay: undefined, yes: null };
  assert.equal(oldBikeDeal({ ...talks, state: 'expired' }).code, 'quiet');
  assert.equal(oldBikeDeal({ ...talks, state: 'no_deal', moves: [{ side: 'buyer', type: 'decline', price: null, text: 'No.', day: 1 }] }).code, 'buyer_agent_declined');
  assert.equal(oldBikeDeal({ state: 'agreed' }), undefined, 'a deal still open has no end reason');
});

// ---------- condition is one of five ----------
test('condition: anything typed becomes the nearest of the five, never better than the words, and detail is kept', () => {
  const { toCondition } = require('../server/market');
  const cases = {
    'Brand new': ['Brand new', ''], 'well used': ['Well used', ''], 'Used, good': ['Lightly used', ''], Good: ['Lightly used', ''], Used: ['Well used', ''], '': ['Well used', ''],
    New: ['Brand new', ''], 'As new': ['Like new', ''], 'Nearly new': ['Like new', ''], 'Read once': ['Like new', 'Read once'], 'Not brand new': ['Well used', 'Not brand new'],
    'Complete, played with': ['Well used', 'Complete, played with'], 'Used a few times': ['Lightly used', 'Used a few times'], 'Good, light wear': ['Lightly used', ''],
    'Good, but the handle is broken': ['Heavily used', 'Good, but the handle is broken'], 'Has a fault': ['Heavily used', 'Has a fault'], 'Good, no damage': ['Lightly used', 'Good, no damage'],
    'Like new, small scratch': ['Well used', 'Like new, small scratch']
  };
  for (const [said, [cond, detail]] of Object.entries(cases)) assert.deepEqual(toCondition(said), { cond, detail }, said);
});

test('condition: creating, editing and opening an older saved market all keep to the five without losing words', () => {
  const m = new Market(seed());
  const l = m.createListing('you', { title: 'Duplo', description: 'Big tub', price: 15, condition: 'Complete, played with' });
  assert.deepEqual([l.cond, l.desc], ['Well used', 'Big tub. Complete, played with.']);
  m.updateListing('you', l.id, { description: 'Big tub.', condition: 'Like new' });
  assert.deepEqual([l.cond, l.desc], ['Like new', 'Big tub.']);
  m.updateListing('you', l.id, { price: 16 });
  assert.equal(l.cond, 'Like new', 'an edit that leaves condition out leaves it alone');

  const old = seed(), duplo = old.listings.find(x => x.id === 2);
  Object.assign(duplo, { cond: 'Complete, played with', desc: 'Washed and ready.' });
  const saved = () => old.listings.map(x => [x.cond, x.desc, x.log.length]);
  new Market(old);
  assert.deepEqual([duplo.cond, duplo.desc], ['Well used', 'Washed and ready. Complete, played with.']);
  assert.match(duplo.log.at(-1).text, /I chose "Well used" and kept "Complete, played with"/);
  assert.equal(old.listings.find(x => x.id === 1).log.length, 0, 'one that already fits is left alone');
  const once = JSON.stringify(saved());
  new Market(old);
  assert.equal(JSON.stringify(saved()), once, 'opening it again changes nothing');
});
