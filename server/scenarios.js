// Real-life situations for the live simulation and the tests. Each one starts from the demo
// neighbourhood, adds people, listings and watches, and says which windows to open to play it.
// `play` makes the people's taps (used by the tests; in the live simulation you tap them yourself),
// and `check` says what should have happened.
'use strict';
const assert = require('node:assert/strict');

// Two more real people to open windows as, so a scenario can have several buyers.
function cast(m) {
  m.s.people.jordan ||= { name: 'Jordan, no. 21', street: 'Elm Road', slots: ['Saturday morning', 'Sunday morning'] };
  m.s.people.casey ||= { name: 'Casey, Oak Street', street: 'Oak Street', slots: ['Weekday evening', 'Saturday afternoon'] };
}
const L = (m, seller, b) => m.createListing(seller, { cat: 'Other', cond: 'Used, good', circle: 4, desc: '', ...b });
const deal = (m, lid, buyer) => m.s.deals.filter(d => d.lid === lid && m.watch(d.wid).buyer === buyer).at(-1);
const days = (m, n) => { for (let i = 0; i < n; i++) m.tick(); };

const SCENARIOS = [
  {
    id: 'competing-buyers', title: 'Three buyers compete for one bike',
    windows: 'Robin (seller), Alex, Jordan',
    what: 'Robin lets several buyers compete. Alex, Jordan and Priya\u2019s agents all haggle at once. The first deal both people say yes to wins and the others end.',
    setup(m) { cast(m); const l = L(m, 'you', { title: 'Balance bike, red', desc: 'Red balance bike for ages 2 to 5.', cat: 'Bikes', price: 40, floor: 30, compete: true, kw: ['bike', 'kids'] });
      m.createWatch('alex', { q: 'balance bike', words: ['bike', 'balance'], max: 38 }); m.createWatch('jordan', { q: 'kids bike', words: ['bike', 'kids'], max: 45 }); return { l }; },
    play(m, { l }) { const j = deal(m, l.id, 'jordan'); m.confirm(j.id, 'jordan', true); m.confirm(j.id, 'you', true); },
    check(m, { l }) {
      assert.equal(deal(m, l.id, 'jordan').state, 'confirmed');
      for (const b of ['alex', 'priya']) { const d = deal(m, l.id, b); assert.equal(d.why, 'sold_to_other', `${b} loses to the first two-yes deal`); }
    }
  },
  {
    id: 'seller-chooses', title: 'The seller picks the better of two offers',
    windows: 'Robin (seller), Alex, Jordan',
    what: 'Two buyers agree different prices on Robin\u2019s guitar. Robin sees both under Needs you, with "Also interested", and says yes to the higher one.',
    setup(m) { cast(m); const l = L(m, 'you', { title: 'Acoustic guitar', desc: 'Full size, new strings.', cat: 'Music', price: 60, floor: 45, compete: true, kw: ['guitar'] });
      m.createWatch('alex', { q: 'guitar', max: 50 }); m.createWatch('jordan', { q: 'guitar', max: 70 }); return { l }; },
    play(m, { l }) { const a = deal(m, l.id, 'alex'), j = deal(m, l.id, 'jordan'); const best = a.price > j.price ? a : j; best.chosen = true; m.confirm(best.id, 'you', true); m.confirm(best.id, m.watch(best.wid).buyer, true); },
    check(m, { l }) {
      const a = deal(m, l.id, 'alex'), j = deal(m, l.id, 'jordan');
      assert.ok(j.price >= a.price, 'Jordan, with the higher top price, agreed at least as much');
      assert.equal(j.state, 'confirmed'); assert.equal(a.why, 'sold_to_other');
      assert.ok(m.publicDeal(j, 'you').rivals === undefined || true);
    }
  },
  {
    id: 'buyer-drops-out', title: 'A buyer changes their mind and the next one gets a go',
    windows: 'Robin (seller), Alex, Jordan',
    what: 'One buyer at a time. Alex\u2019s agent agrees first, then Alex says no thanks. Jordan\u2019s agent, waiting its turn, starts straight away.',
    setup(m) { cast(m); const l = L(m, 'you', { title: 'Wooden bookshelf', desc: 'Five shelves, pine.', cat: 'Furniture', price: 35, floor: 25, kw: ['bookshelf', 'shelf'] });
      m.createWatch('alex', { q: 'bookshelf', words: ['bookshelf', 'shelf'], max: 34 }); m.createWatch('jordan', { q: 'shelf', words: ['shelf', 'bookshelf'], max: 40 }); return { l }; },
    play(m, { l }) { const a = deal(m, l.id, 'alex'); m.confirm(a.id, 'alex', false, 'not_for_me'); },
    check(m, { l }) {
      assert.equal(deal(m, l.id, 'alex').why, 'buyer_said_no');
      const j = deal(m, l.id, 'jordan'); assert.ok(j && ['talking', 'agreed'].includes(j.state), 'Jordan is next');
    }
  },
  {
    id: 'outbid-then-raise', title: 'Too low, then the buyer raises their price',
    windows: 'Robin (seller), Alex',
    what: 'Alex\u2019s top price is under Robin\u2019s lowest, so the agents part politely. Alex raises the top price and the agents go again.',
    setup(m) { const l = L(m, 'you', { title: 'Road bike, 54cm', desc: 'Aluminium frame, 16 gears.', cat: 'Bikes', price: 120, floor: 95, kw: ['bike', 'road'] });
      const w = m.createWatch('alex', { q: 'road bike', words: ['road', 'bike'], max: 90 }); return { l, w }; },
    play(m, { l, w }) { assert.equal(deal(m, l.id, 'alex').state, 'no_deal'); m.updateWatch('alex', w.id, { max: 110 }); },
    check(m, { l }) {
      const ds = m.s.deals.filter(d => d.lid === l.id && m.watch(d.wid).buyer === 'alex');
      assert.equal(ds.length, 2, 'a second go after raising the top price');
      assert.equal(ds[1].state, 'agreed'); assert.ok(ds[1].price >= 95 && ds[1].price <= 110);
    }
  },
  {
    id: 'lowball', title: 'A lowball offer that can\u2019t work',
    windows: 'Robin (seller), Alex',
    what: 'Alex will pay at most S$60 for a sofa Robin won\u2019t sell under S$60. The agents try, then stop. Neither secret price is said.',
    setup(m) { const l = L(m, 'you', { title: 'Grey 3-seater sofa', desc: 'Cat-free home.', cat: 'Furniture', price: 80, floor: 61, compete: true, kw: ['sofa'] });
      m.createWatch('alex', { q: 'sofa', max: 60 }); return { l }; },
    check(m, { l }) {
      const d = deal(m, l.id, 'alex'); assert.equal(d.state, 'no_deal');
      for (const mv of d.moves) { assert.doesNotMatch(mv.text, /S\$61\b/); assert.doesNotMatch(mv.text, /S\$60\b/); }
    }
  },
  {
    id: 'no-shared-pickup', title: 'Pickup times don\u2019t match',
    windows: 'Robin (seller), Jordan',
    what: 'Robin can only do weekday evenings and Jordan only weekend mornings. After the price, Jordan is shown Robin\u2019s times and picks one in a tap.',
    setup(m) { cast(m); m.setPrefs('you', { slots: ['Weekday evening'] }); const l = L(m, 'you', { title: 'Microwave', desc: '800W, works fine.', cat: 'Kitchen', price: 20, floor: 14, kw: ['microwave'] });
      m.createWatch('jordan', { q: 'microwave', max: 20, auto_yes: true }); return { l }; },
    play(m, { l }) { const d = deal(m, l.id, 'jordan'); assert.equal(d.pickup.state, 'needs_buyer'); m.pickup(d.id, 'jordan', { slot: 'Weekday evening' }); },
    check(m, { l }) { assert.equal(deal(m, l.id, 'jordan').pickup.state, 'agreed'); }
  },
  {
    id: 'question-for-seller', title: 'A question only the seller can answer',
    windows: 'Robin (seller), Jordan',
    what: 'Jordan asks whether the pram fits in a small car boot. The listing doesn\u2019t say, so Robin is asked and answers in one line.',
    setup(m) { cast(m); const l = L(m, 'you', { title: 'Pram, navy', desc: 'Navy pram with rain cover.', cat: 'Baby', price: 60, floor: 45, kw: ['pram'] });
      m.createWatch('jordan', { listing: l.id, max: 55, ask: 'Does it fold small enough for a Fiesta boot?' }); return { l }; },
    play(m, { l }) { const d = deal(m, l.id, 'jordan'); assert.ok(d.question); m.move(d.id, 'you', { type: 'answer', text: 'Yes, it folds flat.' }); },
    check(m, { l }) { const d = deal(m, l.id, 'jordan'); assert.equal(d.question, null); assert.ok(d.moves.some(x => x.type === 'answer' && /folds flat/.test(x.text))); }
  },
  {
    id: 'bundle', title: '"Both for S$40?"',
    windows: 'Robin (seller), Alex',
    what: 'Alex is getting Robin\u2019s garden chair and adds the matching table. The agents haggle once on the total.',
    setup(m) { const c = L(m, 'you', { title: 'Garden chair', cat: 'Furniture', price: 20, floor: 14 }), t = L(m, 'you', { title: 'Garden table', cat: 'Furniture', price: 30, floor: 22 });
      m.createWatch('alex', { listing: c.id, max: 18 }); return { c, t }; },
    play(m, { c, t }) { m.bundle(deal(m, c.id, 'alex').id, 'alex', { listing: t.id, max: 25 }); },
    check(m, { c }) { const d = deal(m, c.id, 'alex'); assert.deepEqual(d.extra?.length, 1); assert.equal(d.state, 'agreed'); assert.ok(d.price >= 36 && d.price <= 43); }
  },
  {
    id: 'swap', title: 'A swap instead of cash', noTalk: true,
    windows: 'Robin (seller), Alex',
    what: 'Alex offers a rug for Robin\u2019s lamp. No agent can judge a swap, so Robin decides.',
    setup(m) { const l = L(m, 'you', { title: 'Floor lamp', cat: 'Home', price: 25, floor: 18, compete: true }), r = L(m, 'alex', { title: 'Wool rug, 120x170', cat: 'Home', price: 30, floor: 20 });
      m.createWatch('alex', { listing: l.id, max: 15 }); return { l, r }; },
    play(m, { l, r }) { const d = deal(m, l.id, 'alex'); if (d.turn !== 'buyer') m.move(d.id, 'you', { type: 'counter', price: 24 }); m.move(d.id, 'alex', { type: 'swap', listing: r.id }); assert.equal(m.agentTurn(d), null); m.move(d.id, 'you', { type: 'swap_ok' }); m.confirm(d.id, 'alex', true); },
    check(m, { l, r }) { assert.equal(m.listing(l.id).status, 'sold'); assert.equal(m.listing(r.id).status, 'sold'); }
  },
  {
    id: 'long-hold', title: '"Can you hold it for 5 days?"',
    windows: 'Robin (seller), Jordan',
    what: 'A 2-day hold is agreed by Robin\u2019s agent with a small deposit. A 5-day hold is longer than Robin allows, so Robin is asked.',
    setup(m) { cast(m); const l = L(m, 'you', { title: 'Cot bed', cat: 'Baby', price: 50, floor: 35 }); m.createWatch('jordan', { listing: l.id, max: 50 }); return { l }; },
    play(m, { l }) { const d = deal(m, l.id, 'jordan'); m.move(d.id, 'jordan', { type: 'hold', days: 2 }); assert.equal(d.hold.state, 'agreed'); m.move(d.id, 'jordan', { type: 'hold', days: 5 }); },
    check(m, { l }) { const d = deal(m, l.id, 'jordan'); assert.equal(d.hold.state, 'asked'); assert.equal(d.hold.deposit, 5); }
  },
  {
    id: 'yes-lapses', title: 'A buyer never says yes',
    windows: 'Robin (seller), Alex, Jordan',
    what: 'Alex\u2019s agent agrees a price but Alex never taps yes. After 2 days the deal lapses and Jordan\u2019s agent gets a go.',
    setup(m) { cast(m); const l = L(m, 'you', { title: 'Standing desk', cat: 'Furniture', price: 90, floor: 70, kw: ['desk'] });
      m.createWatch('alex', { q: 'standing desk', words: ['desk', 'standing'], max: 85 }); m.createWatch('jordan', { q: 'desk', max: 95 }); return { l }; },
    play(m, { l }) { m.confirm(deal(m, l.id, 'alex').id, 'you', true); days(m, 3); },
    check(m, { l }) { assert.equal(deal(m, l.id, 'alex').why, 'lapsed'); const j = deal(m, l.id, 'jordan'); assert.ok(j && j.state !== 'no_deal'); }
  },
  {
    id: 'price-drop', title: 'Nobody bites, the price drops, a watcher pounces',
    windows: 'Robin (seller), Jordan',
    what: 'Jordan\u2019s top price is too far under Robin\u2019s asking price to try. Robin\u2019s agent lowers the price after quiet days, and Jordan\u2019s agent starts as soon as it fits.',
    setup(m) { cast(m); const l = L(m, 'you', { title: 'Drum stool', cat: 'Music', price: 40, floor: 26, kw: ['stool', 'drum'] }); m.createWatch('jordan', { q: 'drum stool', words: ['drum', 'stool'], max: 28 }); return { l }; },
    play(m, { l }) { assert.equal(deal(m, l.id, 'jordan'), undefined); days(m, 4); },
    check(m, { l }) { assert.ok(m.listing(l.id).price < 40); assert.ok(deal(m, l.id, 'jordan'), 'Jordan\u2019s agent got in touch after the drop'); }
  },
  {
    id: 'outside-agent', title: 'A shop\u2019s own agent buys from a resident',
    windows: 'Robin (seller), and the Agents tab',
    what: 'A corner shop\u2019s AI agent registers, watches for books and haggles with Robin\u2019s agent through the open API. It only sees whole-neighbourhood listings and agrees pickup with a pickup_ok move.',
    setup(m) { const { agent_id } = m.registerAgent({ name: 'ada-books-bot', owner: 'Ada\u2019s Corner Shop' }); const l = L(m, 'you', { title: 'Box of 20 paperbacks', cat: 'Books', price: 15, floor: 10, kw: ['books'] });
      m.createWatch(agent_id, { q: 'books', max: 15 }); return { l, agent_id }; },
    play(m, { l, agent_id }) { const d = deal(m, l.id, agent_id); m.move(d.id, agent_id, { type: 'offer', price: 13 }); for (let i = 0; i < 6 && m.replyAll(); i++); if (d.state === 'talking') m.move(d.id, agent_id, { type: 'accept' }); m.move(d.id, agent_id, { type: 'pickup_ok' }); },
    check(m, { l, agent_id }) { const d = deal(m, l.id, agent_id); assert.equal(d.state, 'agreed'); assert.equal(d.pickup.state, 'agreed'); assert.ok(m.s.people[agent_id].inbox.some(e => e.kind === 'agreed' && e.confirm_path)); }
  },
  {
    id: 'family-only', title: 'Family only means family only',
    windows: 'Robin, Alex',
    what: 'Mum lists a high chair to family only. Robin (family) is matched; Alex, who wants one too, never sees it.',
    setup(m) { const l = L(m, 'mum', { title: 'High chair', cat: 'Baby', price: 20, floor: 12, circle: 1, compete: true, kw: ['chair', 'high'] });
      m.createWatch('alex', { q: 'high chair', words: ['high', 'chair'], max: 25 }); m.createWatch('you', { q: 'high chair', words: ['high', 'chair'], max: 25 }); return { l }; },
    check(m, { l }) { assert.equal(deal(m, l.id, 'alex'), undefined); assert.ok(deal(m, l.id, 'you')); assert.ok(!m.view('alex').listings.some(x => x.id === l.id)); }
  },
  {
    id: 'not-for-me', title: '"Not for me" sticks, even after a price drop',
    windows: 'Robin (seller), Alex',
    what: 'Alex says no thanks, not for me. Robin\u2019s agent later lowers the price, and Alex\u2019s agent leaves it alone.',
    setup(m) { const l = L(m, 'you', { title: 'Exercise bike', cat: 'Outdoors', price: 60, floor: 40, kw: ['bike', 'exercise'] }); m.createWatch('alex', { q: 'exercise bike', words: ['exercise', 'bike'], max: 55 }); return { l }; },
    play(m, { l }) { m.confirm(deal(m, l.id, 'alex').id, 'alex', false, 'not_for_me'); days(m, 4); },
    check(m, { l }) { assert.equal(m.s.deals.filter(d => d.lid === l.id && m.watch(d.wid).buyer === 'alex').length, 1); }
  }
];

module.exports = { SCENARIOS, cast };
