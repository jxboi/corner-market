'use strict';
// What an item page needs from the market: the old price, and more than one photo.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Market } = require('../server/market');
const seed = require('../server/seed');
const agents = require('../server/agents');

const IMG = x => 'data:image/jpeg;base64,' + x;
const fresh = () => new Market(seed());
const list = (m, who, extra = {}) => m.createListing(who, { title: 'Teak stool', price: 60, floor: 30, cat: 'Furniture', cond: 'Lightly used', circle: 4, ...extra });
const code = (fn, c) => assert.throws(fn, e => e.code === c || e.message.includes(c));

test('the old price is the first one asked, so raising a price and dropping it again never fakes a discount', () => {
  const m = fresh(), l = list(m, 'you'), was = who => m.publicListing(l, who).was;
  assert.equal(was('alex'), undefined);
  m.updateListing('you', l.id, { price: 50 });
  assert.equal(was('alex'), 60);
  m.updateListing('you', l.id, { price: 45 });
  assert.equal(was('alex'), 60);
  const shop = m.registerAgent({ name: 'bot.example', owner: 'Shop' });
  const seen = m.publicListing(l, shop.agent_id);
  assert.equal(seen.was, 60);
  assert.equal('floor' in seen, false);
  const n = list(m, 'you');
  m.updateListing('you', n.id, { price: 100 });
  m.updateListing('you', n.id, { price: 60 });
  assert.equal(m.publicListing(n, 'alex').was, undefined);
});

test('the seller\u2019s agent lowering the price shows the old one too', () => {
  const m = fresh(), l = list(m, 'you');
  m.s.day = l.day + 2;
  // The price stays as set until the seller switches the lowering on.
  agents.keepFresh(l, m); assert.equal(l.price, 60);
  m.updateListing('you', l.id, { fresh: true });
  agents.keepFresh(l, m);
  assert.equal(l.price, 54);
  assert.equal(m.publicListing(l, 'alex').was, 60);
});

test('photos: up to 5, only the main one in the list, and the next one leads when it goes', () => {
  const m = fresh(), l = list(m, 'you', { img: IMG('AA') });
  assert.equal(m.publicListing(l, 'alex').photo_ids, undefined);
  for (const x of ['BB', 'CC', 'DD', 'EE']) m.addPhoto('you', l.id, { img: IMG(x) });
  code(() => m.addPhoto('you', l.id, { img: IMG('FF') }), 'too_many_photos');
  code(() => m.addPhoto('alex', l.id, { img: IMG('FF') }), 'not_yours');
  code(() => m.removePhoto('alex', l.id, 0), 'not_yours');
  const pub = m.publicListing(l, 'alex');
  assert.equal(pub.photo_ids.length, 5);
  assert.equal(JSON.stringify(pub).includes('BB'), false, 'the list carries only the main photo');
  assert.deepEqual(m.photosOf(l).map(p => p.img), ['AA', 'BB', 'CC', 'DD', 'EE'].map(IMG));
  m.removePhoto('you', l.id, pub.photo_ids[2]);
  code(() => m.addPhoto('you', l.id, { img: 'data:text/html;base64,AAAA' }), 'bad_photo');
  code(() => m.addPhoto('you', l.id, {}), 'bad_photo');
  m.removePhoto('you', l.id, 0);
  assert.deepEqual(m.photosOf(l).map(p => p.img), ['BB', 'DD', 'EE'].map(IMG));
  assert.equal(l.img, IMG('BB'));
  code(() => m.removePhoto('you', l.id, 9999), 'no_photo');
  for (let i = 0; i < 3; i++) m.removePhoto('you', l.id, 0);
  assert.equal(l.img, null);
  m.addPhoto('you', l.id, { img: IMG('GG') });
  assert.equal(l.img, IMG('GG'), 'the first photo added to a listing without one leads it');
});

test('removing a listing takes it off for good, but not while a price is agreed', () => {
  const m = new Market(seed()), l = m.createListing('you', { title: 'Tin box', desc: 'Small dent.', price: 20, floor: 12, cat: 'Kitchen', cond: 'Lightly used' });
  m.createWatch('alex', { listing: l.id, max: 20 }); for (let i = 0; i < 20 && m.replyAll(); i++);
  const d = m.s.deals.find(x => x.lid === l.id); assert.equal(d.state, 'ready');
  assert.throws(() => m.updateListing('alex', l.id, { removed: true }), { status: 403 });
  m.confirm(d.id, 'alex', true); m.confirm(d.id, 'you', true); assert.equal(d.state, 'pickup');
  assert.throws(() => m.updateListing('you', l.id, { removed: true, title: 'Gone' }), e => e.status === 409 && /agreed a price with Alex.*Call that off first/.test(e.message));
  assert.deepEqual([l.title, !!l.removed, l.status], ['Tin box', false, 'live'], 'a refusal changes nothing');
  m.confirm(d.id, 'you', false);
  m.updateListing('you', l.id, { removed: true });
  assert.equal(m.search('alex', { q: 'tin box' }).length, 0);
  assert.equal(m.publicListing(l, 'you').removed, true);
  assert.throws(() => m.updateListing('you', l.id, { status: 'live' }), { status: 409 });
  // Buyers whose agents were still talking are told, not left waiting.
  const l2 = m.createListing('you', { title: 'Tin tray', desc: 'Fine.', price: 20, floor: 12, cat: 'Kitchen', cond: 'Lightly used' });
  m.createWatch('alex', { listing: l2.id, max: 20 }); for (let i = 0; i < 20 && m.replyAll(); i++);
  m.updateListing('you', l2.id, { removed: true });
  assert.equal(m.s.deals.find(x => x.lid === l2.id).state, 'withdrawn');
});
