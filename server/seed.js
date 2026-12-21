// Demo neighbourhood. "demo: true" people are played by their agents and say yes on their own.
// "you" and "alex" are real people for two browsers to try the market side by side.
'use strict';

module.exports = function seed() {
  const L = (id, seller, title, desc, price, floor, cat, cond, circle, kw = []) =>
    ({ id, seller, title, desc, price, floor, cat, cond, circle, kw, img: null, status: 'live', fresh: true, day: 1, views: 5, log: [] });
  const W = (id, buyer, q, words, cat, max) => ({ id, buyer, q, words, cat, max, expires: 15, done: false, cap: { day: 1, n: 0 } });
  return {
    day: 1,
    seq: 100,
    people: {
      you:   { name: 'Robin, no. 7', street: 'Elm Road', slots: ['Saturday morning', 'Saturday afternoon', 'Sunday afternoon'] },
      alex:  { name: 'Alex, no. 3', street: 'Elm Road', slots: ['Weekday evening', 'Saturday morning'] },
      mum:   { name: 'Mum', street: 'Birch Close', demo: true },
      priya: { name: 'Priya (friend)', street: 'Oak Street', demo: true, slots: ['Saturday afternoon', 'Sunday morning'] },
      tom:   { name: 'Tom, no. 14', street: 'Elm Road', demo: true, slots: ['Weekday evening', 'Saturday morning'] },
      grace: { name: 'Grace, Ash Lane', street: 'Ash Lane', demo: true, slots: ['Weekday evening', 'Saturday morning', 'Sunday morning'] },
      sam:   { name: 'Sam, Ash Lane', street: 'Ash Lane', demo: true, slots: ['Sunday afternoon'], place: 'meet' }
    },
    circles: [
      { a: 'you', b: 'mum', level: 'family' },
      { a: 'you', b: 'priya', level: 'friend' },
      { a: 'alex', b: 'priya', level: 'friend' }
    ],
    listings: [
      L(1, 'grace', 'Pine desk with two drawers', 'Solid pine desk, 110 cm wide. A few marks on top, drawers run smoothly. Collection from Ash Lane.', 30, 22, 'Furniture', 'Used, good', 4, ['desk', 'drawers']),
      L(2, 'mum', 'Box of Duplo, about 120 pieces', 'Big tub of Duplo bricks, animals and a train base. Washed and ready.', 15, 10, 'Toys', 'Complete, played with', 1, ['duplo', 'toys']),
      L(3, 'tom', 'Bosch cordless drill with two batteries', '18V drill, both batteries hold charge, comes with charger and case.', 45, 35, 'Tools & garden', 'Used, works', 3, ['drill', 'tools']),
      L(5, 'priya', 'Two-person tent, used twice', 'Lightweight dome tent with footprint. Packed dry, no holes.', 40, 30, 'Outdoors', 'Used a few times', 2, ['tent', 'camping'])
    ],
    watches: [
      W(11, 'priya', 'kids bike', ['bike', 'bicycle', 'kids'], 'Bikes', 35),
      W(12, 'sam', 'sofa or armchair', ['sofa', 'couch', 'armchair'], 'Furniture', 70),
      W(13, 'grace', 'Lego or toys for a 6 year old', ['lego', 'toy', 'toys', 'duplo'], 'Toys', 25),
      W(14, 'tom', 'garden tools', ['mower', 'strimmer', 'tools', 'ladder'], 'Tools & garden', 40)
    ],
    deals: []
  };
};
