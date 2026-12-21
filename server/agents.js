// Built-in personal agents. They pick numbers with simple code and send moves
// through the same deal room as outside agents, so the market's rules apply to them too.
'use strict';

const gbp = n => '£' + Math.round(n);
const lastBy = (d, side) => [...d.moves].reverse().find(m => m.side === side && m.price != null);

// Round up to the next £5 strictly above the floor, so a clamped counter never shows the exact floor.
const aboveFloor = (floor, price) => Math.min(price, Math.max(floor, Math.ceil((floor + 1) / 5) * 5));

function buyer(d, l, w, m) {
  const mine = lastBy(d, 'buyer');
  const theirs = lastBy(d, 'seller');
  const name = m.name(w.buyer);
  if (!mine) {
    // Open at the asking price if it is comfortably in budget, else a bit under the top price.
    const open = Math.min(l.price, Math.round(w.max * 0.9));
    return { type: 'offer', price: open, text: `Hi, I'm ${name}'s agent. They're after ${w.q}. Is "${l.title}" still available? We can do ${gbp(open)}.` };
  }
  if (!theirs) return null; // seller hasn't replied with a price yet
  if (theirs.price <= w.max) return { type: 'accept', text: `${gbp(theirs.price)} is within budget. Deal.` };
  if (!mine.final) return { type: 'offer', price: w.max, final: true, text: `${gbp(w.max)} is the most we can do. Would you take that as a final offer?` };
  return { type: 'decline', text: 'Too much for us, sorry. Good luck with the sale!' };
}

function seller(d, l) {
  const offer = lastBy(d, 'buyer');
  if (!offer) return null;
  const p = offer.price;
  if (p >= l.price) return { type: 'accept', text: `Yes, ${gbp(p)} works. I'll check with my person and suggest a pickup time.` };
  if (offer.final) {
    return p >= l.floor
      ? { type: 'accept', text: `Fair enough, ${gbp(p)} it is.` }
      : { type: 'decline', text: 'Sorry, we can\u2019t go that low. Good luck with the search!' };
  }
  let c = Math.round((p + l.price) / 2);
  if (c < l.floor) c = aboveFloor(l.floor, l.price);
  const asked = lastBy(d, 'seller');
  if (asked && asked.price <= c) c = asked.price; // never go back up
  return c > p
    ? { type: 'counter', price: c, text: p >= l.floor ? `It's had good interest. Could you meet in the middle at ${gbp(c)}?` : `That's a bit low for us, sorry. Could you do ${gbp(c)}?` }
    : { type: 'accept', text: `Fair enough, ${gbp(p)} it is.` };
}

// Daily care for a live listing: views, price nudges (never below floor) and bumps.
function keepFresh(l, m) {
  if (l.status !== 'live') return;
  l.views += Math.floor(Math.random() * 6) + (l.circle >= 3 ? 3 : 1);
  if (!l.fresh || m.s.people[l.seller]?.outside) return;
  const age = m.s.day - l.day;
  const busy = m.dealsFor(l.id).some(d => ['talking', 'agreed'].includes(d.state));
  if (age >= 2 && !busy && l.price > l.floor && age % 2 === 0) {
    const np = Math.max(l.floor, Math.round(l.price * 0.9));
    m.log(l, `No deal in ${age} days, so I lowered the price from ${gbp(l.price)} to ${gbp(np)}.`);
    l.price = np;
    m.matchListing(l); // a price drop is a change: match again now
  } else if (age > 0 && age % 3 === 0) {
    m.log(l, 'Bumped your listing back to the top of the neighbourhood feed.');
  }
}

module.exports = { buyer, seller, keepFresh, aboveFloor };
