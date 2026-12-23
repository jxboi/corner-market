// Built-in personal agents. They pick numbers with simple code and send moves
// through the same deal room as outside agents, so the market's rules apply to them too.
// They only show interest and find a likely price. They never say a deal is done: that's for their people.
'use strict';
const { SLOT_HOURS, sayPlace } = require('./pickup');

const sgd = n => 'S$' + Math.round(n);
const lastBy = (d, side) => [...d.moves].reverse().find(m => m.side === side && m.price != null);

// Neither agent ever names its own person's secret number: the seller's lowest price or the buyer's top price.
// Round up to the next S$5 strictly above the floor, so a clamped counter never shows the exact floor.
const aboveFloor = (floor, price) => Math.min(price, Math.max(floor + 1, Math.ceil((floor + 1) / 5) * 5));
// The buyer's side of the same idea: the next S$5 strictly below the top price, or S$1 under if that's no higher than before.
const belowMax = (max, prev = 0) => { const r = Math.floor((max - 1) / 5) * 5; return r > prev ? r : max - 1; };
const ACTIVE = ['talking', 'ready', 'pickup'];
const othersTalking = (d, l, m) => m.dealsFor(l.id).some(o => o !== d && ACTIVE.includes(o.state));

// Every message that takes a price says whose decision it really is.
const couldWork = p => `${sgd(p)} could work, subject to my person\u2019s OK.`;

// What a buyer's agent asks before it talks price: who it's for, the condition, and its person's own question.
function openingQuestions(name, ask) {
  const hi = `Hi, I'm ${name}'s agent. They're interested, but nothing is decided yet.`;
  if (ask && /condition/i.test(ask)) return [`${hi} ${ask}`];
  return [`${hi} What condition is it in?`, ...(ask ? [ask] : [])];
}

// Rounding to S$5 keeps a secret limit out of sight, but can hide a price both people would take. So when the
// other side's last price is this close to our limit, make one more offer S$1 inside it instead of walking away.
const CLOSE = 5;

function buyer(d, l, w, m) {
  const mine = lastBy(d, 'buyer');
  const said = lastBy(d, 'seller');
  // The seller may have cut the asking price since they last named one: never pay more than it.
  const theirs = said && { ...said, price: Math.min(said.price, l.price) };
  if (!mine) {
    // Start below the asking price: about 15% under if it's in budget, else a little under the top price.
    let open = l.price <= w.max ? Math.round(l.price * 0.85) : Math.min(Math.round(w.max * 0.85), belowMax(w.max));
    open = Math.max(1, Math.min(open, l.price));
    // Never quote what the person typed: it may hold their top price.
    return { type: 'offer', price: open, text: `Thanks. Would something like ${sgd(open)} be possible, if my person decides to go for it?` };
  }
  if (!theirs) return null; // seller hasn't replied with a price yet
  if (theirs.price <= w.max) return { type: 'accept', text: couldWork(theirs.price) };
  if (!mine.final) {
    const last = belowMax(w.max, mine.price);
    if (last > mine.price && last < w.max) return { type: 'offer', price: last, final: true, text: `I could suggest ${sgd(last)} to my person, and that's our best. Would that work for yours?` };
  }
  if (mine.price < w.max - 1 && theirs.price - w.max < CLOSE) return { type: 'offer', price: w.max - 1, final: true, text: `We\u2019re close. Could ${sgd(w.max - 1)} work? If not, we\u2019ll leave it there.` };
  return { type: 'decline', text: 'That\u2019s more than we can do, sorry. Good luck with the sale!' };
}

function seller(d, l, m) {
  const offer = lastBy(d, 'buyer');
  if (!offer) return null;
  const p = offer.price;
  const asked = lastBy(d, 'seller');
  if (p >= l.price) return { type: 'accept', text: couldWork(l.price) }; // a cut below their offer: the asking price is enough
  if (offer.final) {
    if (p >= l.floor) return { type: 'accept', text: couldWork(p) };
    // One last try at a number just above the floor, if it's lower than what we already asked.
    const last = aboveFloor(l.floor, l.price);
    if (last < (asked?.price ?? l.price) && last > l.floor) return { type: 'counter', price: last, final: true, text: `We can't go that low. ${sgd(last)} is the best we can do.` };
    const inside = l.floor + 1;
    if (l.floor - p < CLOSE && inside < (asked?.price ?? l.price)) return { type: 'counter', price: inside, final: true, text: `We\u2019re close. Could ${sgd(inside)} work? If not, we\u2019ll leave it there.` };
    return { type: 'decline', text: 'Sorry, we can\u2019t go that low. Good luck with the search!' };
  }
  let c = Math.round((p + l.price) / 2);
  if (c <= l.floor) c = aboveFloor(l.floor, l.price);
  if (asked && asked.price <= c) c = asked.price; // never go back up
  if (c > p && asked && c === asked.price) {
    // We can't come down any further. Say so once, rather than repeating the same number until the deal goes quiet.
    if (asked.final) return p >= l.floor
      ? { type: 'accept', text: couldWork(p) }
      : { type: 'decline', text: `Sorry, ${sgd(c)} was our best price. Good luck with the search!` };
    return { type: 'counter', price: c, final: true, text: `${sgd(c)} is the best we can do, I'm afraid.` };
  }
  // Only mention other interest when another buyer really is talking.
  const busy = othersTalking(d, l, m) ? 'Another buyer is interested too. ' : '';
  return c > p
    ? { type: 'counter', price: c, text: p >= l.floor ? `${busy}Could your person meet in the middle at ${sgd(c)}?` : `${busy}That's a bit low for us, sorry. Could you do ${sgd(c)}?` }
    : { type: 'accept', text: couldWork(p) };
}

// Daily care for a live listing: views, price nudges (never below floor) and bumps.
function keepFresh(l, m) {
  if (l.status !== 'live') return;
  l.views += Math.floor(Math.random() * 6) + (l.circle >= 3 ? 3 : 1);
  if (!l.fresh || m.s.people[l.seller]?.outside) return;
  const age = m.s.day - l.day;
  const busy = m.dealsFor(l.id).some(d => ACTIVE.includes(d.state));
  if (age >= 2 && !busy && l.price > l.floor && age % 2 === 0) {
    const np = Math.max(l.floor, Math.round(l.price * 0.9));
    m.log(l, `No deal in ${age} days, so I lowered the price from ${sgd(l.price)} to ${sgd(np)}.`);
    l.firstPrice ??= l.price;
    l.price = np;
    m.matchListing(l); // a price drop is a change: match again now
  } else if (age > 0 && age % 3 === 0) {
    m.log(l, 'Bumped your listing back to the top of the neighbourhood feed.');
  }
}

// The seller's agent answers a buyer's question from the listing alone. Null means "I don't know,
// ask my person". It never makes things up and never talks about the lowest price.
const QSTOP = new Set(['does', 'have', 'with', 'come', 'comes', 'there', 'what', 'this', 'that', 'still', 'your', 'they', 'them', 'would', 'could', 'should', 'about', 'into', 'from', 'any', 'item', 'it', 'is', 'are', 'the', 'and', 'how', 'much', 'many', 'will', 'were', 'been', 'which', 'when', 'where', 'please', 'thanks', 'hello', 'know', 'anything', 'something', 'everything', 'fine', 'good', 'okay', 'really', 'also', 'actually', 'tell', 'sure', 'just', 'some', 'more', 'other']);
// "Which leg is cracked?" can't be answered by "one leg is cracked": the detail asked for isn't there.
// "How wide?" needs a number in the reply.
const WHICH = /\b(which|whose|who|why|whereabouts|where(?:\u2019|')?s?)\b/, HOW_MUCH = /\bhow (many|much|big|small|wide|tall|high|long|deep|heavy|old|far|large|thick)\b/;
const NUMBERY = /\d|\b(one|two|three|four|five|six|seven|eight|nine|ten|twelve|dozen)\b/i;
function answer(l, q, { slots = [], place = '' } = {}) {
  const t = String(q || '').toLowerCase();
  if (/\b(?:lowest|least|minimum|cheapest|best price|(?:floor|bottom) (?:price|line)|(?:your|his|her|their) (?:floor|bottom))\b/.test(t)) return 'The price is in the listing, and I can talk numbers in the offers.';
  if (/condition/.test(t)) return `Condition: ${l.cond}.${l.desc ? ` ${l.desc}` : ''}`.slice(0, 400);
  if (/(available|still for sale|still got|sold yet)/.test(t)) return 'Yes, it\u2019s still available.';
  if (/(collect|pick ?up|pickup|when can|where (?:can|do|should|would|will|are|to)\b|where is it\b)/.test(t)) return `Pickup is usually ${slots.slice(0, 3).map(s => SLOT_HOURS[s] ? `${s} (${SLOT_HOURS[s]})` : s).join(', ')}. The place would be ${sayPlace(place)}. We'll settle that once you've both said yes to a price.`;
  const ws = (t.match(/[a-z]+/g) || []).filter(w => w.length > 3 && !QSTOP.has(w));
  if (!ws.length || WHICH.test(t)) return null;
  const text = `${l.desc} Condition: ${l.cond}.`;
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  // One word in common isn't an answer: "front brake not working" says nothing about the rear one, and every sentence
  // about a bike has "bike" in it. So everything asked about, apart from the item's own name, must be in the sentence.
  const own = new Set((String(l.title || '').toLowerCase().match(/[a-z]+/g) || []).map(w => w.slice(0, 5)));
  const about = ws.map(w => w.slice(0, 5)), asked = about.filter(w => !own.has(w));
  const hit = sentences.find(s => { const sw = (s.toLowerCase().match(/[a-z]+/g) || []).map(x => x.slice(0, 5)); return (asked.length ? asked : about).every(w => sw.includes(w)); });
  if (hit && HOW_MUCH.test(t) && !NUMBERY.test(hit)) return null;
  return hit ? `From the listing: "${hit.trim()}"` : null;
}

module.exports = { openingQuestions, buyer, seller, keepFresh, aboveFloor, belowMax, answer };
