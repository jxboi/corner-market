// Corner market core: shared store, audience rules, matching and the deal room.
// Pure logic, no I/O. server.js wraps it in HTTP and saves it to disk.
'use strict';
const crypto = require('node:crypto');
const agents = require('./agents');

const CIRCLES = { 1: 'Family only', 2: 'Friends and family', 3: 'My street', 4: 'Whole neighbourhood' };
const LEVEL = { family: 1, friend: 2 };
const MAX_MOVES = 6;          // per side, per deal
const QUIET_DAYS = 2;         // a talking deal expires after this many days with no move
const YES_DAYS = 2;           // an agreed deal lapses if both people haven't said yes within this many days
const DAILY_MATCHES = 3;      // new matches per watch per day
const WATCH_DAYS = 14;
const ACTIVE = ['talking', 'agreed'];
const COMPETE_MAX = 3;        // buyers haggling at once when the seller lets several compete
// Pickup times people tick once in their agent's settings. Agents agree the first one both have.
const SLOTS = ['Weekday evening', 'Saturday morning', 'Saturday afternoon', 'Sunday morning', 'Sunday afternoon'];
const MEET_PLACE = 'Outside Ada\u2019s corner shop';

class MarketError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const fail = (status, code, msg) => { throw new MarketError(status, code, msg); };

const PHOTO_MAX = 1_500_000; // characters of data URL, about 1.1 MB of image
// A photo must be a data:image URL under the size cap. Refuse instead of quietly dropping it.
const photo = img => {
  if (img == null || img === '') return null;
  if (typeof img !== 'string' || !/^data:image\/(jpeg|png|webp|gif);base64,/.test(img)) fail(422, 'bad_photo', 'The photo must be a JPEG, PNG, WebP or GIF.');
  if (img.length > PHOTO_MAX) fail(413, 'photo_too_large', 'That photo is too large. Try a smaller one.');
  return img;
};
const words = s => String(s ?? '').toLowerCase().match(/[a-z]+/g) || [];
// Every price in the market is in Singapore dollars.
const CURRENCY = 'SGD';
const sgd = n => 'S$' + Math.round(n);
// What a buyer typed, minus any money: "kids bike, up to S$44" -> "kids bike". The top price is secret.
// People write S$44, $44, SGD 44, 44 SGD or 44 dollars; £ is still caught for data saved before the switch to dollars.
const AMOUNT = '\\d+(?:,\\d{3})*(?:\\.\\d+)?', UNIT = '(?:sgd|dollars?|bucks)\\b';
const LIMIT = 'under|below|max(?:imum)?|up ?to|no more than|less than|budget(?: of)?';
const MONEY = new RegExp(`\\s*[,;(-]?\\s*(?:(?:for |at |of )?\\b(?:${LIMIT}|around|about)\\s*)?(?:(?:\\bSGD|\\bS\\$|[$£])\\s?${AMOUNT}(?:\\s?${UNIT})?|\\b${AMOUNT}\\s?${UNIT})\\)?|\\s*[,;]?\\s*\\b(?:${LIMIT})\\s+${AMOUNT}\\b`, 'gi');
const cleanQ = q => String(q ?? '').replace(MONEY, '').replace(/^\s*for\s+/i, '').replace(/\s+(?:for|at|of|around|about)\s*$/i, '').replace(/[\s,;:-]+$/, '').trim() || 'something';
// A seller's "say yes for me at or above S$X": at least the lowest price, at most the asking price.
const autoPrice = (v, floor, price) => v == null || v === false || v === '' ? null : Math.min(price, Math.max(floor, Math.round(+v) || price));
// Deals saved before end reasons existed ended without a `why`. Work it out from what they do hold,
// so a deal the agents agreed never shows as a bare "No deal".
function missingWhy(d) {
  if (d.why || ['talking', 'agreed', 'confirmed'].includes(d.state)) return d.why;
  if (d.state === 'withdrawn') return 'stopped';
  if (d.state === 'expired') return d.price != null ? 'lapsed' : 'quiet';
  for (const side of ['seller', 'buyer']) if (d.yes?.[side] === false) return `${side}_said_no`;
  const last = d.moves.at(-1);
  return last?.type === 'decline' ? `${last.side}_agent_declined` : 'sold_to_other';
}
const token = () => crypto.randomBytes(18).toString('base64url');
const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');

class Market {
  constructor(state, { trace = () => {}, deferAgents = false } = {}) {
    this.s = state;
    for (const d of state.deals || []) { const why = missingWhy(d); if (why) d.why = why; }
    this.deferAgents = deferAgents; // true when AI agents move from an async runner instead of inline
    this.trace = trace; // (event, fields) for server logs: ids and states only, never prices
    this.events = []; // outbound notifications for outside agents, drained by the server
  }

  // ---------- people, agents, audience ----------
  person(id) { return this.s.people[id] || fail(404, 'no_person', 'Unknown person'); }

  // How close b is to a: 0 self, 1 family, 2 friend, 3 same street, 4 neighbourhood.
  level(a, b) {
    if (a === b) return 0;
    const pa = this.s.people[a], pb = this.s.people[b];
    if (!pa || !pb) return 4;
    if (pa.outside || pb.outside) return 4; // outside agents only ever count as neighbourhood
    let best = 4;
    for (const c of this.s.circles) {
      if ((c.a === a && c.b === b) || (c.a === b && c.b === a)) best = Math.min(best, LEVEL[c.level]);
    }
    if (best > 3 && pa.street && pa.street === pb.street) best = 3;
    return best;
  }

  visible(listing, viewer) {
    return listing.seller === viewer || this.level(listing.seller, viewer) <= listing.circle;
  }

  registerAgent({ name, owner, callback_url }) {
    name = String(name || '').trim().slice(0, 60);
    owner = String(owner || '').trim().slice(0, 60);
    if (!name || !owner) fail(422, 'bad_request', 'An outside agent needs a name and the real person or shop it acts for (owner).');
    const id = 'agent-' + (++this.s.seq);
    const key = 'cmk_' + token();
    this.s.people[id] = { name: `${name} (for ${owner})`, outside: true, owner, callback_url: callback_url ? String(callback_url).slice(0, 300) : null, keyHash: hash(key), inbox: [] };
    this.trace('agent registered', { agent: id });
    return { agent_id: id, key, note: 'Keep this key secret. Send it as "Authorization: Bearer <key>".' };
  }

  agentByKey(key) {
    const h = hash(key);
    return Object.keys(this.s.people).find(id => this.s.people[id].keyHash === h) || null;
  }

  // ---------- listings and watches ----------
  createListing(seller, b) {
    const p = this.person(seller);
    const price = Math.round(+b.price);
    if (!(price > 0)) fail(422, 'bad_price', 'Price must be more than S$0.');
    let floor = b.floor == null || b.floor === '' ? price : Math.round(+b.floor);
    if (!(floor > 0)) floor = price;
    if (floor > price) fail(422, 'floor_above_price', `Your lowest price (${sgd(floor)}) is above your asking price (${sgd(price)}). Lower it, or raise the price.`);
    let circle = +b.circle || 4;
    if (!CIRCLES[circle]) fail(422, 'bad_circle', 'circle must be 1 (family), 2 (friends), 3 (street) or 4 (neighbourhood).');
    if (p.outside) circle = 4;
    const l = {
      id: ++this.s.seq, seller,
      title: String(b.title || '').trim().slice(0, 100) || fail(422, 'bad_title', 'A listing needs a title.'),
      desc: String(b.desc ?? b.description ?? '').slice(0, 1000),
      cat: String(b.cat ?? b.category ?? 'Other').slice(0, 40),
      cond: String(b.cond ?? b.condition ?? 'Used').slice(0, 60),
      kw: Array.isArray(b.kw ?? b.keywords) ? (b.kw ?? b.keywords).slice(0, 8).map(x => String(x).toLowerCase().slice(0, 30)) : [],
      img: photo(b.img),
      price, floor, circle, compete: !!b.compete, autoYes: autoPrice(b.auto_yes, floor, price), status: 'live', fresh: !p.outside && b.fresh !== false,
      delegate: !!p.outside && !!b.delegate,
      day: this.s.day, views: 0, log: []
    };
    this.s.listings.push(l);
    this.trace('listing created', { listing: l.id, seller, circle, photo: !!l.img });
    this.log(l, `Listed to ${CIRCLES[circle].toLowerCase()}. I'll keep an eye on it.`);
    this.matchListing(l);
    return l;
  }

  updateListing(actor, id, b) {
    const l = this.listing(id);
    if (l.seller !== actor) fail(403, 'not_yours', 'Only the seller can change this listing.');
    if (l.status === 'sold') fail(409, 'sold', 'This listing is sold.');
    if ('fresh' in b) { l.fresh = !!b.fresh; this.log(l, l.fresh ? 'Keep-it-fresh switched on.' : 'Keep-it-fresh switched off. I\u2019ll leave the price alone.'); }
    // Check prices first, so a bad edit changes nothing.
    const price = 'price' in b ? Math.round(+b.price) : l.price;
    const floor = 'floor' in b ? Math.round(+b.floor) : l.floor;
    if (!(price > 0)) fail(422, 'bad_price', 'Price must be more than S$0.');
    if (!(floor > 0)) fail(422, 'bad_floor', 'Lowest price must be more than S$0.');
    if (floor > price) fail(422, 'floor_above_price', `Your lowest price (${sgd(floor)}) is above your asking price (${sgd(price)}). Lower it, or raise the price.`);
    if ('circle' in b && !CIRCLES[+b.circle]) fail(422, 'bad_circle', 'circle must be 1 (family), 2 (friends), 3 (street) or 4 (neighbourhood).');
    if ('title' in b && !String(b.title).trim()) fail(422, 'bad_title', 'A listing needs a title.');

    if ('status' in b && ['live', 'paused'].includes(b.status) && b.status !== l.status) {
      l.status = b.status;
      this.log(l, l.status === 'live' ? 'Relisted. Buyers whose talks I stopped get another go.' : 'Paused. Hidden from buyers.');
      if (l.status === 'paused') for (const d of this.dealsFor(l.id)) if (ACTIVE.includes(d.state)) this.end(d, 'withdrawn', 'paused');
    }
    if ('compete' in b && !!b.compete !== l.compete) { l.compete = !!b.compete; this.log(l, l.compete ? `Several buyers can now compete (up to ${COMPETE_MAX} at once).` : 'One buyer at a time from now on.'); }
    if ('auto_yes' in b) l.autoYes = autoPrice(b.auto_yes, floor, price);
    if ('delegate' in b && this.person(l.seller).outside) l.delegate = !!b.delegate;
    if ('title' in b) l.title = String(b.title).trim().slice(0, 100);
    if ('desc' in b || 'description' in b) l.desc = String(b.desc ?? b.description).slice(0, 1000);
    if ('cat' in b || 'category' in b) l.cat = String(b.cat ?? b.category).slice(0, 40);
    if ('cond' in b || 'condition' in b) l.cond = String(b.cond ?? b.condition).slice(0, 60);
    if (price !== l.price) this.log(l, `You changed the price from ${sgd(l.price)} to ${sgd(price)}.`);
    if (floor !== l.floor) this.log(l, `You changed your lowest price to ${sgd(floor)}.`);
    l.price = price; l.floor = floor;
    if ('circle' in b && +b.circle !== l.circle && !this.person(l.seller).outside) {
      l.circle = +b.circle;
      this.log(l, `Now shown to ${CIRCLES[l.circle].toLowerCase()}.`);
      // Buyers who can no longer see it stop talking.
      for (const d of this.dealsFor(l.id)) if (ACTIVE.includes(d.state) && !this.visible(l, this.watch(d.wid).buyer)) this.end(d, 'withdrawn', 'circle');
    }
    this.matchListing(l);
    return l;
  }

  // A watch is what a buyer's agent hunts for. With b.listing it is pinned to one listing ("get this for me").
  createWatch(buyer, b) {
    this.person(buyer);
    let pin = null;
    if (b.listing != null) {
      pin = this.s.listings.find(l => l.id === +b.listing);
      if (!pin || pin.status !== 'live' || !this.visible(pin, buyer)) fail(404, 'no_listing', 'That listing isn\u2019t available.');
      if (pin.seller === buyer) fail(422, 'own_listing', 'That\u2019s your own listing.');
    }
    const q = String(b.q || pin?.title || '').trim().slice(0, 120) || fail(422, 'bad_query', 'Say what to watch for (q).');
    const max = Math.round(+b.max);
    if (!(max > 0)) fail(422, 'bad_max', 'A watch needs a top price (max) above S$0.');
    const w = {
      id: ++this.s.seq, buyer, q, label: cleanQ(q), max, lid: pin ? pin.id : null,
      words: (Array.isArray(b.words) && b.words.length ? b.words : words(cleanQ(q)).filter(x => x.length > 2)).slice(0, 12).map(x => String(x).toLowerCase()),
      cat: String(b.cat ?? b.category ?? '').slice(0, 40),
      ask: String(b.ask || '').trim().slice(0, 200) || null,
      autoYes: !!b.auto_yes && !this.person(buyer).outside,
      delegate: !!b.delegate && !!this.person(buyer).outside,
      expires: this.s.day + WATCH_DAYS, done: false, cap: { day: this.s.day, n: 0 }
    };
    this.s.watches.push(w);
    this.trace('watch created', { watch: w.id, buyer, pinned: !!pin });
    this.matchWatch(w);
    return w;
  }

  // The buyer changes their top price or what they want, or stops the watch.
  updateWatch(actor, id, b) {
    const w = this.watch(id);
    if (w.buyer !== actor) fail(403, 'not_yours', 'Only the buyer can change this watch.');
    if (b.stop || b.done === true) {
      if (!w.done) {
        w.done = true; w.stopped = true;
        for (const d of this.s.deals) if (d.wid === w.id && d.state === 'talking') this.end(d, 'withdrawn', 'watch_stopped');
      }
      return w;
    }
    if (w.done) fail(409, 'watch_done', 'This watch has finished.');
    if ('delegate' in b && this.person(w.buyer).outside) { w.delegate = !!b.delegate; for (const d of this.s.deals) if (d.wid === w.id) this.agentStep(d); }
    if ('max' in b) {
      const max = Math.round(+b.max);
      if (!(max > 0)) fail(422, 'bad_max', 'A watch needs a top price (max) above S$0.');
      w.max = max;
    }
    if ('q' in b && String(b.q).trim()) {
      w.q = String(b.q).trim().slice(0, 120); w.label = cleanQ(w.q);
      if (!w.lid) w.words = words(w.label).filter(x => x.length > 2).slice(0, 12);
    }
    w.expires = Math.max(w.expires, this.s.day + WATCH_DAYS);
    this.matchWatch(w);
    return w;
  }

  // Listings that fit the words but are too far over budget for the agent to try. Shown as a hint only.
  nearMisses(w) {
    if (w.lid) return [];
    return this.s.listings.filter(l => l.status === 'live' && l.seller !== w.buyer && this.visible(l, w.buyer)
      && this.wordScore(l, w) > 0 && l.price > w.max * 1.35).slice(0, 3);
  }

  listing(id) { return this.s.listings.find(l => l.id === +id) || fail(404, 'no_listing', 'No listing with that id.'); }
  watch(id) { return this.s.watches.find(w => w.id === +id) || fail(404, 'no_watch', 'No watch with that id.'); }
  deal(id) { return this.s.deals.find(d => d.id === +id) || fail(404, 'no_deal', 'No deal with that id.'); }
  dealsFor(lid) { return this.s.deals.filter(d => d.lid === lid || d.extra?.includes(lid)); }

  search(viewer, { q, max } = {}) {
    const qs = words(q);
    return this.s.listings.filter(l => l.status === 'live' && this.visible(l, viewer)
      && (!qs.length || qs.some(x => words(`${l.title} ${l.desc} ${l.cat} ${l.kw.join(' ')}`).includes(x)))
      && (!max || l.price <= +max));
  }

  // ---------- matching ----------
  wordScore(l, w) {
    const lw = new Set(words(`${l.title} ${l.desc} ${l.cat} ${l.kw.join(' ')}`));
    let s = 0;
    for (const x of w.words) if (lw.has(x)) s += 2;
    return s;
  }

  score(l, w) {
    if (w.lid) return w.lid === l.id ? 10 : 0; // pinned to one listing
    let s = this.wordScore(l, w);
    if (!s) return 0;
    if (w.cat && w.cat === l.cat) s += 2;
    if (l.price > w.max * 1.35) return 0;
    return s + (l.price <= w.max ? 2 : 0);
  }

  watchOpen(w) { return !w.done && w.expires >= this.s.day; }
  // How many more buyers' agents may start haggling: 1 at a time, or up to COMPETE_MAX if the seller lets them compete.
  slots(l) {
    if (l.status !== 'live') return 0;
    const active = this.dealsFor(l.id).filter(d => ACTIVE.includes(d.state)).length;
    return Math.max(0, (l.compete ? COMPETE_MAX : 1) - active);
  }
  listingFree(l) { return this.slots(l) > 0; }
  capLeft(w) { if (w.cap.day !== this.s.day) w.cap = { day: this.s.day, n: 0 }; return w.cap.n < DAILY_MATCHES; }

  candidate(l, w) {
    if (!this.watchOpen(w) || l.seller === w.buyer || !this.visible(l, w.buyer)) return 0;
    // One deal per buyer per listing, whichever of their watches found it.
    const past = this.dealsFor(l.id).filter(d => this.watch(d.wid).buyer === w.buyer);
    if (past.some(d => ACTIVE.includes(d.state) || d.state === 'confirmed')) return 0;
    // "No thanks, not for me" sticks for good.
    if (past.some(d => d.noReason === 'not_for_me')) return 0;
    // Otherwise another go if the seller paused it or the buyer stopped a watch, or once the price
    // has dropped below where it was, or the buyer has raised their top price, since the last talks ended.
    const last = past.at(-1);
    if (last && last.state !== 'withdrawn' && !(l.price < (last.endPrice ?? -1)) && !(w.max > (last.endMax ?? Infinity))) return 0;
    return this.score(l, w);
  }

  // A listing changed: give it to the best-fitting watches, as many as the listing has free slots.
  matchListing(l) {
    const out = [];
    const ranked = this.s.watches.map(w => [w, this.candidate(l, w)]).filter(([w, s]) => s > 0 && this.capLeft(w)).sort((a, b) => b[1] - a[1]);
    for (const [w] of ranked) { if (!this.listingFree(l)) break; out.push(this.open(l, w)); }
    return out;
  }

  // A watch changed: try every live listing it may see, best first, up to the daily cap.
  matchWatch(w) {
    const out = [];
    const ls = this.s.listings.filter(l => this.listingFree(l)).map(l => [l, this.candidate(l, w)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    for (const [l] of ls) { if (!this.capLeft(w)) break; out.push(this.open(l, w)); }
    return out;
  }

  sweep() { for (const l of this.s.listings) this.matchListing(l); }

  open(l, w) {
    w.cap.n++;
    const d = { id: ++this.s.seq, lid: l.id, wid: w.id, state: 'talking', turn: 'buyer', moves: [], day: this.s.day, lastDay: this.s.day, price: null, yes: null, tokens: null };
    this.s.deals.push(d);
    this.trace('deal opened', { deal: d.id, listing: l.id, buyer: w.buyer });
    this.log(l, `${this.name(w.buyer)}'s agent is interested. Talking now.`);
    this.notify(d, 'match', 'New match. The buyer\u2019s agent moves first.');
    // A built-in buyer agent asks its person's question (if any), then opens straight away; outside agents open when they like.
    if (this.marketAgent(w.buyer, w)) {
      if (w.ask) this.move(d.id, w.buyer, { type: 'ask', text: w.ask });
      this.agentStep(d);
    }
    return d;
  }

  // ---------- the deal room ----------
  side(d, actor) {
    const l = this.listing(d.lid), w = this.watch(d.wid);
    if (actor === l.seller) return 'seller';
    if (actor === w.buyer) return 'buyer';
    return fail(403, 'not_party', 'You are not part of this deal.');
  }

  standing(d, side) { // last price the given side put on the table
    for (let i = d.moves.length - 1; i >= 0; i--) { const m = d.moves[i]; if (m.side === side && m.price != null) return m.price; }
    return side === 'seller' ? this.askOf(d) : null;
  }

  // Every move from every agent, built-in or outside, goes through here.
  move(dealId, actor, b) {
    const d = this.deal(dealId);
    const side = this.side(d, actor);
    const l = this.listing(d.lid), w = this.watch(d.wid);
    const type = String(b.type || '');
    const text = String(b.text || '').trim().slice(0, 500);
    if (type === 'pickup' || type === 'pickup_ok') return this.pickup(d.id, actor, { slot: b.slot, place: b.place, ok: type === 'pickup_ok', text });
    if (type === 'hold') return this.hold(d, side, { days: b.days, text });
    if (type === 'swap') return this.swap(d, side, { listing: b.listing, price: b.price, text });
    if (['hold_ok', 'hold_no', 'swap_ok', 'swap_no'].includes(type)) {
      if (side !== 'seller') fail(403, 'seller_only', 'Only the seller answers that.');
      return type.startsWith('hold') ? this.holdReply(d, type === 'hold_ok') : this.swapReply(d, type === 'swap_ok');
    }
    if ((type === 'ask' || type === 'answer') && ACTIVE.includes(d.state)) { // free text, while talking or agreed, does not pass the turn
      if (!text) fail(422, 'bad_move', 'Say something.');
      this.record(d, side, type, null, text, false);
      if (type === 'answer' && side === 'seller') d.question = null;
      if (type === 'ask' && side === 'buyer') this.answerQuestion(d, text);
      return d;
    }
    if (d.state !== 'talking') fail(409, 'not_talking', `This deal is ${d.state.replace('_', ' ')}.`);
    if (!['offer', 'counter', 'accept', 'decline', 'ask', 'answer'].includes(type)) fail(422, 'bad_move', 'type must be offer, counter, accept, decline, ask, answer, pickup, pickup_ok, hold, hold_ok, hold_no, swap, swap_ok or swap_no.');
    if (d.swap?.state === 'asked') fail(409, 'swap_pending', 'Waiting for the seller to answer the swap.');
    if (d.turn !== side) fail(409, 'not_your_turn', 'Wait for the other agent to reply.');
    const other = side === 'seller' ? 'buyer' : 'seller';
    if (type === 'offer' || type === 'counter') {
      // Only new prices count toward the limit, so a side that has used them all can still accept or walk away.
      if (d.moves.filter(m => m.side === side && (m.type === 'offer' || m.type === 'counter')).length >= MAX_MOVES) fail(409, 'too_many_moves', `Each side gets ${MAX_MOVES} offers. You can still accept or decline.`);
      const price = Math.round(+b.price);
      if (!(price > 0)) fail(422, 'bad_price', 'price must be more than S$0.');
      // The two walls. The error only goes to the agent's own side, so it can name its own limit.
      if (side === 'seller' && price < this.floorOf(d)) fail(422, 'below_floor', 'That is below your lowest price. The market will not send it.');
      if (side === 'buyer' && price > this.maxOf(d)) fail(422, 'above_max', 'That is above your top price. The market will not send it.');
      return this.record(d, side, type, price, text || (side === 'buyer' ? `We can do ${sgd(price)}.` : `Could you do ${sgd(price)}?`), true, !!b.final);
    }
    if (type === 'accept') {
      const p = this.standing(d, other);
      if (p == null) fail(409, 'nothing_to_accept', 'There is no price on the table yet.');
      if (side === 'seller' && p < this.floorOf(d)) fail(422, 'below_floor', 'That offer is below your lowest price.');
      if (side === 'buyer' && p > this.maxOf(d)) fail(422, 'above_max', 'That price is above your top price.');
      this.record(d, side, 'accept', p, text || `${sgd(p)} works. Deal.`, false);
      return this.agree(d, p);
    }
    // decline
    this.record(d, side, 'decline', null, text || 'Thanks, but we\u2019ll leave it there.', false);
    return this.end(d, 'no_deal', side === 'seller' ? 'seller_agent_declined' : 'buyer_agent_declined');
  }

  record(d, side, type, price, text, passTurn, final = false) {
    d.moves.push({ side, type, price, text, final, day: this.s.day });
    d.lastDay = this.s.day;
    if (passTurn) d.turn = side === 'seller' ? 'buyer' : 'seller';
    if (passTurn) this.notify(d, 'move', `${side} sent ${type} ${sgd(price)}`, side === 'seller' ? 'buyer' : 'seller');
    else if (type === 'ask' || type === 'answer') this.notify(d, 'move', `${side} sent ${type}`, side === 'seller' ? 'buyer' : 'seller');
    return d;
  }

  agree(d, price) {
    const l = this.listing(d.lid), w = this.watch(d.wid);
    d.state = 'agreed'; d.price = price; d.agreedDay = this.s.day;
    this.trace('deal agreed', { deal: d.id, listing: l.id });
    // Demo residents say yes on their own; real people and outside agents' owners must tap yes.
    d.yes = { seller: !!this.person(l.seller).demo || null, buyer: !!this.person(w.buyer).demo || null };
    // Only ask people when it's really needed: a person who said "say yes for me" within their own limits
    // gets their yes from their agent. Never for a swap or a bundle the seller hasn't priced as one.
    const swap = d.swap?.state === 'agreed';
    if (!d.yes.buyer && w.autoYes && price <= this.maxOf(d)) { d.yes.buyer = true; d.autoYes = { ...(d.autoYes || {}), buyer: true }; }
    if (!d.yes.seller && !swap && !d.extra?.length && l.autoYes != null && price >= l.autoYes) { d.yes.seller = true; d.autoYes = { ...(d.autoYes || {}), seller: true }; this.log(l, `I said yes for you at ${sgd(price)}, as you asked.`); }
    d.tokens = { seller: token(), buyer: token() };
    this.log(l, `Agreed ${sgd(price)} with ${this.name(w.buyer)}'s agent. Waiting for both people to say yes.`);
    this.notify(d, 'agreed', `Agreed at ${sgd(price)}. Your person must now say yes.`);
    this.settlePickup(d);
    return this.maybeConfirm(d);
  }

  // Both-people-say-yes. by is a person id, or { token } from a confirm link.
  // reason, when a buyer says no: 'not_for_me' (default, their agent won't bring it up again)
  // or 'too_expensive' (their agent tries again if the price drops).
  confirm(dealId, by, yes, reason) {
    const d = this.deal(dealId);
    let side;
    if (by && by.token) side = ['seller', 'buyer'].find(s => d.tokens && d.tokens[s] === by.token) || fail(403, 'bad_link', 'This confirm link is not valid.');
    else side = this.side(d, by);
    if (d.state !== 'agreed') fail(409, 'not_agreed', `This deal is ${d.state.replace('_', ' ')}.`);
    if (d.yes[side] === true) return d;
    if (!yes) {
      d.yes[side] = false;
      if (side === 'buyer') d.noReason = reason === 'too_expensive' ? 'too_expensive' : 'not_for_me';
      d.moves.push({ side, type: 'decline', price: null, text: 'My person decided not to go ahead. Thanks anyway.', day: this.s.day });
      return this.end(d, 'no_deal', side === 'seller' ? 'seller_said_no' : 'buyer_said_no');
    }
    d.yes[side] = true;
    return this.maybeConfirm(d);
  }

  maybeConfirm(d) {
    if (!(d.yes.seller === true && d.yes.buyer === true)) return d;
    const l = this.listing(d.lid), w = this.watch(d.wid);
    d.state = 'confirmed'; w.done = true;
    for (const x of this.items(d)) x.status = 'sold';
    if (d.swap?.state === 'agreed') { const sw = this.listing(d.swap.lid); sw.status = 'sold'; this.log(sw, `Swapped for ${l.title}.`); for (const o of this.dealsFor(sw.id)) if (ACTIVE.includes(o.state)) this.end(o, 'no_deal', 'sold_to_other'); }
    this.trace('deal confirmed', { deal: d.id, listing: l.id });
    this.log(l, `Sold to ${this.name(w.buyer)} for ${sgd(d.price)}. Cash on pickup.`);
    this.notify(d, 'confirmed', `Both people said yes at ${sgd(d.price)}. Arrange pickup, cash on collection.`);
    // First to two yeses wins: close any competing deals.
    for (const x of this.items(d)) for (const o of this.dealsFor(x.id)) if (o !== d && ACTIVE.includes(o.state)) this.end(o, 'no_deal', 'sold_to_other');
    return d;
  }

  // After both yeses: the two people sort out pickup. Short messages, and a "collected" mark.
  say(dealId, actor, text) {
    const d = this.deal(dealId), side = this.side(d, actor);
    if (d.state !== 'confirmed') fail(409, 'not_confirmed', 'You can message once both people have said yes.');
    text = String(text || '').trim().slice(0, 500) || fail(422, 'bad_text', 'Write a message first.');
    (d.chat ||= []).push({ side, text, day: this.s.day });
    d.chat = d.chat.slice(-50);
    this.notify(d, 'message', `${side} sent a pickup message`, side === 'seller' ? 'buyer' : 'seller');
    return d;
  }

  collected(dealId, actor) {
    const d = this.deal(dealId), side = this.side(d, actor);
    if (d.state !== 'confirmed') fail(409, 'not_confirmed', 'Only a sold item can be marked collected.');
    if (!d.collected) { d.collected = { by: side, day: this.s.day }; this.log(this.listing(d.lid), 'Marked as collected.'); }
    return d;
  }

  // ---------- bundles, holds and swaps ----------
  // A bundle deal covers its main listing plus `extra` listings from the same seller. Its asking price,
  // lowest price and the buyer's top price are the sums, so every wall and every agent works on the totals.
  items(d) { return [this.listing(d.lid), ...(d.extra || []).map(id => this.listing(id))]; }
  askOf(d) { return this.items(d).reduce((a, l) => a + l.price, 0); }
  floorOf(d) { return this.items(d).reduce((a, l) => a + l.floor, 0); }
  maxOf(d) { return this.watch(d.wid).max + (d.maxAdd || 0); }
  // What the agents see: one "listing" and one "watch" with the totals.
  effL(d) {
    if (!d.extra?.length) return this.listing(d.lid);
    const ls = this.items(d);
    return { ...ls[0], title: ls.map(l => l.title).join(' + '), desc: ls.map(l => `${l.title}: ${l.desc}`).join(' '), price: this.askOf(d), floor: this.floorOf(d) };
  }
  effW(d) { const w = this.watch(d.wid); return d.maxAdd ? { ...w, max: this.maxOf(d) } : w; }

  // "Both for S$30": the buyer adds another listing from the same seller. The current talks close and a
  // bundle deal opens with both items, so the haggle starts fresh on the total.
  bundle(dealId, actor, b = {}) {
    const d = this.deal(dealId), side = this.side(d, actor);
    if (side !== 'buyer') fail(403, 'buyer_only', 'Only the buyer can add items to a deal.');
    if (!ACTIVE.includes(d.state)) fail(409, 'not_talking', `This deal is ${d.state.replace('_', ' ')}.`);
    const main = this.listing(d.lid), add = this.listing(b.listing);
    if (add.seller !== main.seller) fail(422, 'other_seller', 'A bundle can only have items from the same seller.');
    if (add.status !== 'live' || !this.visible(add, actor)) fail(404, 'no_listing', 'That listing isn\u2019t available.');
    if ([d.lid, ...(d.extra || [])].includes(add.id)) fail(409, 'already_in', 'That item is already in this deal.');
    if (!this.listingFree(add) && !this.dealsFor(add.id).every(o => this.watch(o.wid).buyer === actor)) fail(409, 'busy', 'Another buyer is talking about that item. Try again later.');
    const plus = b.max != null ? Math.round(+b.max) : add.price;
    if (!(plus > 0)) fail(422, 'bad_max', 'max must be more than S$0: the most you\u2019d pay for the extra item.');
    const w = this.watch(d.wid);
    const nd = { id: ++this.s.seq, lid: d.lid, extra: [...(d.extra || []), add.id], maxAdd: (d.maxAdd || 0) + plus, wid: d.wid, state: 'talking', turn: 'buyer', moves: [], day: this.s.day, lastDay: this.s.day, price: null, yes: null, tokens: null, from: d.id };
    // Open the bundle first, so ending the old talks doesn't hand the same items straight back to this buyer.
    this.s.deals.push(nd);
    for (const o of this.dealsFor(add.id)) if (o !== nd && ACTIVE.includes(o.state) && this.watch(o.wid).buyer === actor) this.end(o, 'withdrawn', 'bundled');
    this.end(d, 'withdrawn', 'bundled');
    this.trace('bundle opened', { deal: nd.id, listings: [nd.lid, ...nd.extra].join(',') });
    this.log(main, `${this.name(w.buyer)}'s agent asked about ${add.title} too, as a bundle.`);
    this.notify(nd, 'match', 'Bundle deal opened. The buyer\u2019s agent moves first.');
    if (this.marketAgent(w.buyer, w)) this.agentStep(nd);
    return nd;
  }

  // "Can you hold it till Saturday?" After the price is agreed, the buyer asks the seller to keep it for
  // up to 7 days. The seller's agent says yes up to its person's hold limit (3 days unless they changed
  // it), asking a small deposit on items of S$20 or more; longer holds go to the seller to decide.
  hold(d, side, b) {
    if (side !== 'buyer') fail(403, 'buyer_only', 'Only the buyer asks for a hold.');
    if (!['agreed', 'confirmed'].includes(d.state)) fail(409, 'not_agreed', 'Ask for a hold once the price is agreed.');
    const days = Math.round(+b.days);
    if (!(days >= 1 && days <= 7)) fail(422, 'bad_days', 'A hold is 1 to 7 days.');
    const l = this.listing(d.lid), sp = this.person(l.seller), price = d.price || this.askOf(d);
    const deposit = price >= 20 ? Math.min(10, Math.max(2, Math.round(price * 0.1))) : 0;
    d.hold = { until: this.s.day + days, deposit, state: 'asked' };
    this.record(d, 'buyer', 'hold', null, String(b.text || '').trim().slice(0, 300) || `Could you hold it for ${days} day${days > 1 ? 's' : ''}, until day ${d.hold.until}?`, false);
    if (!sp.outside && days <= (sp.holdDays ?? 3)) this.holdReply(d, true);
    else this.notify(d, 'hold', `The buyer asks you to hold it until day ${d.hold.until}${deposit ? `, with a ${sgd(deposit)} deposit` : ''}. Reply with hold_ok or hold_no.`, 'seller');
    return d;
  }
  holdReply(d, yes) {
    if (d.hold?.state !== 'asked') fail(409, 'nothing_to_answer', 'There is no hold request to answer.');
    if (yes) {
      d.hold.state = 'agreed';
      this.record(d, 'seller', 'hold_ok', null, `Yes, held until day ${d.hold.until}.${d.hold.deposit ? ` A ${sgd(d.hold.deposit)} deposit keeps it, taken off the price at pickup.` : ''}`, false);
    } else {
      d.hold = null;
      this.record(d, 'seller', 'hold_no', null, 'Sorry, my person can\u2019t hold it that long. Pickup at the agreed time works.', false);
    }
    this.notify(d, 'hold', yes ? 'Hold agreed.' : 'Hold declined.', 'buyer');
    return d;
  }

  // A swap: the buyer offers one of their own live listings, plus any cash top-up, instead of a price.
  // Only the seller can judge a swap, so their agent never decides it: the seller taps yes or no.
  swap(d, side, b) {
    if (side !== 'buyer') fail(403, 'buyer_only', 'Only the buyer offers a swap.');
    if (d.state !== 'talking') fail(409, 'not_talking', `This deal is ${d.state.replace('_', ' ')}.`);
    const w = this.watch(d.wid), mine = this.listing(b.listing);
    if (mine.seller !== w.buyer || mine.status !== 'live') fail(422, 'not_yours', 'Swap one of your own live listings.');
    const top = Math.round(+(b.price ?? 0));
    if (!(top >= 0)) fail(422, 'bad_price', 'The top-up can\u2019t be negative.');
    if (top > this.maxOf(d)) fail(422, 'above_max', 'That is above your top price. The market will not send it.');
    d.swap = { lid: mine.id, topUp: top, state: 'asked' };
    this.record(d, 'buyer', 'swap', null, String(b.text || '').trim().slice(0, 300) || `Would you swap for my ${mine.title}${top ? ` plus ${sgd(top)}` : ''}?`, false);
    this.notify(d, 'swap', `The buyer offers a swap: ${mine.title}${top ? ` plus ${sgd(top)}` : ''}. Your person decides.`, 'seller');
    const l = this.listing(d.lid);
    this.log(l, `${this.name(w.buyer)} offered a swap: their ${mine.title}${top ? ` plus ${sgd(top)}` : ''}. Only you can decide that one.`);
    return d;
  }
  swapReply(d, yes) {
    if (d.swap?.state !== 'asked') fail(409, 'nothing_to_answer', 'There is no swap to answer.');
    if (!yes) {
      const mine = this.listing(d.swap.lid);
      d.swap = null;
      this.record(d, 'seller', 'swap_no', null, `Thanks, but my person would rather not swap for the ${mine.title}.`, false);
      d.turn = 'buyer';
      this.notify(d, 'swap', 'Swap declined. You can make a cash offer.', 'buyer');
      return d;
    }
    d.swap.state = 'agreed';
    this.record(d, 'seller', 'swap_ok', null, 'My person is happy to swap. Deal.', false);
    this.agree(d, d.swap.topUp);
    // A resident tapping "Accept swap" has said yes; no second tap. An outside agent's person still confirms.
    if (d.state === 'agreed' && !this.person(this.listing(d.lid).seller).outside) { d.yes.seller = true; this.maybeConfirm(d); }
    return d;
  }

  // ---------- pickup: agents agree a time and place, people only step in when their times don't meet ----------
  slotsOf(id) { const p = this.s.people[id]; const s = (p?.slots || []).filter(x => SLOTS.includes(x)); return s.length ? s : SLOTS; }
  placeFor(l, buyer) {
    const sp = this.s.people[l.seller] || {}, bp = this.s.people[buyer] || {};
    if (sp.place === 'meet' || bp.place === 'meet' || !sp.street) return MEET_PLACE;
    return `${sp.street}, at the seller\u2019s door`;
  }
  // A new resident for the live simulation: anyone can join as a new person in their own window.
  addPerson(b = {}) {
    const name = String(b.name || '').trim().slice(0, 40) || fail(422, 'bad_name', 'Give the new person a name.');
    const street = String(b.street || '').trim().slice(0, 40) || 'Elm Road';
    const id = 'r' + (++this.s.seq);
    this.s.people[id] = { name, street };
    this.trace('person added', { person: id });
    return { id, name, street };
  }

  // Each person's own agent settings: the pickup times that suit them, and door or meet somewhere public.
  setPrefs(id, b) {
    const p = this.person(id);
    if (p.outside) fail(403, 'person_only', 'Only residents have pickup settings.');
    if ('slots' in b) {
      const s = (Array.isArray(b.slots) ? b.slots : []).filter(x => SLOTS.includes(x));
      if (!s.length) fail(422, 'bad_slots', 'Pick at least one pickup time.');
      p.slots = SLOTS.filter(x => s.includes(x));
    }
    if ('place' in b) p.place = b.place === 'meet' ? 'meet' : 'door';
    if ('holdDays' in b) { const h = Math.round(+b.holdDays); if (!(h >= 0 && h <= 7)) fail(422, 'bad_hold', 'holdDays is 0 to 7.'); p.holdDays = h; }
    return { slots: this.slotsOf(id), place: p.place || 'door', holdDays: p.holdDays ?? 3 };
  }

  settlePickup(d) {
    const l = this.listing(d.lid), w = this.watch(d.wid);
    const s = l.seller, b = w.buyer, place = this.placeFor(l, b);
    const sIn = !this.person(s).outside, bIn = !this.person(b).outside;
    if (sIn && bIn) {
      const both = SLOTS.filter(x => this.slotsOf(s).includes(x) && this.slotsOf(b).includes(x));
      if (both.length) {
        d.pickup = { slot: both[0], place, state: 'agreed' };
        this.record(d, 'seller', 'pickup', null, `For pickup: ${both[0].toLowerCase()}, ${place.replace(/^./, c => c.toLowerCase())}?`, false);
        this.record(d, 'buyer', 'pickup_ok', null, `${both[0]} suits us.`, false);
      } else {
        d.pickup = { state: 'needs_buyer', options: this.slotsOf(s), place };
        this.record(d, 'seller', 'pickup', null, `My person can do ${this.slotsOf(s).join(', ').toLowerCase()}. I'll ask yours which suits.`, false);
      }
    } else if (sIn || bIn) {
      const side = sIn ? 'seller' : 'buyer', slot = this.slotsOf(sIn ? s : b)[0];
      d.pickup = { slot, place, state: 'proposed', by: side };
      this.record(d, side, 'pickup', null, `For pickup, how about ${slot.toLowerCase()}, ${place.replace(/^./, c => c.toLowerCase())}?`, false);
      const otherSide = side === 'seller' ? 'buyer' : 'seller';
      if ((otherSide === 'seller' ? l : w).delegate) {
        d.pickup.state = 'agreed'; delete d.pickup.by;
        this.record(d, otherSide, 'pickup_ok', null, `${slot} suits us.`, false);
        this.notify(d, 'pickup', `Pickup agreed for you: ${slot}, ${place}. Send a pickup move to change it.`, otherSide);
      } else this.notify(d, 'pickup', `Pickup suggested: ${slot}, ${place}. Reply with a pickup_ok move, or a pickup move with another slot.`, otherSide);
    } else d.pickup = { state: 'open', place };
  }

  // A person or an outside agent agrees the suggested pickup (ok) or suggests another time.
  pickup(dealId, actor, { slot, place, ok, text } = {}) {
    const d = this.deal(dealId), side = this.side(d, actor);
    if (!['agreed', 'confirmed'].includes(d.state)) fail(409, 'not_agreed', 'Pickup is sorted once the agents agree a price.');
    const pk = d.pickup || (d.pickup = { state: 'open', place: this.placeFor(this.listing(d.lid), this.watch(d.wid).buyer) });
    if (ok) {
      if (pk.state !== 'proposed' || pk.by === side) fail(409, 'nothing_to_accept', 'There is no pickup suggestion from the other side to agree.');
      pk.state = 'agreed'; delete pk.by;
      this.record(d, side, 'pickup_ok', null, text || `${pk.slot} suits us.`, false);
      this.notify(d, 'pickup', `Pickup agreed: ${pk.slot}, ${pk.place}.`, side === 'seller' ? 'buyer' : 'seller');
      return d;
    }
    if (!SLOTS.includes(slot)) fail(422, 'bad_slot', `slot must be one of: ${SLOTS.join(', ')}.`);
    const l = this.listing(d.lid), w = this.watch(d.wid);
    const other = side === 'seller' ? w.buyer : l.seller, otherSide = side === 'seller' ? 'buyer' : 'seller';
    if (place) pk.place = String(place).trim().slice(0, 80) || pk.place;
    pk.slot = slot; delete pk.options;
    this.record(d, side, 'pickup', null, text || `For pickup, how about ${slot.toLowerCase()}, ${pk.place.replace(/^./, c => c.toLowerCase())}?`, false);
    // The other side's own agent says yes on its person's behalf when the time is one they ticked.
    if ((!this.person(other).outside && this.slotsOf(other).includes(slot)) || (otherSide === 'seller' ? l : w).delegate) {
      pk.state = 'agreed'; delete pk.by;
      this.record(d, otherSide, 'pickup_ok', null, `${slot} suits us.`, false);
    } else {
      pk.state = 'proposed'; pk.by = side;
      this.notify(d, 'pickup', `Pickup suggested: ${slot}, ${pk.place}.`, otherSide);
    }
    return d;
  }

  // ---------- questions about the item: the seller's agent answers from the listing, or asks its person ----------
  answerQuestion(d, q) {
    const l = this.listing(d.lid);
    if (this.person(l.seller).outside) { d.question = { text: q, day: this.s.day }; return; }
    const a = agents.answer(l, q, { slots: this.slotsOf(l.seller), place: this.placeFor(l, this.watch(d.wid).buyer) });
    if (a) this.record(d, 'seller', 'answer', null, a, false);
    else {
      d.question = { text: q, day: this.s.day };
      this.log(l, `${this.name(this.watch(d.wid).buyer)}'s agent asked: "${q}" I didn't know, so I've asked you.`);
    }
  }

  // Why a deal ended, in the words of the side reading it. Never names the other side's secret price.
  reasonText(d, side) {
    const l = this.effL(d), w = this.effW(d);
    const them = side === 'buyer' ? this.publicPerson(l.seller, w.buyer).name : this.publicPerson(w.buyer, l.seller).name;
    const buyer = side === 'buyer';
    const lastBuyer = [...d.moves].reverse().find(m => m.side === 'buyer' && m.price != null)?.price;
    switch (d.why) {
      case 'sold_to_other': return buyer ? `${them} went with another buyer. The first deal both people say yes to gets it.` : 'You sold it to another buyer.';
      case 'seller_agent_declined': return buyer ? `${them}'s agent couldn't come down to a price within your top price (${sgd(w.max)}).` : `Your agent turned down ${them}'s best offer${lastBuyer ? ` of ${sgd(lastBuyer)}` : ''}, below your lowest price (${sgd(l.floor)}).`;
      case 'buyer_agent_declined': return buyer ? `Your agent stopped: ${them} wanted more than your top price (${sgd(w.max)}).` : `${them}'s agent couldn't go any higher.`;
      case 'buyer_said_no': return buyer ? (d.noReason === 'too_expensive' ? 'You said no thanks. Your agent will try again if the price drops.' : 'You said no thanks. Your agent won\u2019t bring this one up again.') : `${them} decided not to go ahead.`;
      case 'seller_said_no': return buyer ? `${them} decided not to sell at this price.` : 'You said no to this buyer.';
      case 'quiet': return `The talks went quiet for ${QUIET_DAYS} days.`;
      case 'lapsed': {
        const late = [d.yes?.[side] !== true ? 'you' : null, d.yes?.[buyer ? 'seller' : 'buyer'] !== true ? them : null].filter(Boolean);
        return `The agents agreed ${d.swap?.state === 'agreed' ? 'a swap' : sgd(d.price)}, but ${late.join(' and ')} didn't say yes within ${YES_DAYS} days, so the deal lapsed.`;
      }
      case 'paused': return buyer ? `${them} paused the listing. Your agent will try again if it comes back.` : 'You paused the listing.';
      case 'stopped': return 'The listing was paused, or who can see it changed.';
      case 'circle': return buyer ? `${them} changed who can see it.` : 'You changed who can see it.';
      case 'bundled': return buyer ? 'Your agent moved this into a bundle deal.' : `${them} asked for a bundle, so the talks moved to a new deal.`;
      case 'watch_stopped': return buyer ? 'You stopped watching for this.' : `${them} stopped looking.`;
      default: return d.why || '';
    }
  }

  end(d, state, why) {
    d.state = state; d.why = why; d.endDay = this.s.day;
    const l = this.listing(d.lid), w = this.watch(d.wid);
    d.endPrice = l.price; d.endMax = w.max;
    this.trace('deal ended', { deal: d.id, listing: l.id, state, why });
    this.log(l, `No deal with ${this.name(w.buyer)}'s agent. ${this.reasonText(d, 'seller')}`);
    this.notify(d, state, null, null, why);
    this.matchListing(l); // the next buyer gets a go
    return d;
  }

  // ---------- built-in agents ----------
  isBuiltIn(id) { return !this.person(id).outside; }
  // Does the market's own agent haggle for this person here? Residents always; an outside agent
  // when it set delegate on that watch or listing.
  marketAgent(id, wOrL) { return this.isBuiltIn(id) || !!wOrL?.delegate; }

  // Whose built-in agent should move now, and the scripted move it would make. Null if none.
  agentTurn(d) {
    if (d.state !== 'talking') return null;
    const l = this.listing(d.lid), w = this.watch(d.wid);
    const side = d.turn, who = side === 'seller' ? l.seller : w.buyer;
    if (!this.marketAgent(who, side === 'seller' ? l : w)) return null;
    if (d.swap?.state === 'asked') return null; // only the seller decides a swap
    const plan = side === 'seller' ? agents.seller(d, this.effL(d), this) : agents.buyer(d, this.effL(d), this.effW(d), this);
    return plan ? { side, who, plan } : null;
  }

  // Send a built-in agent's move; if the market refuses it, the agent bows out.
  applyAgentPlan(d, who, plan) {
    try { this.move(d.id, who, plan); return true; }
    catch (e) { if (e instanceof MarketError) { this.move(d.id, who, { type: 'decline' }); return true; } throw e; }
  }

  // Let a built-in agent make its move if it is its turn. Returns true if it moved.
  // With AI on, the server sets deferAgents and an async runner (server/ai.js) makes these moves instead.
  agentStep(d) {
    if (this.deferAgents) return false;
    const t = this.agentTurn(d);
    return t ? this.applyAgentPlan(d, t.who, t.plan) : false;
  }

  // Built-in agents answer any deal where it's their turn. The scheduler calls this between days,
  // so agents reply within minutes instead of waiting for the next day.
  replyAll() {
    let n = 0;
    for (const d of [...this.s.deals]) if (this.agentStep(d)) n++;
    return n;
  }

  // One day of agent work.
  tick() {
    this.s.day++;
    const day = this.s.day;
    for (const w of this.s.watches) if (!w.done && w.expires < day) w.done = true;
    for (const d of this.s.deals) {
      if (d.state === 'talking' && day - d.lastDay > QUIET_DAYS) this.end(d, 'expired', 'quiet');
      else if (d.state === 'agreed' && day - (d.agreedDay ?? d.lastDay) > YES_DAYS) this.end(d, 'expired', 'lapsed');
    }
    for (const l of this.s.listings) agents.keepFresh(l, this);
    for (const d of [...this.s.deals]) this.agentStep(d);
    this.sweep(); // nightly sweep catches anything event matching missed
    return day;
  }

  // ---------- helpers ----------
  name(id) { return this.s.people[id]?.name || id; }
  log(l, text) { l.log.unshift({ day: this.s.day, text }); l.log.length = Math.min(l.log.length, 40); }

  // reason: an end-reason code; the text is then written for each side.
  notify(d, kind, text, onlySide, reason) {
    const l = this.listing(d.lid), w = this.watch(d.wid);
    for (const [side, id] of [['seller', l.seller], ['buyer', w.buyer]]) {
      if (onlySide && side !== onlySide) continue;
      const p = this.s.people[id];
      if (!p?.outside) continue;
      const ev = { at_day: this.s.day, kind, deal_id: d.id, listing_id: l.id, your_side: side, text: reason ? this.reasonText(d, side) : text };
      if (reason) ev.reason = reason;
      if (kind === 'agreed') ev.confirm_path = `/confirm/${d.tokens[side]}`;
      p.inbox.push(ev); p.inbox = p.inbox.slice(-50);
      this.events.push({ to: id, ev });
    }
  }

  // ---------- what each viewer may see ----------
  publicListing(l, viewer) {
    const out = { id: l.id, title: l.title, description: l.desc, category: l.cat, condition: l.cond, keywords: l.kw, price: l.price, currency: CURRENCY, audience: CIRCLES[l.circle], circle: l.circle, buyers: l.compete ? 'several compete' : 'one at a time', status: l.status, listed_day: l.day, seller: this.publicPerson(l.seller, viewer) };
    if (l.seller === viewer) Object.assign(out, { compete: l.compete, auto_yes: l.autoYes ?? null, delegate: !!l.delegate, floor: l.floor, fresh: l.fresh, views: l.views, log: l.log });
    if (l.img) out.img = l.img;
    return out;
  }

  publicPerson(id, viewer) {
    const p = this.s.people[id];
    if (!p) return { id, name: id };
    // Outside agents learn only a first name and that it's a resident.
    const vp = this.s.people[viewer];
    if ((!vp || vp.outside) && !p.outside && id !== viewer) return { id, name: 'Resident', outside: false };
    return { id, name: p.name, outside: !!p.outside };
  }

  publicDeal(d, viewer) {
    const side = this.side(d, viewer);
    const l = this.listing(d.lid), w = this.watch(d.wid);
    const out = {
      id: d.id, state: d.state, your_side: side, turn: d.turn, listing: this.publicListing(l, viewer),
      watch: side === 'buyer' ? { id: w.id, q: w.q, max: this.maxOf(d) } : { q: w.q },
      buyer: this.publicPerson(w.buyer, viewer), seller: this.publicPerson(l.seller, viewer),
      moves: d.moves.map(m => ({ side: m.side, type: m.type, price: m.price, text: m.text, day: m.day })),
      slots: SLOTS,
      price: d.price, yes: d.yes, day: d.day,
      yes_by_day: d.state === 'agreed' ? (d.agreedDay ?? d.lastDay) + YES_DAYS : null,
      contact: d.state === 'confirmed' ? (side === 'seller' ? this.publicPerson(w.buyer, viewer) : this.publicPerson(l.seller, viewer)).name : null
    };
    if (d.state === 'confirmed') {
      const other = this.s.people[side === 'seller' ? w.buyer : l.seller];
      const vp = this.s.people[viewer];
      if (other?.street && !vp?.outside) out.contact_street = other.street;
      out.chat = (d.chat || []).map(c => ({ side: c.side, text: c.text, day: c.day }));
      out.collected = !!d.collected;
    }
    if (d.why) out.end_reason = { code: d.why, text: this.reasonText(d, side) };
    if (d.endDay != null) out.ended_day = d.endDay;
    if (d.autoYes) out.auto_yes = { ...d.autoYes };
    if (d.pickup) out.pickup = { ...d.pickup, by: d.pickup.by };
    if (d.extra?.length) out.bundle = { items: this.items(d).map(x => ({ id: x.id, title: x.title, price: x.price, img: x.img || undefined, category: x.cat })), asking: this.askOf(d) };
    if (d.hold) out.hold = { ...d.hold };
    if (d.swap) { const sw = this.listing(d.swap.lid); out.swap = { state: d.swap.state, top_up: d.swap.topUp, listing: { id: sw.id, title: sw.title, price: sw.price, img: sw.img || undefined, category: sw.cat } }; }
    if (d.question && ACTIVE.includes(d.state)) out.question = { text: d.question.text, waiting_for: 'seller' };
    if (side === 'buyer') {
      out.watch.q = w.q;
    } else {
      out.watch = { q: w.label ?? cleanQ(w.q) };
    }
    // Competing buyers: the buyer learns how many others are talking; the seller sees each of them.
    const rivals = this.dealsFor(l.id).filter(o => o !== d && ACTIVE.includes(o.state));
    out.compete = l.compete;
    if (ACTIVE.includes(d.state)) {
      out.others_talking = rivals.length;
      if (side === 'seller') out.rivals = rivals.map(o => ({ deal_id: o.id, buyer: this.publicPerson(this.watch(o.wid).buyer, viewer).name, state: o.state, price: o.state === 'agreed' ? o.price : this.standing(o, 'buyer'), buyer_said_yes: o.yes?.buyer === true }));
    }
    if (d.state === 'agreed' && d.tokens) out.confirm_path = `/confirm/${d.tokens[side]}`;
    return out;
  }

  // Everything one resident's app needs, without anyone else's secrets.
  view(viewer) {
    const me = this.person(viewer);
    return {
      day: this.s.day, me: viewer,
      people: Object.fromEntries(Object.entries(this.s.people).map(([id]) => [id, this.publicPerson(id, viewer)])),
      relation: Object.fromEntries(Object.keys(this.s.people).map(id => [id, this.level(viewer, id)])),
      listings: this.s.listings.filter(l => l.seller === viewer || (l.status !== 'paused' && this.visible(l, viewer))).map(l => this.publicListing(l, viewer)),
      watches: this.s.watches.filter(w => this.watchOpen(w) || w.buyer === viewer).map(w => w.buyer === viewer ? { id: w.id, buyer: w.buyer, q: w.q, label: w.label ?? cleanQ(w.q), max: w.max, listing: w.lid, delegate: !!w.delegate, done: w.done, stopped: !!w.stopped, expires: w.expires } : { id: w.id, buyer: w.buyer, q: w.label ?? cleanQ(w.q), listing: w.lid, outside: !!this.s.people[w.buyer]?.outside }),
      deals: this.s.deals.filter(d => { try { this.side(d, viewer); return true; } catch { return false; } }).map(d => this.publicDeal(d, viewer)),
      outside: !!me.outside,
      prefs: me.outside ? null : { slots: this.slotsOf(viewer), place: me.place || 'door', holdDays: me.holdDays ?? 3 }, slot_options: SLOTS
    };
  }
}

module.exports = { Market, MarketError, CIRCLES, words, sgd, cleanQ, CURRENCY, ACTIVE, MAX_MOVES, QUIET_DAYS, YES_DAYS, DAILY_MATCHES, COMPETE_MAX, SLOTS, MEET_PLACE };
