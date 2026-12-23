'use strict';
// Friends and family: who a person adds, and what that opens and doesn't open. Plus the welcome for someone new.
const test = require('node:test');
const assert = require('node:assert/strict');
const seed = require('../server/seed');
const { Market } = require('../server/market');

const fresh = () => new Market(seed());
const sees = (m, who, id) => m.view(who).listings.some(l => l.id === id);
const item = (m, who, circle) => m.createListing(who, { title: 'Oak stool', desc: 'Solid.', price: 20, floor: 12, cat: 'Furniture', cond: 'Lightly used', circle });

test('adding someone opens your things to them, never theirs to you', () => {
  const m = fresh(), mei = m.addPerson({ name: 'Mei', street: 'Oak Street' }).id;
  const mums = m.s.listings.find(l => l.seller === 'mum' && l.circle === 1).id, mine = item(m, mei, 1).id;
  assert.equal(sees(m, 'mum', mine), false);
  m.setCircle(mei, { person: 'mum', level: 'family' });
  assert.equal(sees(m, 'mum', mine), true);
  assert.equal(sees(m, mei, mums), false, 'calling Mum family does not show Mum’s family-only things');
  assert.deepEqual([m.level(mei, 'mum'), m.level('mum', mei)], [1, 4]);
  assert.equal(m.view('mum').relation[mei], 4, 'and Mum isn’t told');
});

test('a friend sees friends’ things but not family-only ones, and can be changed', () => {
  const m = fresh(), mei = m.addPerson({ name: 'Mei', street: 'Oak Street' }).id;
  const fam = item(m, mei, 1).id, fr = item(m, mei, 2).id;
  m.setCircle(mei, { person: 'tom', level: 'friend' });
  assert.deepEqual([sees(m, 'tom', fam), sees(m, 'tom', fr)], [false, true]);
  m.setCircle(mei, { person: 'tom', level: 'family' });
  assert.deepEqual([sees(m, 'tom', fam), sees(m, 'tom', fr)], [true, true]);
  assert.equal(m.s.circles.filter(c => c.a === mei).length, 1);
});

test('taking someone off ends their talks on things they can no longer see, and only those', () => {
  const m = fresh(), mei = m.addPerson({ name: 'Mei', street: 'Oak Street' }).id;
  m.setCircle(mei, { person: 'alex', level: 'friend' });
  const hid = item(m, mei, 2), open = item(m, mei, 4);
  for (const l of [hid, open]) m.createWatch('alex', { listing: l.id, max: 20 });
  assert.equal(m.dealsFor(hid.id).length, 1);
  m.setCircle(mei, { person: 'alex', level: null });
  assert.equal(m.dealsFor(hid.id)[0].state, 'withdrawn');
  assert.notEqual(m.dealsFor(open.id)[0].state, 'withdrawn');
  assert.equal(sees(m, 'alex', hid.id), false);
});

test('changing someone you both know leaves their side as it was', () => {
  const m = fresh();
  m.setCircle('you', { person: 'mum', level: null });
  assert.deepEqual([m.level('you', 'mum'), m.level('mum', 'you')], [4, 1]);
  m.setCircle('priya', { person: 'alex', level: 'family' });
  assert.deepEqual([m.level('priya', 'alex'), m.level('alex', 'priya')], [1, 2]);
});

test('only residents, never yourself, and only friend or family', () => {
  const m = fresh(), { agent_id } = m.registerAgent({ name: 'bot', owner: 'Shop' });
  assert.throws(() => m.setCircle('you', { person: agent_id, level: 'friend' }), { code: 'person_only' });
  assert.throws(() => m.setCircle(agent_id, { person: 'you', level: 'friend' }), { code: 'person_only' });
  assert.throws(() => m.setCircle('you', { person: 'you', level: 'friend' }), { code: 'bad_person' });
  assert.throws(() => m.setCircle('you', { person: 'nobody', level: 'friend' }), { code: 'no_person' });
  for (const level of ['boss', 'toString', 2]) assert.throws(() => m.setCircle('you', { person: 'tom', level }), { code: 'bad_level' });
});

test('the welcome is for someone new, until they say got it or start something', () => {
  const m = fresh();
  assert.equal(m.view('you').welcome, false);
  const [a, b, c] = ['Ann', 'Ben', 'Cy'].map(name => m.addPerson({ name }).id);
  assert.equal(m.view(a).welcome, true);
  m.setPrefs(a, { welcomed: true }); assert.equal(m.view(a).welcome, false);
  item(m, b, 4); assert.equal(m.view(b).welcome, false);
  m.createWatch(c, { q: 'a desk', max: 30 }); assert.equal(m.view(c).welcome, false);
});
