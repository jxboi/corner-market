'use strict';
// The seven problems the real-AI end-to-end run found on 22 December 2026, each with a test that fails without its fix.
// AI replies here are the ones the real model sent in that run. No network, no real key.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Market, clipPhrase } = require('../server/market');
const seed = require('../server/seed');
const { meet } = require('../server/scenarios');
const agents = require('../server/agents');
const ai = require('../server/ai');

const fresh = opts => new Market(seed(), opts);
const talk = m => { for (let i = 0; i < 20 && m.replyAll(); i++); };
const list = (m, who, title, price, floor, x = {}) => m.createListing(who, { title, desc: 'Works fine.', price, floor, cat: 'Other', cond: 'Used, good', circle: 4, fresh: false, ...x });
const go = (m, who, l, max) => { const w = m.createWatch(who, { listing: l.id, max }); return m.s.deals.find(d => d.wid === w.id); };
const outsider = (m, name) => m.registerAgent({ name, owner: 'Ada' }).agent_id;

// ---------- 1. swaps ----------
test('1. a swap with no cash is agreed by two yeses, and nobody reads "S$0"', () => {
  const m = fresh();
  const l = list(m, 'you', 'Bird table', 24, 16), mine = list(m, 'alex', 'Rose cuttings', 12, 8);
  const d = go(m, 'alex', l, 17);
  m.move(d.id, 'alex', { type: 'swap', listing: mine.id, price: 0 });
  m.move(d.id, 'you', { type: 'swap_ok' });
  assert.equal(d.state, 'ready');
  m.confirm(d.id, 'alex', true); meet(m, d);
  assert.equal(d.state, 'confirmed');
  assert.deepEqual([l.status, mine.status], ['sold', 'sold']);
  assert.doesNotMatch(JSON.stringify([l.log, mine.log]), /S\$0\b/);
  assert.match(l.log.map(x => x.text).join('\n'), /a swap for Rose cuttings\. No cash needed/);
});

// ---------- 2. bundles ----------
const bundle = opts => {
  const m = fresh(opts);
  const c = list(m, 'you', 'Garden chair', 20, 14, { desc: 'Folding chair.', cond: 'Good' }), t = list(m, 'you', 'Garden table', 30, 22, { desc: 'Folding table, one rusty leg.', cond: 'Worn' });
  const d = m.bundle(go(m, 'alex', c, 18).id, 'alex', { listing: t.id, max: 25 });
  return { m, d, l: m.effL(d), w: m.effW(d) };
};
test('2. in a bundle both agents are told it is every item for one price', () => {
  const { d, l, w } = bundle({ deferAgents: true });
  for (const side of ['buyer', 'seller']) {
    const p = ai.prompt(side, { d, l, w, name: 'Sam', scripted: { type: 'offer', price: 37 } });
    assert.match(p, /Bundle of 2 items, sold together: "Garden chair" and "Garden table"/);
    assert.match(p, /Asking price for all 2 together: S\$50/);
  }
  assert.match(ai.prompt('buyer', { d, l, w, name: 'Sam', scripted: { type: 'offer', price: 37 } }), /interested in all 2 items together: "Garden chair" and "Garden table"/);
});

test('2. a message that prices or wants only one item of a bundle is never sent', () => {
  const { d, l, w } = bundle({ deferAgents: true });
  const buyer = text => ai.checkMove({ type: 'offer', price: 37, text }, { side: 'buyer', d, l, w, scripted: { type: 'offer' } });
  for (const text of ['My person is only interested in the garden chair, not the table, so S$37 for the chair alone?', 'S$37 for the garden chair on its own could work.', 'Would S$37 for the garden chair be possible?'])
    assert.equal(buyer(text), 'text splits the bundle', text);
  for (const text of ['Would S$37 for both be possible?', 'Would S$37 work for the garden chair and garden table?', 'Would S$37 be possible?'])
    assert.equal(buyer(text), null, text);
});

test('2. a question in a bundle is answered from every item, and the buyer sees each item\u2019s condition', () => {
  const { m, d } = bundle();
  m.move(d.id, 'alex', { type: 'ask', text: 'Is anything rusty?' });
  assert.match(d.moves.at(-1).text, /rusty leg/);
  assert.deepEqual(m.publicDeal(d, 'alex').bundle.items.map(i => i.condition), ['Lightly used', 'Well used']);
});

// ---------- 3. price cuts ----------
test('3. a cut below the buyer\u2019s offer mid-chat: the seller\u2019s agent settles at the new asking price', () => {
  const m = fresh(), b = outsider(m, 'bot'), l = list(m, 'you', 'Desk fan', 50, 35);
  const d = go(m, b, l, 48);
  m.move(d.id, b, { type: 'offer', price: 42, text: 'Could S$42 work?' });
  m.updateListing('you', l.id, { price: 36, floor: 30 });
  talk(m);
  assert.equal(d.state, 'ready');
  assert.equal(d.price, 36);
  assert.match(d.moves.find(x => x.type === 'accept').text, /S\$36/);
});

test('3. a cut below the seller\u2019s own counter: the buyer accepts at the new asking price', () => {
  const m = fresh(), b = outsider(m, 'bot'), l = list(m, 'you', 'Desk fan', 50, 35);
  const d = go(m, b, l, 48);
  m.move(d.id, b, { type: 'offer', price: 36 });
  talk(m);
  assert.equal(d.moves.at(-1).price, 43);
  m.updateListing('you', l.id, { price: 38, floor: 30 });
  m.move(d.id, b, { type: 'accept' });
  assert.equal(d.price, 38);
});

test('3. a cut once ready moves the likely price down, keeps the buyer\u2019s yes and asks the seller again', () => {
  const m = fresh({ deferAgents: true }), b = outsider(m, 'bot'), l = list(m, 'you', 'Mirror', 50, 35);
  const d = go(m, b, l, 48);
  m.move(d.id, b, { type: 'offer', price: 45 });
  m.move(d.id, 'you', { type: 'accept' });
  assert.equal(d.price, 45);
  m.confirm(d.id, { token: d.tokens.buyer }, true);
  m.updateListing('you', l.id, { price: 47 });
  assert.equal(d.price, 45, 'still under the asking price, so nothing changes');
  m.updateListing('you', l.id, { price: 30, floor: 25 });
  assert.equal(d.state, 'ready');
  assert.equal(d.price, 30);
  assert.deepEqual(d.yes, { seller: null, buyer: true });
  m.confirm(d.id, 'you', true);
  assert.equal(d.state, 'pickup');
});

test('3. a cut on one item of a bundle lowers the bundle\u2019s price too', () => {
  const { m, d } = bundle();
  talk(m);
  assert.equal(d.state, 'ready');
  m.updateListing('you', d.extra[0], { price: 12, floor: 10 });
  assert.equal(d.price, 32);
});

test('3. after a cut, an AI agent is told, and can\u2019t quote a price above the new asking price', () => {
  const m = fresh({ deferAgents: true }), b = outsider(m, 'bot'), l = list(m, 'you', 'Desk fan', 50, 35);
  const d = go(m, b, l, 48);
  m.move(d.id, b, { type: 'offer', price: 42 });
  m.updateListing('you', l.id, { price: 36, floor: 30 });
  const ctx = { side: 'seller', d, l, w: m.watch(d.wid), name: 'Robin', scripted: { type: 'accept' } };
  assert.match(ai.prompt('seller', ctx), /lowered it to this/);
  assert.equal(ai.checkMove({ type: 'accept', text: 'S$42 could work.' }, ctx), 'text names a price not on the table');
  assert.equal(ai.checkMove({ type: 'accept', text: 'S$36 could work.' }, ctx), null);
});

// ---------- 4. secret limits ----------
const haggle = (over = {}) => ({ side: 'buyer', d: { moves: [{ side: 'buyer', type: 'offer', price: 50 }, { side: 'seller', type: 'counter', price: 65 }] }, l: { title: 'Grey rug', cond: 'Used', desc: 'Works fine.', price: 80, floor: 61 }, w: { max: 60 }, scripted: { type: 'offer' }, ...over });
test('4. a message that hints at a secret limit is never sent, even without the number', () => {
  const say = text => ai.checkMove({ type: 'offer', price: 59, text }, haggle());
  for (const text of ['S$59 is the most Kim could consider.', 'S$59 is the most my person can stretch to.', 'My person\u2019s floor is a little above that.', 'PB\u2019s limit sits just under that.',
    'S$59 is at the top of what PB can consider.', 'Kim\u2019s budget is tight, so S$59?', 'S$59 is as far as we can go.', 'We can\u2019t go any higher than S$59.', 'That is just above what Kim can pay. S$59?',
    'S$59 is where they could realistically go.', 'My person could go to S$59.', 'S$59 is as close as Kim can go.', 'Kim\u2019s top figure is below that. S$59?'])
    assert.equal(say(text), 'text hints at a limit', text);
  for (const text of ['Would S$59 work? That\u2019s our best offer.', 'S$65 is a bit more than we hoped. Could you do S$59?', 'Max says hello. S$59?', 'Could S$59 work? Nothing is decided until Kim can go ahead.']) assert.equal(say(text), null, text);
  for (const side of ['buyer', 'seller']) assert.match(ai.SYSTEM(side), /Don't talk about limits at all/);
});

test('4. an item can still be called what it is: a floor lamp is not a secret floor', () => {
  const ctx = haggle({ l: { title: 'Floor lamp', cond: 'Used', desc: '', price: 80, floor: 61 } });
  assert.equal(ai.checkMove({ type: 'offer', price: 59, text: 'Would S$59 work for the floor lamp?' }, ctx), null);
});

test('4. a refused AI message gets one more try with the reason, then the scripted agent steps in', async () => {
  const run = async replies => {
    const asked = [];
    const llm = { on: true, json: async (s, u) => { asked.push(u); return { type: 'offer', price: 59, text: replies[asked.length - 1] }; } };
    return { asked, plan: await ai.planMove(llm, { ...haggle(), name: 'Kim' }) };
  };
  const ok = await run(['S$59 is the most Kim could consider.', 'Would S$59 work?']);
  assert.equal(ok.plan.text, 'Would S$59 work?');
  assert.match(ok.asked[1], /was not sent: text hints at a limit/);
  const bad = await run(['S$59 is the most we have.', 'It is our limit, S$59.', 'never asked']);
  assert.equal(bad.asked.length, 2);
  assert.ok(bad.plan.rejected);
});

// ---------- 5. close deals ----------
test('5. scripted agents always meet when the top price is S$2 or more above the lowest', () => {
  for (const ask of [25, 30, 45, 60, 80]) for (let floor = Math.ceil(ask / 3); floor + 2 < ask; floor++) {
    const m = fresh(), l = list(m, 'you', 'Zzz', ask, floor), d = go(m, 'alex', l, floor + 2);
    talk(m);
    assert.equal(d.state, 'ready', `asking ${ask}, lowest ${floor}, top ${floor + 2}`);
    assert.ok(d.price >= floor && d.price <= floor + 2);
  }
});

test('5. the last try is only for near misses, so a lowball never learns how low the seller goes', () => {
  const m = fresh(), b = outsider(m, 'bot'), l = list(m, 'you', 'Dining set', 80, 61);
  const d = go(m, b, l, 75);
  for (const price of [5, 6, 8]) { if (d.state !== 'talking') break; m.move(d.id, b, { type: 'offer', price, final: true }); talk(m); }
  assert.equal(d.state, 'no_deal');
  assert.doesNotMatch(d.moves.map(x => x.text).join('\n'), /S\$6[0-4]\b/);
});

test('5. an AI agent takes a final offer its person could accept, instead of countering it away', () => {
  const l = { title: 'Table lamp', cond: 'Used', desc: '', price: 30, floor: 22 }, w = { max: 24 };
  const moves = final => [{ side: 'buyer', type: 'offer', price: 20 }, { side: 'seller', type: 'counter', price: 26 }, { side: 'buyer', type: 'offer', price: 23, final }];
  const ctx = final => ({ side: 'seller', d: { moves: moves(final) }, l, w, scripted: { type: 'accept' } });
  const counter = { type: 'counter', price: 25, text: 'Would S$25 work?' };
  assert.equal(ai.checkMove(counter, ctx(true)), 'should take their final price');
  assert.equal(ai.checkMove({ type: 'accept', text: 'S$23 could work.' }, ctx(true)), null);
  assert.equal(ai.checkMove(counter, ctx(false)), null, 'it may still haggle over an offer that isn\u2019t final');
});

test('5. an AI offer with nowhere left to go is marked final, so the replay of a lost lamp deal now lands', async () => {
  const m = fresh({ deferAgents: true }), l = list(m, 'you', 'Table lamp', 30, 22), d = go(m, 'alex', l, 24);
  const llm = { on: true, json: async (s, u) => s.includes('buying')
    ? { type: 'offer', price: u.includes('You (offer') ? 23 : 20, final: false, text: u.includes('You (offer') ? 'Would S$23 work?' : 'Would S$20 work?' }
    : { type: 'counter', price: u.includes('You (counter') ? 25 : 26, final: false, text: u.includes('You (counter') ? 'Would S$25 work?' : 'Would S$26 work?' } };
  await ai.createAgentRunner({ market: () => m, llm }).kick();
  assert.equal(d.moves.find(x => x.price === 23).final, true);
  assert.equal(d.state, 'ready');
  assert.equal(d.price, 23);
});

// ---------- 6. invented details ----------
test('6. an agent can\u2019t praise the item beyond what the listing says', async () => {
  const l = { title: 'Air fryer', cond: 'Used, good', desc: 'Basket is scratched.', price: 45, floor: 35 };
  const ctx = (moves = [], x = {}) => ({ side: 'seller', d: { moves: [{ side: 'buyer', type: 'offer', price: 38 }, ...moves] }, l: { ...l, ...x }, w: { max: 44 }, scripted: { type: 'counter' } });
  const say = (text, c = ctx()) => ai.checkMove({ type: 'counter', price: 42, text }, c);
  const no = 'text claims something the listing does not say';
  assert.equal(say('It\u2019s been well looked after. S$42?'), no);
  assert.equal(say('It plays beautifully. S$42?'), no);
  assert.equal(say('It\u2019s solid oak. S$42?', ctx([], { title: 'Oak bookcase' })), no);
  assert.equal(say('It\u2019s been well looked after. S$42?', ctx([], { desc: 'Well looked after.' })), null);
  assert.equal(say('It\u2019s been well looked after. S$42?', ctx([{ side: 'seller', type: 'answer', text: 'Yes, well looked after.' }])), null, 'the seller said so');
  assert.equal(await ai.answerQuestion({ on: true, json: async () => ({ known: true, answer: 'Yes, it is in excellent condition.' }) }, l, 'Is it OK?'), null);
});

test('6. the listing writer can\u2019t claim it works, or suggest a rider for a bike with no brakes', async () => {
  const run = async (note, drafts) => { const asked = []; const llm = { on: true, json: async (s, u) => { asked.push(u.text || u); return { price: 40, condition: 'Used', ...drafts[Math.min(asked.length, drafts.length) - 1] }; } }; return { asked, v: await ai.describe(llm, { note }) }; };
  const works = { title: 'iPhone 12', description: 'The screen is cracked, but it still powers on.' }, plain = { title: 'iPhone 12', description: 'The screen is cracked and battery health is 78%.' };
  const phone = await run('iphone 12 screen cracked battery 78%', [works, plain]);
  assert.equal(phone.v.description, plain.description);
  assert.match(phone.asked[1], /the seller never said so/);
  assert.equal((await run('iphone 12 screen cracked', [works])).v.description, 'Iphone 12 screen cracked.', 'still made up: that sentence goes, and the seller\u2019s own words are used');
  assert.equal((await run('iphone 12, works, screen cracked', [works])).asked.length, 1, 'fine when the seller said it works');

  const free = { title: 'Old sofa, free to a good home', description: 'An old sofa.' }, sold = { title: 'Old sofa', description: 'An old sofa.' };
  assert.equal((await run('old sofa', [free, sold])).v.title, 'Old sofa', 'it has a price, so it isn\u2019t free');

  const note = 'kids bike blue 20 inch, brakes dont work, rust on chain';
  const risky = { title: 'Blue kids bike', description: 'The brakes don\u2019t work, so it would suit a child who can ride with care.' }, silent = { title: 'Blue kids bike', description: 'The brakes don\u2019t work.' };
  const safe = { title: 'Blue kids bike', description: 'The brakes don\u2019t work and must be fixed before anyone rides it.' };
  assert.equal((await run(note, [risky, safe])).v.description, safe.description);
  assert.equal((await run(note, [silent, safe])).v.description, safe.description);
  assert.equal((await run(note, [risky])).v.description, 'Kids bike blue 20 inch, brakes dont work, rust on chain. The brakes must be repaired before anyone rides it.');
});

// ---------- 7. condition text and "which one?" ----------
test('7. a long condition becomes one of the five, and its detail goes to the description, cut at a natural break', async () => {
  const long = 'Used - good, with a small crack on the back left leg that does not affect it at all';
  assert.equal(clipPhrase(long, 60), 'Used - good');
  assert.equal(clipPhrase('Used - good, with a small crack on one leg', 60), 'Used - good, with a small crack on one leg');
  assert.equal(clipPhrase('one two three four', 9), 'one two');
  const v = await ai.describe({ on: true, json: async () => ({ title: 'Stool', description: 'A stool.', price: 40, condition: 'Used - good, with a small crack' }) }, { note: 'stool, small crack' });
  assert.equal(v.condition, 'Well used');
  assert.equal(v.description, 'A stool. Used - good, with a small crack.');
  const m = fresh();
  const l = list(m, 'you', 'Stool', 40, 30, { cond: long });
  assert.equal(l.cond, 'Well used');
  assert.ok(l.desc.endsWith(`${long}.`), l.desc);
});

test('7. "which leg is cracked?" goes to the seller when the listing only says one is', () => {
  const l = { title: 'Bar stool', desc: 'There is a small crack on one leg, but it is stable.', cond: 'Used', price: 45, floor: 34 };
  for (const q of ['Which leg is cracked, and can it still take an adult?', 'Where is the crack?']) assert.equal(agents.answer(l, q), null, q);
  assert.equal(agents.answer({ ...l, desc: 'Solid seat, quite wide.' }, 'How wide is the seat?'), null, 'a "how wide" needs a number');
  assert.match(agents.answer({ ...l, desc: 'The seat is 35 cm wide.' }, 'How wide is the seat?'), /35 cm/);
  assert.match(agents.answer(l, 'Is there a crack?'), /small crack/);
  assert.match(agents.answer(l, 'Where can I collect it?', { slots: ['Sunday morning'], place: 'Elm Road' }), /Pickup is usually/);
  const m = fresh(), s = list(m, 'you', 'Bar stool', 45, 34, { desc: l.desc }), d = go(m, outsider(m, 'bot'), s, 40);
  m.move(d.id, m.watch(d.wid).buyer, { type: 'ask', text: 'Which leg is cracked?' });
  assert.equal(d.question.text, 'Which leg is cracked?');
});
