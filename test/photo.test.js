'use strict';
// Listings from a real phone photo: a Crayon Shin-chan mug whose wide rim the model took for a lid (23 December 2026).
// Replayed with what the model really wrote. A fake model, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Market } = require('../server/market');
const protect = require('../server/protect');
const ai = require('../server/ai');
const seed = require('../server/seed');

const fresh = o => new Market(seed(), o);
const talk = m => { for (let i = 0; i < 20 && m.replyAll(); i++); };
const says = (...replies) => { const asked = [], sys = []; return { asked, sys, on: true, json: async (s, u) => { sys.push(s); asked.push(typeof u === 'string' ? u : u.text); return structuredClone(replies[Math.min(asked.length, replies.length) - 1]); } }; };
const LID = { q: 'Does it come with a separate lid?', options: ['Yes, it has a lid', 'No lid'], short: 'lid' };
const CHIPS = { q: 'Is it chipped, cracked or stained anywhere?', options: ['No, it\u2019s fine', 'Small chip', 'Cracks or stains'], short: 'chips' };
const MUG = { title: 'Crayon Shin-chan blue ceramic mug with lid', description: 'Blue ceramic mug with a red handle, featuring Crayon Shin-chan printed on the lid. A sleeping Shin-chan is on the body.', category: 'Kitchen', condition: 'Lightly used', price: 12, priceLow: 10, priceHigh: 15, floor: 9, keywords: ['mug'], questions: [LID, CHIPS] };
const GOOD = { ...MUG, title: 'Crayon Shin-chan blue ceramic mug', description: 'Blue ceramic mug with a red handle and a sleeping Shin-chan on the body.' };
const IMG = 'data:image/jpeg;base64,AAAA';
const list = (m, b = {}) => m.createListing('you', { title: GOOD.title, desc: GOOD.description, price: 12, floor: 9, cat: 'Kitchen', cond: 'Lightly used', questions: [LID, CHIPS], ...b });
const asks = (m, l) => m.publicListing(l, 'you').gaps.map(g => g.question);

test('a lid the agent isn\u2019t sure about is not in the listing: it writes again, and the question stays', async () => {
  const llm = says(MUG, { ...GOOD, questions: [] }), v = await ai.describe(llm, { note: '', img: IMG });
  assert.match(llm.asked[1], /it mentions a lid, but you aren't sure there is one/);
  assert.equal(v.title, GOOD.title);
  assert.deepEqual(v.questions.map(q => q.short), ['lid', 'chips']);
});

test('if it still says lid, only that part is taken out', async () => {
  const v = await ai.describe(says(MUG, MUG), { note: '', img: IMG });
  assert.equal(v.title, 'Crayon Shin-chan blue ceramic mug');
  assert.doesNotMatch(v.description, /lid/i); assert.match(v.description, /sleeping Shin-chan/);
  assert.equal(v.questions.length, 2);
});

test('a lid the seller told it about stays, and so does a part it asks something else about', async () => {
  for (const [note, reply] of [['shinchan mug with lid', MUG], ['', { ...MUG, questions: [{ q: 'Is the lid chipped?', options: ['No', 'Yes'] }] }]]) {
    const llm = says(reply), v = await ai.describe(llm, { note, img: IMG });
    assert.equal(llm.asked.length, 1); assert.match(v.title, /with lid/);
  }
});

test('answering one question doesn\u2019t let it guess the others', async () => {
  const answers = [{ q: 'What condition is it in?', a: 'Well used' }, { q: LID.q, options: LID.options }], llm = says({ ...MUG, questions: [] });
  const v = await ai.describe(llm, { note: '', img: IMG, answers });
  assert.match(llm.asked[0], /Not answered yet, so say nothing about these either way:\n- Does it come with a separate lid\?/);
  assert.doesNotMatch(`${v.title} ${v.description}`, /lid/i);
  const said = await ai.describe(says({ ...MUG, questions: [] }), { note: '', img: IMG, answers: [{ q: LID.q, a: 'Yes, it has a lid' }] });
  assert.match(said.title, /with lid/, 'once the seller says so, it can');
});

test('a guess dressed up as advice is written again, and "Not sure" is left to the app', async () => {
  const llm = says({ ...GOOD, description: 'Blue mug. The rim looks like it may be part of a separate top section, so please check the photos.', questions: [{ ...LID, options: [...LID.options, 'Not sure'] }] }, { ...GOOD, questions: [] });
  const v = await ai.describe(llm, { note: '', img: IMG });
  assert.equal(llm.asked.length, 2); assert.doesNotMatch(v.description, /check/);
  assert.deepEqual(v.questions[0].options, LID.options);
});

test('the agent\u2019s own questions are kept when the item is listed, not swapped for a general one', () => {
  const m = fresh(), l = list(m);
  assert.deepEqual(asks(m, l), [LID.q, CHIPS.q]);
  assert.deepEqual(m.publicListing(l, 'you').gaps[1].options, CHIPS.options, 'all three answers');
  assert.equal(m.publicListing(l, 'alex').gaps, undefined, 'only the seller sees them');
  assert.deepEqual(asks(m, list(m, { questions: undefined })), ['Is it sturdy, with no damage?'], 'without any, the general list still helps');
});

test('answers: buyers see them, a problem warns, and only real answers count', () => {
  const m = fresh(), l = list(m), [lid, chips] = m.publicListing(l, 'you').gaps;
  assert.throws(() => m.updateListing('you', l.id, { fact: { id: lid.id, answer: 'Maybe' } }), { code: 'bad_fact' });
  m.createWatch('alex', { listing: l.id, max: 12 }); talk(m);
  const d = m.s.deals.find(x => x.lid === l.id);
  assert.deepEqual(d.checks.map(c => c.q), [LID.q, CHIPS.q], 'the buyer\u2019s agent asks the same two');
  assert.deepEqual(m.publicDeal(d, 'you').checks[1].options, CHIPS.options);
  m.updateListing('you', l.id, { fact: { id: lid.id, answer: 'No lid' } });
  assert.equal(l.facts[lid.id].flag, 'said', 'having no lid is a fact, not a fault');
  m.confirm(d.id, 'alex', true);
  m.move(d.id, 'you', { type: 'answer', about: d.checks[1].id, text: 'Small chip' });
  assert.notEqual(d.yes.buyer, true, 'an offer made before hearing about the chip is taken back');
  assert.match(m.publicDeal(d, 'alex').heads_up[0].text, /Small chip/);
  assert.deepEqual(m.publicListing(l, 'alex').facts.map(f => f.answer), ['No lid', 'Small chip']);
  assert.deepEqual(asks(m, l), []);
});

test('an answer the description doesn\u2019t have yet goes along, and "Not sure" can be cleared up later', () => {
  const m = fresh(), l = list(m, { questions: [{ ...LID, answer: 'No lid' }, { ...CHIPS, answer: 'Not sure' }] });
  assert.deepEqual(m.publicListing(l, 'alex').facts.map(f => f.answer), ['No lid']);
  assert.deepEqual(m.publicListing(l, 'you').unsure.map(u => u.options), [CHIPS.options]);
  assert.throws(() => list(m, { title: 'Baby car seat', questions: [{ q: 'Any crash?', options: ['No crash', 'It was in a small crash'], answer: 'It was in a small crash' }] }), { code: 'not_allowed' });
});

test('safety is asked first even when the agent forgot it', () => {
  const m = fresh(), l = list(m, { title: 'Baby car seat', desc: 'Grey seat.', cat: 'Baby', price: 60, floor: 45, questions: [{ q: 'Which age is it for?', options: ['Baby', 'Toddler'], short: 'age' }] });
  assert.equal(asks(m, l)[0], protect.TOPICS.crash.q); assert.ok(asks(m, l).includes('Which age is it for?')); assert.ok(asks(m, l).length <= 3);
});

test('new words in the description settle the question they answer, and junk questions are dropped', () => {
  const m = fresh(), l = list(m);
  m.updateListing('you', l.id, { desc: `${l.desc} No lid.` });
  assert.deepEqual(asks(m, l), [CHIPS.q]);
  const junk = [{ q: 'Pay to my bank first?', options: ['Yes', 'No'] }, { q: 'One answer?', options: ['Yes'] }, { q: 'See www.x.example', options: ['a', 'b'] }, null, 'x', LID, LID];
  assert.deepEqual(asks(m, list(m, { questions: junk })).filter(q => q !== protect.TOPICS.sturdy.q), [LID.q]);
  assert.equal(list(m, { questions: 'x' }).asked, undefined);
});

test('the buyer\u2019s agent is told what is already being asked', async () => {
  const m = fresh(), l = list(m), llm = says({ questions: [], usualLow: 10, usualHigh: 15 });
  await ai.protectiveQuestions(llm, l, { max: 1 });
  assert.match(llm.asked[0], /Already being asked, so don't ask these again:\n- Does it come with a separate lid\?/);
});
