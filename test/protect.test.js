'use strict';
// Agents look out for their own person: the questions they ask, and the blind spots they point out.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Market } = require('../server/market');
const protect = require('../server/protect');
const ai = require('../server/ai');
const chat = require('../server/chat');
const seed = require('../server/seed');
const { meet } = require('../server/scenarios');

const fresh = o => new Market(seed(), o);
const talk = m => { for (let i = 0; i < 20 && m.replyAll(); i++); };
const on = (m, l, who) => m.s.deals.filter(d => d.lid === l.id && m.watch(d.wid).buyer === who).at(-1);
const L = (m, b = {}, who = 'you') => m.createListing(who, { title: 'Road bike', desc: 'Blue, 16 gears.', price: 60, floor: 45, cat: 'Bikes', cond: 'Used, good', compete: true, ...b });
const deal = (m, l, who = 'alex', max = l.price, more = {}) => { m.createWatch(who, { listing: l.id, max, ...more }); talk(m); return on(m, l, who); };
const ids = l => protect.questions({ desc: '', cond: 'Used', cat: '', ...l }).map(q => q.id);
const answer = (m, d, topic, text, who = 'you') => m.move(d.id, who, { type: 'answer', about: d.checks.find(c => c.id.endsWith(':' + topic) || c.id === topic).id, text });
const heads = (m, d, who) => (m.publicDeal(d, who).heads_up || []).map(h => h.text);

test('what gets asked depends on the item and the price, and never on what the listing already says', () => {
  assert.deepEqual(ids({ title: 'Kids helmet', price: 60 }), ['crash', 'straps', 'clean']);
  assert.deepEqual(ids({ title: 'iPhone 13', price: 300 }), ['works', 'account', 'battery']);
  assert.deepEqual(ids({ title: 'iPhone 13', price: 300, desc: 'Works, battery at 90%, factory reset.' }), ['proof', 'rest']);
  assert.deepEqual(ids({ title: 'Old novel', price: 5 }), ['parts'], 'a cheap thing gets one question');
  assert.deepEqual(ids({ title: 'Floor lamp', price: 20 }), ['works']);
  assert.deepEqual(ids({ title: 'Phone case', price: 20 }), ['sturdy'], 'not treated as a phone');
  assert.deepEqual(ids({ title: 'Wool rug', cond: 'Brand new', price: 30 }), ['size'], 'new things aren\u2019t worn');
});

test('faults are found as written, and "no cracks" isn\u2019t one', () => {
  assert.equal(protect.fault('Blue bike, bit of rust on the chain, 20 inch wheels.'), 'bit of rust on the chain');
  assert.equal(protect.fault('Gears need a tune-up.'), 'Gears need a tune-up');
  for (const t of ['No cracks or dents.', 'Packed dry, no holes.', 'Nothing missing.', 'Free from rust.', 'Never been broken.']) assert.equal(protect.fault(t), null, t);
});

test('answers are read carefully: only a clear yes counts as good', () => {
  const c = protect.TOPICS.works;
  for (const [t, want] of [['Yes, all working', 'good'], ['yes!', 'good'], ['Not fully', 'bad'], ['No', 'bad'], ['No problems at all', 'said'], ['Yes, but the lid is cracked', 'bad'], ['Not sure', 'unsure'], ['I don\u2019t know', 'unsure'], ['Used it last week', 'said']]) assert.equal(protect.judge(c, t), want, t);
  assert.equal(protect.judge(protect.TOPICS.size, '54cm'), 'said');
});

test('the buyer\u2019s agent asks before it talks price, and the seller answers one tap at a time', () => {
  const m = fresh(), l = L(m), d = deal(m, l);
  const first = d.moves.findIndex(x => x.check), offer = d.moves.findIndex(x => x.type === 'offer');
  assert.ok(first > 0 && first < offer, 'asked before the first offer');
  assert.match(d.moves[first].text, /safe to ride as it is/);
  assert.equal(d.state, 'ready', 'the price talk doesn\u2019t wait for the answers');
  const v = m.publicDeal(d, 'you');
  assert.deepEqual(v.checks.map(c => [c.to, c.answer]), [['seller', null], ['seller', null], ['seller', null]]);
  assert.match(heads(m, d, 'alex')[0], /^Robin hasn\u2019t answered yet: if it\u2019s safe to ride, missing parts, other faults\.$/);
  answer(m, d, 'ride', 'Yes, safe to ride');
  assert.equal(d.checks[0].flag, 'good');
  assert.throws(() => m.move(d.id, 'alex', { type: 'answer', about: d.checks[1].id, text: 'Yes' }), { code: 'no_question' }, 'a buyer can\u2019t answer for the seller');
  assert.throws(() => m.move(d.id, 'you', { type: 'answer', about: 'nope', text: 'Yes' }), { code: 'no_question' });
});

test('a tapped answer is kept: the next buyer isn\u2019t a reason to ask again, and a buyer already talking hears it too', () => {
  const m = fresh(), l = L(m), a = deal(m, l), g = deal(m, l, 'grace');
  answer(m, a, 'ride', 'Needs work first');
  assert.equal(g.checks.find(c => c.id.endsWith(':ride')).flag, 'bad', 'Grace\u2019s agent hears it as well');
  const later = m.addPerson({ name: 'Jordan' }).id;
  const j = deal(m, l, later);
  assert.doesNotMatch(j.moves.filter(x => x.type === 'ask').map(x => x.text).join(' '), /safe to ride/);
  assert.match(heads(m, j, later)[0], /whether it\u2019s safe to ride. Robin said \u201cNeeds work first\u201d/, 'but Jordan is still told');
  assert.deepEqual(m.publicListing(l, 'grace').facts, [{ question: 'Is it safe to ride as it is, brakes included?', answer: 'Needs work first', good: false }]);
  // Something typed was for one buyer: it isn't passed around.
  answer(m, a, 'parts', 'All there, call me on 9123');
  assert.doesNotMatch(JSON.stringify([m.publicListing(l, 'grace'), m.publicDeal(g, 'grace')]), /9123/);
  m.updateListing('you', l.id, { desc: 'Blue, 16 gears, new brakes.' });
  assert.equal(l.facts, undefined, 'a new description starts afresh');
});

test('bad news after an offer: the buyer\u2019s yes is taken back, so nothing sells on old information', () => {
  const m = fresh(), l = L(m), d = deal(m, l);
  m.confirm(d.id, 'alex', true);
  answer(m, d, 'parts', 'Yes, all there');
  assert.equal(d.yes.buyer, true, 'good news changes nothing');
  answer(m, d, 'ride', 'Needs work first');
  assert.equal(d.yes.buyer, null);
  m.confirm(d.id, 'you', true);
  assert.equal(d.state, 'ready', 'the seller accepting doesn\u2019t sell it');
  m.confirm(d.id, 'alex', true);
  assert.equal(d.state, 'pickup');
  meet(m, d);
  assert.equal(d.state, 'confirmed');
  const v = m.publicDeal(d, 'alex');
  assert.deepEqual(v.check_at_pickup, ['whether it\u2019s safe to ride', 'whether there are other faults']);
  assert.equal(m.publicDeal(d, 'you').check_at_pickup, undefined);
});

test('bad news after the price is agreed: the buyer hears it at once and confirms the place and time again', () => {
  const m = fresh(), l = L(m), d = deal(m, l), to = () => m.takeAlerts(0).map(b => b.to);
  m.confirm(d.id, 'alex', true); m.confirm(d.id, 'you', true);
  assert.equal(d.state, 'pickup');
  assert.deepEqual(m.publicDeal(d, 'alex').check_at_pickup, ['whether it\u2019s safe to ride', 'whether anything is missing', 'whether there are other faults'], 'what nobody answered is still worth checking');
  m.pickup(d.id, 'alex', { ok: true }); to();
  // Robin can still tell buyers something on the item itself, which is held but not sold.
  m.updateListing('you', l.id, { fact: { id: 'parts', answer: 'Yes, all there' } });
  assert.equal(d.pickup.by, 'buyer', 'good news changes nothing');
  assert.deepEqual(heads(m, d, 'alex'), []);
  m.updateListing('you', l.id, { fact: { id: 'ride', answer: 'Needs work first' } });
  assert.equal(d.pickup.state, 'suggested', 'Alex confirmed before knowing that');
  assert.deepEqual(to(), ['alex']);
  assert.deepEqual(heads(m, d, 'alex'), ['I asked whether it\u2019s safe to ride. Robin said \u201cNeeds work first\u201d.']);
  m.pickup(d.id, 'you', { ok: true });
  assert.equal(d.state, 'pickup', 'Robin confirming doesn\u2019t sell it');
  m.pickup(d.id, 'alex', { ok: true });
  assert.equal(d.state, 'confirmed');
});

test('a seller hears that an outside buyer would come to the door once a place is suggested, not before', () => {
  const m = fresh(), l = L(m), { agent_id } = m.registerAgent({ name: 'bot', owner: 'Shop' });
  m.setPrefs('you', { place: 'door' });
  m.createWatch(agent_id, { listing: l.id, max: 60, delegate: true }); talk(m);
  const d = on(m, l, agent_id);
  assert.doesNotMatch(heads(m, d, 'you').join(' '), /door/);
  m.confirm(d.id, { token: d.tokens?.buyer }, true); m.confirm(d.id, 'you', true);
  m.pickup(d.id, agent_id, { place: 'Elm Road, at the seller\u2019s door' });
  assert.match(heads(m, d, 'you').join(' '), /outside agent, and pickup is at your door/);
});

test('"make the offer for me" waits for its person when something is unanswered, wrong or listed as faulty', () => {
  const kettle = { title: 'Kettle', desc: 'Steel.', price: 14, floor: 10, cat: 'Kitchen' };
  const m = fresh(), l = L(m, kettle), d = deal(m, l, 'alex', 14, { auto_yes: true });
  assert.equal(d.yes.buyer, null);
  answer(m, d, 'works', 'Yes, all working');
  assert.equal(d.yes.buyer, true, 'a good answer lets it go ahead');
  const l2 = L(m, kettle), d2 = deal(m, l2, 'alex', 14, { auto_yes: true });
  answer(m, d2, 'works', 'Not fully');
  assert.equal(d2.yes.buyer, null);
  const l3 = L(m, { ...kettle, desc: 'Works, lid is cracked.' });
  assert.equal(deal(m, l3, 'alex', 14, { auto_yes: true }).yes.buyer, null);
  const l4 = L(m, { ...kettle, desc: 'Works fine.' });
  assert.equal(deal(m, l4, 'alex', 14, { auto_yes: true }).yes.buyer, true);
});

test('the seller\u2019s agent asks how a big thing gets home, and says when another buyer may pay more', () => {
  const m = fresh(), l = L(m, { title: 'Grey sofa', desc: 'Two seats.', cat: 'Furniture', price: 80, floor: 50 });
  const a = deal(m, l, 'alex', 62), g = deal(m, l, 'grace', 80);
  assert.ok(g.price > a.price);
  assert.match(heads(m, a, 'you').join(' '), new RegExp(`Grace may pay more: S\\$${g.price}`));
  assert.match(heads(m, a, 'you').join(' '), /Alex hasn\u2019t said yet: how they\u2019ll get it home/);
  assert.doesNotMatch(heads(m, a, 'alex').join(' '), /Grace|may pay/, 'the buyer never hears about the other buyer\u2019s price');
  answer(m, a, 'carry', 'Not yet', 'alex');
  assert.match(heads(m, a, 'you').join(' '), /I asked how they\u2019ll get it home\. Alex said \u201cNot yet\u201d/);
  assert.equal(on(m, L(m, { title: 'Table lamp', price: 80 }), 'alex'), undefined);
  assert.equal(protect.buyerQuestions([{ title: 'Table lamp' }]).length, 0);
});

test('a price far from the usual is pointed out, from the AI\u2019s range or at least three similar listings', () => {
  assert.equal(protect.priceCheck(90, { similar: [40, 40] }), null, 'two listings prove nothing');
  assert.equal(protect.priceCheck(90, { similar: [40, 45, 35] }).off, 'high');
  assert.equal(protect.priceCheck(10, { similar: [40, 45, 35] }).off, 'low');
  assert.equal(protect.priceCheck(50, { usual: { low: 40, high: 60 } }), null);
  const m = fresh();
  for (const price of [30, 32, 28]) L(m, { title: 'City bike', price, floor: price });
  const l = L(m, { price: 90, floor: 80 }), d = deal(m, l, 'alex', 90);
  assert.match(heads(m, d, 'alex').join(' '), /is on the high side: 3 similar listings here ask about S\$30/);
  // Listings this person can't see aren't used, so nothing leaks from a family list.
  const n = fresh();
  for (const price of [30, 32, 28]) L(n, { title: 'City bike', price, floor: price, circle: 1 });
  assert.doesNotMatch(heads(n, deal(n, L(n, { price: 90, floor: 80 }), 'alex', 90), 'alex').join(' '), /similar/);
});

test('neither secret price shows up in a question or a blind spot', () => {
  const m = fresh(), l = L(m, { title: 'Oak desk', cat: 'Furniture', price: 97, floor: 61 }), d = deal(m, l, 'alex', 89);
  for (const who of ['you', 'alex']) assert.doesNotMatch(JSON.stringify([m.publicDeal(d, who).checks, heads(m, d, who)]), who === 'you' ? /\b89\b/ : /\b61\b/);
});

test('questions add no extra alerts: they ride along with "Ready for you"', () => {
  const m = fresh(), l = L(m), d = deal(m, l);
  let out = Object.fromEntries(m.takeAlerts(0).map(b => [b.to, b.lines.map(x => x.text)]));
  assert.equal(out.you.filter(t => /Road bike/.test(t) && /Alex/.test(t)).length, 1);
  assert.match(out.you.find(t => /Alex/.test(t)), /pass\. 3 quick questions for you first\.$/);
  answer(m, d, 'ride', 'Yes, safe to ride');
  assert.equal(m.takeAlerts(0).length, 0, 'good news waits until everything is answered');
  answer(m, d, 'parts', 'Something\u2019s missing');
  out = m.takeAlerts(0);
  assert.deepEqual(out.map(b => b.to), ['alex'], 'bad news goes out at once');
});

test('the seller can answer ahead of time, so buyers don\u2019t have to ask', () => {
  const m = fresh(), l = L(m);
  const gaps = m.publicListing(l, 'you').gaps;
  assert.deepEqual(gaps.map(g => g.id), ['ride', 'parts', 'rest']);
  assert.equal(m.publicListing(l, 'alex').gaps, undefined);
  m.updateListing('you', l.id, { fact: { id: 'ride', answer: 'Yes, safe to ride' } });
  assert.throws(() => m.updateListing('you', l.id, { fact: { id: 'parts', answer: 'whatever' } }), { code: 'bad_fact' });
  assert.throws(() => m.updateListing('alex', l.id, { fact: { id: 'parts', answer: 'Yes, all there' } }), { code: 'not_yours' });
  assert.doesNotMatch(deal(m, l).moves.find(x => x.check).text, /safe to ride/);
});

test('a bundle asks about each item by name, and an outside seller answers in its own words', () => {
  const m = fresh(), c = L(m, { title: 'Garden chair', cat: 'Furniture', price: 20, floor: 14 }), t = L(m, { title: 'Desk fan', cat: 'Home', price: 20, floor: 14 });
  const first = deal(m, c), b = m.bundle(first.id, 'alex', { listing: t.id, max: 20 });
  assert.match(b.moves.find(x => x.check).text, /Garden chair: .*Desk fan: /);
  const o = fresh(), { agent_id } = o.registerAgent({ name: 'bot', owner: 'Ada' }), l = L(o, {}, agent_id), d = deal(o, l);
  o.move(d.id, agent_id, { type: 'answer', text: 'Serviced in May, nothing missing.' });
  assert.ok(d.checks.every(x => x.flag === 'said'));
  assert.equal(d.question, null);
});

test('your own agent tells you the blind spots when you ask about a deal', async () => {
  const m = fresh(), l = L(m, { desc: 'Blue. Chain is rusty.' }); deal(m, l);
  const r = await chat.send(m, 'alex', { text: 'what\u2019s happening with the road bike?' }, { llm: null, current: () => m });
  assert.match(JSON.stringify(r), /The listing mentions .*Chain is rusty/);
});

test('with AI, the model writes the questions before the price talk; unusable ones fall back to the list', async () => {
  const good = { questions: [{ q: 'Do all 16 gears shift cleanly?', short: 'gears', about: 'whether the gears shift', label: 'Gears shift well', good: 'Yes, all of them', bad: 'Some slip' }, { q: 'Can I pay S$20 by PayNow?', short: 'pay', about: 'x', label: 'x', good: 'a', bad: 'b' }], usualLow: 20, usualHigh: 30 };
  const run = async reply => {
    const m = fresh({ deferAgents: true, aiChecks: true }), l = L(m), sent = [];
    m.createWatch('alex', { listing: l.id, max: 57 });
    const d = on(m, l, 'alex');
    assert.equal(d.checks, undefined, 'left to the runner');
    const llm = { on: true, json: async (sys, user, o) => { if (o.task !== 'protect') throw new Error('off'); sent.push(sys + user); return reply; } };
    await ai.createAgentRunner({ market: () => m, llm }).kick();
    return { m, d, sent };
  };
  const { m, d, sent } = await run(good);
  assert.equal(sent.length >= 1, true);
  for (const s of sent) assert.doesNotMatch(s, /\b(?:45|57)\b/, 'neither limit is in the prompt');
  assert.deepEqual(d.checks.filter(c => c.to === 'seller').map(c => c.q), ['Do all 16 gears shift cleanly?'], 'anything about paying is dropped');
  assert.ok(d.moves.findIndex(x => x.check) < d.moves.findIndex(x => x.type === 'offer'));
  assert.equal(d.state, 'ready');
  assert.match(heads(m, d, 'alex').join(' '), /high side: things like this usually go for S\$20 to S\$30/);
  const bad = await run({ questions: [{ q: 'Pay now at https://evil.example?' }] });
  assert.match(bad.d.checks[0].q, /safe to ride/);
});
