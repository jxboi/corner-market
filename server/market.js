// Corner market core: shared store, audience rules, matching and the deal room.
// Pure logic, no I/O. server.js wraps it in HTTP and saves it to disk.
'use strict';
const crypto = require('node:crypto');
const agents = require('./agents');
const { SLOTS, DEFAULT_SLOTS, SLOT_HOURS, MEET_PLACE, suggestTime, timeIn, clockTime, slotAt, sayTime, sayPlace, cleanSpot } = require('./pickup');
const alerts = require('./alerts');
const protect = require('./protect');
const { banned } = require('./banned');

const CIRCLES = { 1: 'Family only', 2: 'Friends and family', 3: 'My street', 4: 'Whole neighbourhood' };
const LEVEL = { family: 1, friend: 2 };
const MAX_MOVES = 6;          // per side, per deal
const QUIET_DAYS = 2;         // a talking deal expires after this many days with no move
const YES_DAYS = 2;           // a ready deal lapses if nobody says yes (or the second yes doesn't come) within this many days
const DAILY_MATCHES = 3;      // new matches per watch per day
const WATCH_DAYS = 14;
// A deal's stages. Agents only ever show interest: nothing before `confirmed` commits anyone.
//   spotted    Watching: the buyer's agent found a match and told its person. The seller knows nothing yet.
//   talking    Interested: the agents chat about condition, price and pickup, subject to their people's OK.
//   ready      Price: a likely price is on the table, and each person decides.
//   pickup     Place and time: both people said yes to the price. The item is held for this buyer while each
//              person confirms where and when. The two people can message each other from here on.
//   confirmed  Agreed: both people said yes to the price, and to the place and time.
const ACTIVE = ['talking', 'ready', 'pickup'];
const DECIDING = ['ready', 'pickup']; // waiting for people, not agents
const PICKUP_DAYS = 14;       // how far ahead a pickup can be
const CHAT_KEEP = 200;        // messages kept between the two people, per deal

class MarketError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const fail = (status, code, msg) => { throw new MarketError(status, code, msg); };

// Condition is one of these five, the same list Carousell uses. Best first.
const CONDITIONS = ['Brand new', 'Like new', 'Lightly used', 'Well used', 'Heavily used'];
const PHOTOS_MAX = 5; // per listing, the main one included
const PHOTO_MAX = 1_500_000; // characters of data URL, about 1.1 MB of image
// A photo must be a data:image URL under the size cap. Refuse instead of quietly dropping it.
const photo = img => {
  if (img == null || img === '') return null;
  if (typeof img !== 'string' || !/^data:image\/(jpeg|png|webp|gif);base64,/.test(img)) fail(422, 'bad_photo', 'The photo must be a JPEG, PNG, WebP or GIF.');
  if (img.length > PHOTO_MAX) fail(413, 'photo_too_large', 'That photo is too large. Try a smaller one.');
  return img;
};
// Short text (condition detail) is cut at a natural break, never mid-word: "Used - good, with a small crac" -> "Used - good".
const clipPhrase = (s, n) => {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, n + 1), at = Math.max(...[...cut.matchAll(/[,;:.(\u2013\u2014]|\s-\s/g)].map(m => m.index), 0);
  return (at >= 4 ? cut.slice(0, at) : cut.slice(0, Math.max(cut.lastIndexOf(' '), 0)) || s.slice(0, n)).replace(/[\s,;:.(-]+$/, '');
};
// Outside agents, AI models and older saved listings describe condition in their own words. Pick the nearest of
// the five, never a better one than the words support, and hand back any detail so it isn't lost.
const VAGUE = /\b(?:used|good|very|great|fair|ok|okay|condition|quality|brand|like|as|new|nearly|light|lightly|well|heavy|heavily|some|normal|general|wear|worn|signs|of|and|in|a|with|item|excellent|mint|unused|never|poor)\b/gi;
function toCondition(text) {
  const said = clipPhrase(text, 200), exact = CONDITIONS.find(c => c.toLowerCase() === said.toLowerCase());
  if (exact) return { cond: exact, detail: '' };
  const t = said.toLowerCase(), claim = t.replace(/\b(?:no|not|without|isn['\u2019]t)\s+(?:any\s+)?[\w-]+(?:\s+new)?/g, ' ')
    .replace(/\b(?:small|slight|minor|tiny|hairline)\s+\w+/g, 'some wear');
  const cond = /\b(?:not working|doesn['\u2019]?t work|no longer works)\b/.test(t) || /\b(?:heav(?:y|ily)|fault|faulty|broken|crack(?:ed)?|damaged?|poor|for parts|spares|torn)\b/.test(claim) ? 'Heavily used'
    : /\b(?:well[- ](?:used|worn|loved)|played with|some wear|needs)\b/.test(claim) ? 'Well used'
    : /\b(?:like|as|nearly|almost|good as) new\b|\b(?:mint|(?:used|worn|read) once)\b/.test(claim) ? 'Like new'
    : /\bbrand[- ]new\b|^\s*(?:new|unused|sealed|never used)\b/.test(claim) ? 'Brand new'
    : /\b(?:good|excellent|great|clean|light(?:ly)?|barely|hardly|few times|twice|(?:works|plays) well)\b/.test(claim) ? 'Lightly used'
    : 'Well used';
  return { cond, detail: /[a-z0-9]/i.test(said.replace(VAGUE, '')) ? said : '' };
}
// The description with that detail at the end, unless it already says it.
const withDetail = (desc, detail) => !detail || String(desc).toLowerCase().includes(detail.toLowerCase()) ? desc
  : `${desc}${desc && !/[.!?]\s*$/.test(desc) ? '.' : ''} ${detail[0].toUpperCase()}${detail.slice(1)}${/[.!?]$/.test(detail) ? '' : '.'}`.trim();
const words = s => String(s ?? '').toLowerCase().match(/[a-z]+/g) || [];
// The same for finding things, where "ps5", "v8" and "s22" are names: they're kept whole, and only they lead to a PS5.
const terms = s => (String(s ?? '').toLowerCase().match(/[a-z0-9]*[a-z][a-z0-9]*/g) || []).flatMap(x => /^\d/.test(x) ? [x, ...x.match(/[a-z]+/g)] : [x]);
const wantTerms = s => terms(s).filter(x => x.length > 2 || /\d/.test(x));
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
// Markets saved by an earlier version. `agreed` was the agents' price before anyone had said yes to it.
function migrate(s) {
  // Saved when condition was free text. Runs on whatever isn't one of the five, so it does nothing the next time.
  for (const l of s.listings || []) if (!CONDITIONS.includes(l.cond)) {
    const { cond, detail } = toCondition(l.cond);
    l.log?.push({ day: s.day, who: 'agent', text: `Condition is now picked from a list. I chose "${cond}"${detail ? ` and kept "${detail}" in the description` : ''}. Edit the listing if that's not right.` });
    l.desc = withDetail(l.desc || '', detail); l.cond = cond;
  }
  if ((s.v || 1) < 3) {
    // Agents used to settle a pickup before anyone had said yes to the price. That's now its own step, after it.
    for (const d of s.deals || []) if (d.state === 'ready' || d.state === 'agreed') delete d.pickup;
  }
  if ((s.v || 1) < 4) {
    // Sellers used to take one buyer at a time or let up to three compete, and agents could say yes for people.
    for (const l of s.listings || []) { delete l.compete; delete l.autoYes; }
    for (const w of s.watches || []) delete w.autoYes;
  }
  if ((s.v || 1) >= 2) { s.v = 4; return; }
  for (const d of s.deals || []) if (d.state === 'agreed') { d.state = 'ready'; d.readyDay = d.agreedDay ?? d.lastDay; }
  s.v = 4;
}
// Deals saved before end reasons existed ended without a `why`. Work it out from what they do hold,
// so a deal the agents agreed never shows as a bare "No deal".
function missingWhy(d) {
  if (d.why || ['spotted', ...ACTIVE, 'confirmed'].includes(d.state)) return d.why;
  if (d.state === 'withdrawn') return 'stopped';
  if (d.state === 'expired') return d.price != null ? 'lapsed' : 'quiet';
  for (const side of ['seller', 'buyer']) if (d.yes?.[side] === false) return `${side}_said_no`;
  const last = d.moves.at(-1);
  return last?.type === 'decline' ? `${last.side}_agent_declined` : 'sold_to_other';
}
const NOT_SURE = 'Not sure';
const token = () => crypto.randomBytes(18).toString('base64url');
const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');

class Market {
  constructor(state, { trace = () => {}, deferAgents = false, aiChecks = false, now = Date.now } = {}) {
    this.s = state;
    this.now = now; // the real clock, in ms
    const lined = (state.v || 1) < 4; // saved when buyers could be left waiting in line
    migrate(state);
    for (const d of state.deals || []) { const why = missingWhy(d); if (why) d.why = why; }
    this.deferAgents = deferAgents; // true when AI agents move from an async runner instead of inline
    this.aiChecks = aiChecks; // true when the async runner picks the protective questions with AI
    this.trace = trace; // (event, fields) for server logs: ids and states only, never prices
    this.events = []; // outbound notifications for outside agents, drained by the server
    if (lined) this.startWaiting();
  }

  // Nobody waits in line any more: buyers left waiting by an earlier version start now.
  startWaiting() {
    for (const d of [...this.s.deals || []]) if (d.waiting) { if (d.state === 'spotted' && this.listing(d.lid).status === 'live') this.begin(d); else delete d.waiting; }
    for (const w of [...this.s.watches || []]) if (w.lid && this.watchOpen(w)) this.matchWatch(w);
  }

  // ---------- people, agents, audience ----------
  person(id) { return this.s.people[id] || fail(404, 'no_person', 'Unknown person'); }

  // How close b is to a, as a sees it: 0 self, 1 family, 2 friend, 3 same street, 4 neighbourhood.
  // Someone a person added themselves (`by`) counts one way only: calling you family never opens your things to them.
  level(a, b) {
    if (a === b) return 0;
    const pa = this.s.people[a], pb = this.s.people[b];
    if (!pa || !pb) return 4;
    if (pa.outside || pb.outside) return 4; // outside agents only ever count as neighbourhood
    let best = 4;
    for (const c of this.s.circles) {
      if ((c.a === a && c.b === b) || (c.a === b && c.b === a && !c.by)) best = Math.min(best, LEVEL[c.level]);
    }
    if (best > 3 && pa.street && pa.street === pb.street) best = 3;
    return best;
  }

  visible(listing, viewer) {
    return listing.seller === viewer || this.level(listing.seller, viewer) <= listing.circle;
  }

  // Who this person calls family or a friend. It decides who sees what they list for friends and family, and
  // the other person isn't told. No level takes them off again.
  setCircle(id, { person: other, level = null } = {}) {
    const p = this.person(id), o = this.person(other);
    if (p.outside || o.outside) fail(403, 'person_only', 'Friends and family are for residents.');
    if (id === other) fail(422, 'bad_person', 'Pick someone else.');
    if (level !== null && !Object.hasOwn(LEVEL, level)) fail(422, 'bad_level', 'level must be family, friend or null.');
    this.s.circles = this.s.circles.flatMap(c => {
      if (c.a === id && c.b === other) return c.by ? [] : [{ a: other, b: id, level: c.level, by: other }]; // theirs stays as it was
      if (c.a === other && c.b === id && !c.by) return [{ ...c, by: other }];
      return [c];
    });
    if (level) this.s.circles.push({ a: id, b: other, level, by: id });
    this.trace('circle changed', { person: id, level: level || 'none' });
    for (const l of this.s.listings.filter(l => l.seller === id && l.status === 'live' && l.circle < 4)) {
      this.endAll(l, 'withdrawn', 'circle', d => !this.visible(l, this.watch(d.wid).buyer));
      this.matchListing(l);
    }
    return { person: other, level };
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
    this.allowed(b.title, b.desc ?? b.description);
    const { cond, detail } = toCondition(b.cond ?? b.condition ?? '');
    const l = {
      id: ++this.s.seq, seller,
      title: String(b.title || '').trim().slice(0, 100) || fail(422, 'bad_title', 'A listing needs a title.'),
      desc: withDetail(String(b.desc ?? b.description ?? '').slice(0, 1000), detail),
      cat: String(b.cat ?? b.category ?? 'Other').slice(0, 40),
      cond,
      kw: Array.isArray(b.kw ?? b.keywords) ? (b.kw ?? b.keywords).slice(0, 8).map(x => String(x).toLowerCase().slice(0, 30)) : [],
      img: photo(b.img),
      price, floor, circle, status: 'live', fresh: !p.outside && b.fresh !== false,
      delegate: !!p.outside && !!b.delegate,
      day: this.s.day, views: 0, log: []
    };
    // What the seller's agent asked while writing this. Answers the description doesn't have yet are kept with it.
    const raw = Array.isArray(b.questions) ? b.questions : [], asked = protect.ownQuestions(raw);
    if (asked.length) l.asked = asked;
    for (const c of asked) {
      const a = raw.find(x => protect.clip(x?.q, 90) === c.q)?.answer;
      if (![...c.options, NOT_SURE].includes(a)) continue;
      this.allowed(l.title, /^y(?:es|ep|eah|up)\b/i.test(a) ? `${c.q.replace(/\?/g, '')}: ${a}` : a);
      this.keepFact(l, c.id, c, a, protect.judge(c, a));
    }
    this.s.listings.push(l);
    this.trace('listing created', { listing: l.id, seller, circle, photo: !!l.img });
    this.log(l, `Listed to ${CIRCLES[circle].toLowerCase()}. I'll keep an eye on it.`);
    this.matchListing(l);
    return l;
  }

  // Some things can't be sold here, whoever lists them (server/banned.js).
  allowed(title, desc) { const no = banned(`${title || ''}. ${desc || ''}`); if (no) fail(422, 'not_allowed', no.text); }

  // More photos of one listing. `img` is always the main one, and the only one sent with every view; the rest
  // are fetched when someone opens the item. Photo 0 is the main one.
  photosOf(l) { return [...(l.img ? [{ id: 0, img: l.img }] : []), ...(l.more || [])]; }
  ownForPhotos(actor, id) {
    const l = this.listing(id);
    if (l.seller !== actor) fail(403, 'not_yours', 'Only the seller can change this listing.');
    if (l.status === 'sold') fail(409, 'sold', 'This listing is sold.');
    return l;
  }
  addPhoto(actor, id, b) {
    const l = this.ownForPhotos(actor, id), img = photo(b.img);
    if (!img) fail(422, 'bad_photo', 'The photo must be a JPEG, PNG, WebP or GIF.');
    if (this.photosOf(l).length >= PHOTOS_MAX) fail(409, 'too_many_photos', `A listing can have ${PHOTOS_MAX} photos.`);
    if (!l.img) l.img = img; else (l.more ||= []).push({ id: ++this.s.seq, img });
    return l;
  }
  removePhoto(actor, id, pid) {
    const l = this.ownForPhotos(actor, id);
    if (!this.photosOf(l).some(p => p.id === +pid)) fail(404, 'no_photo', 'No photo with that id.');
    // Without its main photo, a listing leads with the next one.
    if (+pid === 0) l.img = l.more?.shift()?.img || null;
    else l.more = l.more.filter(p => p.id !== +pid);
    return l;
  }

  updateListing(actor, id, b) {
    const l = this.listing(id);
    if (l.seller !== actor) fail(403, 'not_yours', 'Only the seller can change this listing.');
    if (l.status === 'sold') fail(409, 'sold', 'This listing is sold.');
    if (l.removed) fail(409, 'removed', 'This listing was removed.');
    // Taking it off for good: an agreed deal has to be called off first, so nobody is left waiting at a pickup.
    const agreed = b.removed === true && this.s.deals.find(d => d.state === 'pickup' && this.uses(d).includes(l.id));
    if (agreed) {
      const buyer = this.watch(agreed.wid).buyer, other = buyer === actor ? this.listing(agreed.lid).seller : buyer;
      fail(409, 'deal_open', `You agreed a price with ${this.publicPerson(other, actor).name}. Call that off first.`);
    }
    if ('fresh' in b) { l.fresh = !!b.fresh; this.log(l, l.fresh ? 'Keep-it-fresh switched on.' : 'Keep-it-fresh switched off. I\u2019ll leave the price alone.'); }
    if ('title' in b || 'desc' in b || 'description' in b) this.allowed(b.title ?? l.title, b.desc ?? b.description ?? l.desc);
    // Check prices first, so a bad edit changes nothing.
    const price = 'price' in b ? Math.round(+b.price) : l.price;
    const floor = 'floor' in b ? Math.round(+b.floor) : l.floor;
    if (!(price > 0)) fail(422, 'bad_price', 'Price must be more than S$0.');
    if (!(floor > 0)) fail(422, 'bad_floor', 'Lowest price must be more than S$0.');
    if (floor > price) fail(422, 'floor_above_price', `Your lowest price (${sgd(floor)}) is above your asking price (${sgd(price)}). Lower it, or raise the price.`);
    if ('circle' in b && !CIRCLES[+b.circle]) fail(422, 'bad_circle', 'circle must be 1 (family), 2 (friends), 3 (street) or 4 (neighbourhood).');
    if ('title' in b && !String(b.title).trim()) fail(422, 'bad_title', 'A listing needs a title.');

    const was = `${l.title}|${l.desc}|${l.cond}`;

    if ('status' in b && ['live', 'paused'].includes(b.status) && b.status !== l.status) {
      l.status = b.status;
      this.log(l, l.status === 'live' ? 'Relisted. Buyers whose talks I stopped get another go.' : 'Paused. Hidden from buyers.');
      if (l.status === 'paused') this.endAll(l, 'withdrawn', 'paused');
    }
    if (b.removed === true) {
      l.removed = true; l.status = 'paused';
      this.log(l, 'Removed.');
      this.endAll(l, 'withdrawn', 'paused');
    }
    if ('delegate' in b && this.person(l.seller).outside) l.delegate = !!b.delegate;
    if ('title' in b) l.title = String(b.title).trim().slice(0, 100);
    if ('desc' in b || 'description' in b) l.desc = String(b.desc ?? b.description).slice(0, 1000);
    if ('cat' in b || 'category' in b) l.cat = String(b.cat ?? b.category).slice(0, 40);
    if ('cond' in b || 'condition' in b) { const c = toCondition(b.cond ?? b.condition); l.cond = c.cond; l.desc = withDetail(l.desc, c.detail); }
    if (price !== l.price) this.log(l, `You changed the price from ${sgd(l.price)} to ${sgd(price)}.`);
    if (floor !== l.floor) this.log(l, `You changed your lowest price to ${sgd(floor)}.`);
    if ('fact' in b) this.tellFact(l, b.fact);
    // Answers given about an older description may no longer hold.
    else if (`${l.title}|${l.desc}|${l.cond}` !== was) {
      delete l.facts;
      // The new words may answer one of the agent's own questions: "no lid" settles the one about the lid.
      const words = s => new Set(s.toLowerCase().match(/[a-z]{3,}/g) || []), before = words(was), now = words(`${l.title} ${l.desc}`);
      if (l.asked) l.asked = l.asked.filter(c => ![...words(c.short)].some(w => now.has(w) && !before.has(w)));
    }
    const cut = price < l.price;
    if (price !== l.price) l.firstPrice ??= l.price;
    l.price = price; l.floor = floor;
    if (cut) for (const d of this.dealsFor(l.id)) this.followCut(d);
    if ('circle' in b && +b.circle !== l.circle && !this.person(l.seller).outside) {
      l.circle = +b.circle;
      this.log(l, `Now shown to ${CIRCLES[l.circle].toLowerCase()}.`);
      // Buyers who can no longer see it stop talking.
      this.endAll(l, 'withdrawn', 'circle', d => !this.visible(l, this.watch(d.wid).buyer));
    }
    this.matchListing(l);
    return l;
  }

  // The seller lowered the asking price while a deal was ready: nobody is left on an older, higher price.
  // The buyer's yes still counts (it only got cheaper). The seller's yes was to the old price, so they decide again.
  followCut(d) {
    if (d.state !== 'ready' || d.swap?.state === 'agreed') return;
    const ask = this.askOf(d);
    if (!(d.price > ask)) return;
    d.price = ask; d.readyDay = this.s.day;
    d.yes = { seller: null, buyer: d.yes?.buyer === true ? true : null };
    this.record(d, 'seller', 'counter', ask, `The asking price has come down, so ${sgd(ask)} is the likely price now.`, false);
    this.notify(d, 'ready', `The asking price dropped, so the likely price is now ${sgd(ask)}, subject to both people's OK.`);
    this.answerForPerson(d, 'buyer'); this.answerForPerson(d, 'seller');
    this.maybeConfirm(d, 'seller');
    if (d.state === 'ready') { if (d.yes.buyer) this.alert(d, 'seller', 'offer'); else this.alert(d, 'buyer', 'ready'); }
  }

  // A watch is what a buyer's agent hunts for. Matches are only shown to the buyer, who taps "I'm interested"
  // to start the agents chatting. With b.listing it is pinned to one listing: that tap is the interest.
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
    // Going for one listing replaces the note that a wider watch had spotted it.
    if (pin) for (const d of this.dealsFor(pin.id)) if (d.state === 'spotted' && this.watch(d.wid).buyer === buyer) this.drop(d);
    const w = {
      id: ++this.s.seq, buyer, q, label: cleanQ(q), max, lid: pin ? pin.id : null,
      words: (Array.isArray(b.words) && b.words.length ? b.words : wantTerms(cleanQ(q))).slice(0, 12).map(x => String(x).toLowerCase()),
      cat: String(b.cat ?? b.category ?? '').slice(0, 40),
      ask: String(b.ask || '').trim().slice(0, 200) || null,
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
        this.dropSpotted(w);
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
      if (!w.lid) w.words = wantTerms(w.label).slice(0, 12);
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
    const qs = terms(q);
    return this.s.listings.filter(l => l.status === 'live' && this.visible(l, viewer)
      && (!qs.length || qs.some(x => terms(`${l.title} ${l.desc} ${l.cat} ${l.kw.join(' ')}`).includes(x)))
      && (!max || l.price <= +max));
  }

  // ---------- matching ----------
  wordScore(l, w) {
    const lw = new Set(terms(`${l.title} ${l.desc} ${l.cat} ${l.kw.join(' ')}`)), own = new Set(terms(w.label ?? cleanQ(w.q)));
    let s = 0, said = false;
    // The buyer's own words count for more than the ones their agent added to widen the search.
    for (const x of w.words) if (lw.has(x)) { if (own.has(x)) { said = true; s += 2; } else s += 1; }
    // "Office chair" widened with "seat" must not find a car seat: an added word alone only counts for the same kind of thing.
    if (!said && w.cat && l.cat && w.cat !== l.cat) return 0;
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

  // Once they've agreed a price on something, their agent stops looking for another.
  watchOpen(w) { return !w.done && w.expires >= this.s.day && !this.s.deals.some(d => d.wid === w.id && d.state === 'pickup'); }
  capLeft(w) { if (w.cap.day !== this.s.day) w.cap = { day: this.s.day, n: 0 }; return w.cap.n < DAILY_MATCHES; }

  // Does this buyer's agent start chatting as soon as it finds something? Demo neighbours' and outside
  // agents do, and so does a watch pinned to one listing. So does a buyer who already showed interest in
  // this listing, when the talks stopped for a reason other than their own choice (say, the price was too
  // far apart and has now moved). For everyone else it only tells them.
  chatsAtOnce(w, l) {
    const p = this.person(w.buyer);
    if (w.lid || p.demo || p.outside) return true;
    const last = l && this.dealsFor(l.id).filter(d => this.watch(d.wid).buyer === w.buyer).at(-1);
    return !!last && !last.quiet && ['seller_agent_declined', 'buyer_agent_declined', 'paused', 'quiet'].includes(last.why);
  }

  candidate(l, w) {
    if (l.status !== 'live' || !this.watchOpen(w) || l.seller === w.buyer || !this.visible(l, w.buyer)) return 0;
    // One deal per buyer per listing, whichever of their watches found it.
    const all = this.dealsFor(l.id).filter(d => this.watch(d.wid).buyer === w.buyer);
    if (all.some(d => [...ACTIVE, 'spotted', 'confirmed'].includes(d.state))) return 0;
    // Tapping "I'm interested" on a listing is a fresh start, whatever happened before.
    const past = w.lid ? all.filter(d => d.id > w.id) : all;
    // "No thanks, not for me" sticks for good.
    if (past.some(d => d.noReason === 'not_for_me')) return 0;
    // Otherwise another go if the seller paused it or the buyer stopped a watch, or once the price
    // has dropped below where it was, or the buyer has raised their top price, since the last talks ended.
    const last = past.at(-1);
    // (Losing it to a sale that was then called off is another go too.)
    if (last && last.state !== 'withdrawn' && last.why !== 'sold_to_other' && !(l.price < (last.endPrice ?? -1)) && !(w.max > (last.endMax ?? Infinity))) return 0;
    return this.score(l, w);
  }

  // A listing changed. Tell the people watching for something like it, and start the agents that chat straight
  // away. Any number of buyers can be interested at once: the seller picks from their offers.
  matchListing(l) {
    const out = [];
    const ranked = this.s.watches.map(w => [w, this.candidate(l, w)]).filter(([w, s]) => s > 0 && this.capLeft(w)).sort((a, b) => b[1] - a[1]);
    for (const [w] of ranked) if (!this.chatsAtOnce(w, l) && this.candidate(l, w)) out.push(this.spot(l, w));
    for (const [w] of ranked) if (this.chatsAtOnce(w, l) && this.candidate(l, w)) out.push(this.open(l, w));
    return out;
  }

  // A watch changed: try every listing it may see, best first, up to the daily cap.
  matchWatch(w) {
    const out = [];
    const ls = this.s.listings.map(l => [l, this.candidate(l, w)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    for (const [l] of ls) { if (!this.capLeft(w)) break; out.push(this.chatsAtOnce(w, l) ? this.open(l, w) : this.spot(l, w)); }
    return out;
  }

  sweep() { for (const l of this.s.listings) this.matchListing(l); }

  newDeal(l, w, state) {
    w.cap.n++;
    const d = { id: ++this.s.seq, lid: l.id, wid: w.id, state, turn: 'buyer', moves: [], day: this.s.day, lastDay: this.s.day, price: null, yes: null, tokens: null };
    this.s.deals.push(d);
    return d;
  }

  // Watching: note the match for the buyer only. No message to the seller.
  spot(l, w) {
    const d = this.newDeal(l, w, 'spotted');
    d.quiet = true; // the seller never hears of this one unless the buyer shows interest
    this.trace('match spotted', { deal: d.id, listing: l.id, buyer: w.buyer });
    return d;
  }

  // Interested: the buyer tapped "I'm interested". Their agent starts chatting.
  interested(dealId, actor) {
    const d = this.deal(dealId);
    if (this.side(d, actor) !== 'buyer') fail(403, 'buyer_only', 'Only the buyer can show interest.');
    if (d.state !== 'spotted') fail(409, 'not_spotted', 'Your agent is already past that step.');
    const w = this.watch(d.wid);
    w.expires = Math.max(w.expires, this.s.day + WATCH_DAYS);
    return this.begin(d);
  }

  open(l, w) { return this.begin(this.newDeal(l, w, 'talking')); }

  // The buyer's agent gets in touch. It asks about condition and passes on its person's question,
  // then sounds out a price. Outside agents open when they like.
  begin(d) {
    const l = this.listing(d.lid), w = this.watch(d.wid);
    d.state = 'talking'; d.day = d.lastDay = this.s.day;
    delete d.quiet; delete d.waiting;
    this.trace('deal opened', { deal: d.id, listing: l.id, buyer: w.buyer });
    this.log(l, `${this.name(w.buyer)}'s agent is interested. We're chatting, nothing is promised.`);
    this.notify(d, 'match', 'New match. The buyer\u2019s agent moves first. Nothing is agreed until both people say yes.');
    if (this.marketAgent(w.buyer, w)) {
      for (const text of agents.openingQuestions(this.person(w.buyer).owner || this.name(w.buyer), w.ask)) this.move(d.id, w.buyer, { type: 'ask', text });
      if (!this.aiChecks) this.askChecks(d);
      this.agentStep(d);
    }
    return d;
  }

  // ---------- looking out for your own person ----------
  // The buyer's agent asks what a careful friend would want to know and the listing doesn't say (server/protect.js).
  // `found` is the AI's version: { questions, usual }. Anything the seller already answered isn't asked again.
  askChecks(d, found) {
    if (d.checks) return;
    d.checks = [];
    if (found?.usual) d.usual = found.usual;
    const items = this.items(d), price = this.askOf(d), many = items.length > 1;
    const add = (l, c) => { const { id, ...x } = c; d.checks.push({ id: `${l.id}:${id}`, to: 'seller', a: null, flag: null, ...x, ...(many ? { short: `${c.short || c.about} (${l.title})`, about: `${c.about} (${l.title})`, q: `${l.title}: ${c.q}` } : {}) }); };
    for (const l of items) for (const [id, f] of Object.entries(l.facts || {})) add(l, { id, ...f });
    // The seller's agent's own open questions come first, then what the buyer's agent thought of.
    const all = found?.questions ? [...(items[0].asked?.length ? protect.openQuestions(items[0]) : []), ...found.questions].map(c => [items[0], c]) : items.flatMap(l => protect.openQuestions(l).map(c => [l, c]));
    const ask = all.slice(0, 3);
    if (!ask.length) return;
    for (const [l, c] of ask) add(l, c);
    const open = d.checks.filter(c => c.a == null);
    this.record(d, 'buyer', 'ask', null, `${open.length > 1 ? 'A few things' : 'One thing'} my person should know first. ${open.map(c => c.q).join(' ')}`, false);
    d.moves.at(-1).check = true;
    const l = this.listing(d.lid), p = this.person(l.seller);
    if (p.demo) for (const c of open) this.settleCheck(d, c, 'I\u2019m not sure, sorry. Best to check at pickup.');
    else this.log(l, `${this.name(this.watch(d.wid).buyer)}'s agent asked: ${open.map(c => `"${c.q}"`).join(' ')} The listing doesn't say, so that one's for you.`);
  }

  // The seller's agent asks what its person would want to know about the buyer, once there's a likely price.
  askBuyer(d) {
    const l = this.listing(d.lid), w = this.watch(d.wid), bp = this.person(w.buyer);
    if (!this.marketAgent(l.seller, l) || d.checks?.some(c => c.to === 'buyer')) return;
    for (const c of protect.buyerQuestions(this.items(d))) {
      const x = { ...c, to: 'buyer', a: null, flag: null };
      (d.checks ||= []).push(x);
      this.record(d, 'seller', 'ask', null, `It\u2019s a big one. ${c.q.replace('Do you', 'Does your person')}`, false);
      d.moves.at(-1).check = true;
      if (bp.demo) this.settleCheck(d, x, c.good);
    }
  }

  // One question answered. The words go to the other side; a tapped answer about the item is kept on the
  // listing too, so the next buyer's agent doesn't have to ask again.
  settleCheck(d, c, text, flag = protect.judge(c, text)) {
    c.a = text; c.flag = flag;
    this.record(d, c.to, 'answer', null, `${c.q} ${text}`, false);
    Object.assign(d.moves.at(-1), { check: true, about: c.id });
    const l = c.to === 'seller' && this.items(d).find(x => c.id.startsWith(`${x.id}:`)), id = l && c.id.slice(`${l.id}:`.length);
    if (l && [...(protect.answersTo(c) || []), NOT_SURE].includes(text)) { this.keepFact(l, id, { ...protect.TOPICS[id], ...(d.extra?.length ? {} : c) }, text, flag); this.shareFact(l, id, d); }
    this.weigh(d, c);
  }
  // An answer in the seller's own words that turned out to admit a problem, read again by the AI (server/ai.js).
  foundBad(d, c) {
    if (c.flag !== 'said' || !['talking', 'ready', 'pickup'].includes(d.state)) return;
    c.flag = 'bad';
    this.weigh(d, c);
  }
  // What an answer changes for the person who hears it.
  weigh(d, c) {
    const flag = c.flag;
    // Bad news once the price is agreed: the buyer hears it at once, and confirms the place and time again knowing it.
    if (d.state === 'pickup' && flag === 'bad' && c.to === 'seller') {
      const pk = d.pickup;
      c.late = true;
      if (pk?.state === 'proposed' && pk.by === 'buyer' && !this.person(this.watch(d.wid).buyer).demo) { pk.state = 'suggested'; delete pk.by; pk.v = (pk.v || 0) + 1; }
      this.alert(d, 'buyer', 'answer');
    }
    if (d.state !== 'ready') return;
    d.readyDay = this.s.day;
    // An offer made before hearing something is wrong isn't an informed one: the person looks again.
    if (flag === 'bad' && c.to === 'seller' && d.yes?.buyer === true && !this.person(this.watch(d.wid).buyer).demo) { d.yes.buyer = null; c.held = true; }
    if (d.state === 'ready' && (flag === 'bad' || !d.checks.some(x => x.to === c.to && x.a == null))) this.alert(d, c.to === 'seller' ? 'buyer' : 'seller', 'answer');
  }
  keepFact(l, id, { q, short, label, about, good, bad, options }, a, flag) { (l.facts ||= {})[id] = { q, short, label, about, good, bad, ...(options && { options }), a, flag }; }
  // Other buyers asked the same thing: they get the same answer, and the seller isn't asked twice.
  // A "not sure" the seller has since cleared up reaches them too.
  shareFact(l, id, from) {
    for (const o of this.dealsFor(l.id)) {
      const x = o !== from && ACTIVE.includes(o.state) && o.checks?.find(y => y.id === `${l.id}:${id}` && (y.a == null || (y.flag === 'unsure' && l.facts[id].flag !== 'unsure')));
      if (x) this.settleCheck(o, x, l.facts[id].a, l.facts[id].flag);
    }
  }
  // What buyers will ask that the listing doesn't say. The seller is asked once, right after listing.
  gaps(l) { return protect.openQuestions(l); }
  // What the seller wasn't sure of, which they can still clear up.
  unsure(l) { return Object.entries(l.facts || {}).filter(([, f]) => f.flag === 'unsure').map(([id, f]) => ({ id, ...f })); }
  tellFact(l, b) {
    const c = [...this.gaps(l), ...this.unsure(l)].find(x => x.id === b?.id) || fail(422, 'bad_fact', 'There is no such question on this listing.');
    const a = String(b.answer || '').trim().slice(0, 100);
    const can = protect.answersTo(c);
    if (!a || (can && ![...can, NOT_SURE].includes(a))) fail(422, 'bad_fact', can ? `answer must be ${can.map(x => `"${x}"`).join(', ')} or "${NOT_SURE}".` : 'Say something.');
    this.keepFact(l, c.id, c, a, protect.judge(c, a));
    this.log(l, `You told me: ${c.q} ${a.replace(/\.$/, '')}. I\u2019ll tell buyers.`);
    this.shareFact(l, c.id);
  }

  // What this side's person might miss, for them to see before they say yes. No secret price goes in or comes out.
  headsUp(d, side) {
    // Once the price is agreed only what's new counts: bad news since then, and where the pickup would be.
    if (d.state === 'pickup') return this.blindSpots(d, side, (d.checks || []).filter(c => c.late)).filter(h => ['answer', 'door'].includes(h.kind));
    return d.state === 'ready' ? this.blindSpots(d, side, d.checks || []) : [];
  }
  blindSpots(d, side, checks) {
    const ls = this.items(d), l = ls[0], w = this.watch(d.wid), kind = protect.kindOf(l)[0], sell = side === 'seller';
    const them = this.publicPerson(sell ? w.buyer : l.seller, sell ? l.seller : w.buyer).name.split(/,| \(/)[0];
    const better = sell && d.swap?.state !== 'agreed' && ls.length === 1 ? this.dealsFor(l.id).filter(o => o !== d && o.state === 'ready' && !o.extra?.length && o.swap?.state !== 'agreed' && o.price > d.price).sort((a, b) => b.price - a.price)[0] : null;
    return protect.blindSpots(side, {
      them: them === 'Resident' ? (sell ? 'The buyer' : 'The seller') : them, checks, open: !!d.question,
      listing: ls.map(x => `${x.title}. ${x.desc} . ${x.cond}`).join(' . '), photo: ls.every(x => x.img), price: d.price, swap: d.swap?.state === 'agreed',
      usual: ls.length === 1 ? d.usual : null,
      // Only listings this person can see, so nothing leaks from someone's family or friends.
      similar: kind && ls.length === 1 ? this.s.listings.filter(x => x !== l && x.status !== 'paused' && this.visible(x, sell ? l.seller : w.buyer) && protect.kindOf(x)[0] === kind).map(x => x.price) : [],
      better: better && { name: this.publicPerson(this.watch(better.wid).buyer, l.seller).name.split(/,| \(/)[0], price: better.price, offered: better.yes?.buyer === true },
      outsideAtDoor: sell && this.person(w.buyer).outside && /door/.test(d.pickup?.place || '')
    });
  }

  // Forget a match the buyer never acted on.
  drop(d) { this.s.deals = this.s.deals.filter(x => x !== d); }
  dropSpotted(w) { for (const d of this.s.deals.filter(x => x.wid === w.id && x.state === 'spotted')) this.drop(d); }

  // The listing is gone (sold, paused or hidden): end its live talks and forget matches nobody acted on.
  endAll(l, state, why, only = () => true) {
    for (const d of this.dealsFor(l.id)) {
      if (!only(d)) continue;
      if (ACTIVE.includes(d.state)) this.end(d, state, why);
      else if (d.state === 'spotted') this.drop(d);
    }
  }

  // ---------- the deal room ----------
  side(d, actor) {
    const l = this.listing(d.lid), w = this.watch(d.wid);
    if (actor === l.seller) return d.quiet ? fail(404, 'no_deal', 'No deal with that id.') : 'seller';
    if (actor === w.buyer) return 'buyer';
    return fail(403, 'not_party', 'You are not part of this deal.');
  }
  // by: a person or agent id, or { token } from a confirm link.
  sideOf(d, by) {
    if (!by?.token) return this.side(d, by);
    return ['seller', 'buyer'].find(s => d.tokens?.[s] === by.token) || fail(403, 'bad_link', 'This confirm link is not valid.');
  }

  standing(d, side) { // last price the given side put on the table
    for (let i = d.moves.length - 1; i >= 0; i--) { const m = d.moves[i]; if (m.side === side && m.price != null) return m.price; }
    return side === 'seller' ? this.askOf(d) : null;
  }

  // The price an accept would settle on: what the other side last named, but never more than the asking
  // price now. So a cut mid-chat reaches a buyer whose offer (or the seller's counter) was made before it.
  settles(d, by) {
    const p = this.standing(d, by === 'seller' ? 'buyer' : 'seller');
    return p == null ? null : Math.min(p, this.askOf(d));
  }

  // Every move from every agent, built-in or outside, goes through here.
  move(dealId, actor, b) {
    const d = this.deal(dealId);
    const side = this.side(d, actor);
    const l = this.listing(d.lid), w = this.watch(d.wid);
    const type = String(b.type || '');
    const text = String(b.text || '').trim().slice(0, 500);
    if (['pickup', 'pickup_ok', 'pickup_keep'].includes(type)) return this.pickup(d.id, actor, { slot: b.slot, date: b.date, time: b.time, place: b.place, v: b.v, ok: type === 'pickup_ok', keep: type === 'pickup_keep', text });
    if (type === 'hold') return this.hold(d, side, { days: b.days, text });
    if (type === 'swap') return this.swap(d, side, { listing: b.listing, price: b.price, text });
    if (['hold_ok', 'hold_no', 'swap_ok', 'swap_no'].includes(type)) {
      if (side !== 'seller') fail(403, 'seller_only', 'Only the seller answers that.');
      return type.startsWith('hold') ? this.holdReply(d, type === 'hold_ok') : this.swapReply(d, type === 'swap_ok');
    }
    if ((type === 'ask' || type === 'answer') && ACTIVE.includes(d.state)) { // free text, any time before both yeses are in, does not pass the turn
      if (!text) fail(422, 'bad_move', 'Say something.');
      if (type === 'answer' && b.about != null) { // one of the agents' own questions, by its id
        const c = d.checks?.find(x => x.id === String(b.about) && x.to === side) || fail(422, 'no_question', 'There is no such question on this deal.');
        this.settleCheck(d, c, text.slice(0, 300));
        return d;
      }
      // An outside agent answers in its own words, all at once.
      const waiting = type === 'answer' && this.person(actor).outside ? (d.checks || []).filter(x => x.to === side && x.a == null) : [];
      // One reply to several questions can't be a clear yes to each, but a problem in it still counts, once.
      const heard = waiting.length ? protect.judge(waiting[0], text) : null;
      waiting.forEach((c, i) => { c.a = text.slice(0, 300); c.flag = waiting.length === 1 || (heard === 'bad' && i === 0) ? heard : 'said'; });
      this.record(d, side, type, null, text, false);
      if (type === 'answer') {
        const slot = side === 'seller' ? 'question' : 'buyerQuestion';
        if (d[slot] && DECIDING.includes(d.state)) this.alert(d, side === 'seller' ? 'buyer' : 'seller', 'answer');
        d[slot] = null;
        if (DECIDING.includes(d.state)) d.readyDay = this.s.day; // whoever asked gets time to think it over
      } else if (side === 'buyer') this.answerQuestion(d, text);
      else if (this.person(w.buyer).demo) this.record(d, 'buyer', 'answer', null, 'I\u2019m not sure, sorry. We can sort that out at pickup if we go ahead.', false);
      else { d.buyerQuestion = { text, day: this.s.day }; this.alert(d, 'buyer', 'question'); }
      return d;
    }
    if (d.state !== 'talking') fail(409, 'not_talking', `This deal is ${d.state.replace('_', ' ')}.`);
    if (!['offer', 'counter', 'accept', 'decline', 'ask', 'answer'].includes(type)) fail(422, 'bad_move', 'type must be offer, counter, accept, decline, ask, answer, pickup, pickup_ok, pickup_keep, hold, hold_ok, hold_no, swap, swap_ok or swap_no.');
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
      const p = this.settles(d, side);
      if (p == null) fail(409, 'nothing_to_accept', 'There is no price on the table yet.');
      if (side === 'seller' && p < this.floorOf(d)) fail(422, 'below_floor', 'That offer is below your lowest price.');
      if (side === 'buyer' && p > this.maxOf(d)) fail(422, 'above_max', 'That price is above your top price.');
      this.record(d, side, 'accept', p, text || `${sgd(p)} could work, subject to my person\u2019s OK.`, false);
      return this.ready(d, p);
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

  // What the two people are deciding on, in words: a price, or a swap with any cash top-up.
  terms(d) {
    if (d.swap?.state !== 'agreed') return sgd(d.price);
    return `a swap for ${this.listing(d.swap.lid).title}${d.price ? ` plus ${sgd(d.price)}` : ''}`;
  }

  // The agents have a likely price. Nobody has committed. The buyer decides first: the seller only hears about it
  // once the buyer makes an offer. Place and time come after.
  ready(d, price) {
    const l = this.listing(d.lid), w = this.watch(d.wid);
    d.state = 'ready'; d.price = price; d.readyDay = this.s.day;
    d.yes = { seller: null, buyer: null };
    d.tokens = { seller: token(), buyer: token() };
    this.trace('deal ready', { deal: d.id, listing: l.id });
    this.log(l, `${this.terms(d)} looks likely with ${this.name(w.buyer)}'s agent. Nothing is agreed until you both say yes.`);
    this.notify(d, 'ready', `${d.swap?.state === 'agreed' ? `Likely: ${this.terms(d)}` : `Likely price ${sgd(price)}`}, subject to both people's OK. Send your person the link to look it over and make the offer.`, 'buyer');
    this.askBuyer(d);
    this.offered(d);
    if (d.state === 'ready' && d.yes.buyer == null) this.alert(d, 'buyer', 'ready');
    return d;
  }

  // Demo neighbours decide on their own, within their limits. A real person always taps yes themselves.
  // A seller has nothing to answer until there's an offer.
  answerForPerson(d, side) {
    const l = this.listing(d.lid), w = this.watch(d.wid), price = d.price;
    const inLimits = side === 'seller' ? price >= this.floorOf(d) || d.swap?.state === 'agreed' : price <= this.maxOf(d);
    if (d.yes[side] != null || !inLimits || (side === 'seller' && (d.yes.buyer !== true || this.heldBy(d)))) return;
    if (this.person(side === 'seller' ? l.seller : w.buyer).demo) d.yes[side] = true;
  }

  // A person decides. by is a person id, or { token } from a confirm link.
  // Yes: the buyer makes an offer, then the seller accepts it. With a price that differs
  // from the likely one, it is this person's own offer and the other person decides again.
  // This is about the price only. Once both have said yes to it, they confirm the place and time with pickup().
  // No: works from the moment something is spotted until it's collected, even after your own yes.
  // reason, when a buyer says no: 'not_for_me' (default, their agent won't bring it up again)
  // or 'too_expensive' (their agent brings it up again if the price drops).
  confirm(dealId, by, yes, reason, price) {
    const d = this.deal(dealId);
    const side = this.sideOf(d, by);
    if (yes && d.state === 'pickup') fail(409, 'price_agreed', 'You\u2019ve both agreed the price. Next, confirm the place and time.');
    if (!yes && d.state === 'confirmed') return this.callOff(d, side);
    const open = yes ? ['ready'] : ['spotted', ...ACTIVE];
    if (!open.includes(d.state)) fail(409, 'not_ready', d.state === 'talking' || d.state === 'spotted' ? 'The agents haven\u2019t got a likely price yet.' : `This deal is ${d.state.replace('_', ' ')}.`);
    const w = this.watch(d.wid);
    if (!yes) {
      d.yes = { seller: null, buyer: null, ...d.yes, [side]: false };
      if (side === 'buyer') {
        d.noReason = reason === 'too_expensive' ? 'too_expensive' : 'not_for_me';
        if (w.lid && d.noReason === 'not_for_me') w.done = true; // it was only ever about this listing
      }
      if (!d.quiet) d.moves.push({ side, type: 'decline', price: null, text: 'My person decided not to go ahead. Thanks anyway.', day: this.s.day });
      return this.end(d, 'no_deal', side === 'seller' ? 'seller_said_no' : 'buyer_said_no');
    }
    if (side === 'seller') {
      this.refuseIfHeld(d);
      if (d.yes.buyer !== true && d.yes.seller !== true) fail(409, 'no_offer', 'The buyer hasn\u2019t made an offer yet. You\u2019ll hear when they do.');
    }
    const p = price == null || price === '' ? d.price : Math.round(+price);
    if (p !== d.price) return this.ownPrice(d, side, p);
    if (d.yes[side] === true) return d;
    this.said(d, side, p);
    d.yes[side] = true; d.readyDay = this.s.day; // the other person gets the full time to answer
    this.answerForPerson(d, side === 'buyer' ? 'seller' : 'buyer');
    this.maybeConfirm(d, side);
    if (d.state === 'ready') this.tellOffer(d, side);
    return d;
  }

  // The last price each person put their name to, so a counter-offer can be shown next to it.
  said(d, side, p) { if (d.swap?.state !== 'agreed') (d.said ||= {})[side] = p; }

  // A person names their own price instead of the likely one. The agents' limits don't apply to people,
  // but the other person must say yes to the new price.
  ownPrice(d, side, p) {
    if (!(p > 0)) fail(422, 'bad_price', 'price must be more than S$0.');
    if (d.swap?.state === 'agreed') fail(422, 'swap_price', 'This is a swap, so there is no price to change.');
    const other = side === 'seller' ? 'buyer' : 'seller', before = d.price;
    this.said(d, side, p);
    d.price = p; d.readyDay = this.s.day;
    d.yes = { [side]: true, [other]: null };
    this.record(d, side, side === 'seller' ? 'counter' : 'offer', p, side === 'seller' ? `My person would sell for ${sgd(p)}.` : `My person would like to offer ${sgd(p)}.`, false);
    this.answerForPerson(d, other);
    const l = this.listing(d.lid), w = this.watch(d.wid);
    if (d.yes[other] == null && this.person(other === 'seller' ? l.seller : w.buyer).demo && !(other === 'seller' && this.heldBy(d))) {
      // A demo neighbour who can't do that price says so, and the earlier one still stands.
      d.price = before; d.yes = { [side]: null, [other]: true };
      this.record(d, other, 'answer', null, `Sorry, ${sgd(p)} doesn\u2019t work for my person. ${sgd(before)} still does.`, false);
      return d;
    }
    this.maybeConfirm(d, side);
    if (d.state === 'ready') this.tellOffer(d, side);
    return d;
  }

  // A demo buyer decides at once, so there may be an offer as soon as there's a likely price.
  offered(d) {
    this.answerForPerson(d, 'buyer'); this.answerForPerson(d, 'seller');
    this.maybeConfirm(d);
    if (d.state === 'ready' && d.yes.buyer) this.tellOffer(d, 'buyer');
  }

  tellOffer(d, side) {
    this.alert(d, side === 'seller' ? 'buyer' : 'seller', 'offer');
    const l = this.listing(d.lid), w = this.watch(d.wid);
    if (side === 'buyer') this.log(l, `${this.name(w.buyer)} offers ${this.terms(d)}. It's up to you now.`);
    this.notify(d, 'offer', side === 'buyer' ? `The buyer offers ${this.terms(d)}. Your person can accept with the link.` : `The seller ${d.said?.buyer && d.said.buyer !== d.price ? 'wants' : 'is happy with'} ${this.terms(d)}. Your person can accept with the link.`, side === 'seller' ? 'buyer' : 'seller');
  }

  // by: the side whose tap this was, if any. They know already, so only the other one is alerted.
  maybeConfirm(d, by) {
    return d.yes.seller === true && d.yes.buyer === true ? this.priceAgreed(d, by) : d;
  }

  // Both people said yes to the price. The item is held for this buyer, and now the place and time get settled:
  // the agents suggest one that suits both, and each person confirms it or suggests another.
  priceAgreed(d, by) {
    const l = this.listing(d.lid), w = this.watch(d.wid);
    d.state = 'pickup'; d.readyDay = this.s.day;
    // One buyer at a time from here: the seller's yes to anyone else no longer counts.
    for (const o of this.rivalsOf(d)) if (o.state === 'ready' && o.yes.seller) o.yes.seller = null;
    this.trace('price agreed', { deal: d.id, listing: l.id });
    this.log(l, `You and ${this.name(w.buyer)} agreed on ${this.terms(d)}. Next, you both confirm a place and time.`);
    this.suggestPickup(d);
    this.notify(d, 'pickup', `Both people said yes to ${this.terms(d)}. Next, both confirm the place and time${d.pickup.date ? `: ${this.sayPickup(d.pickup)}` : ''}. Send your person the link.`);
    this.demoPickup(d);
    if (d.state === 'pickup') for (const side of ['seller', 'buyer']) if (side !== by) this.alert(d, side, 'place');
    return d;
  }

  // Both people confirmed the place and time too: it's agreed, and the item is sold.
  finish(d, by) {
    const l = this.listing(d.lid), w = this.watch(d.wid);
    d.state = 'confirmed'; w.done = true;
    if (d.pickup.date === this.today()) d.pickup.reminded = true; // the "agreed" alert already says it's today
    for (const side of ['seller', 'buyer']) if (side !== by) this.alert(d, side, 'agreed');
    for (const x of this.items(d)) x.status = 'sold';
    if (d.swap?.state === 'agreed') { const sw = this.listing(d.swap.lid); sw.status = 'sold'; this.log(sw, `Swapped for ${l.title}.`); this.endAll(sw, 'no_deal', 'sold_to_other', o => o !== d); }
    this.trace('deal confirmed', { deal: d.id, listing: l.id });
    this.log(l, d.swap?.state === 'agreed' ? `Agreed with ${this.name(w.buyer)}: ${this.terms(d)}.${d.price ? ' Cash on pickup.' : ' No cash needed.'}` : `Sold to ${this.name(w.buyer)} for ${sgd(d.price)}. Cash on pickup.`);
    this.notify(d, 'confirmed', `Agreed: ${this.terms(d)}, pickup ${this.sayPickup(d.pickup)}${d.price ? ', cash on collection' : ''}.`);
    // This buyer has it: close any competing deals.
    for (const x of this.items(d)) this.endAll(x, 'no_deal', 'sold_to_other', o => o !== d);
    this.dropSpotted(w);
    return d;
  }

  // Either person calls off a deal that was already agreed, until it's collected: plans change, or nobody showed up.
  // What was sold goes back on sale, and a buyer who was let down keeps looking.
  callOff(d, side) {
    if (d.collected) fail(409, 'collected', 'This one has been collected.');
    d.missed = this.pickupOver(d);
    const w = this.watch(d.wid), back = this.uses(d).map(id => this.listing(id)).filter(x => x.status === 'sold');
    for (const x of back) x.status = 'live';
    if (side === 'buyer') d.noReason = 'not_for_me';
    else if (!w.lid && !w.stopped) w.done = false;
    this.end(d, 'no_deal', `${side}_called_off`);
    for (const x of back) if (x.id !== d.lid) { this.log(x, `The deal with ${this.name(side === 'seller' ? w.buyer : this.listing(d.lid).seller)} was called off, so it's back on sale.`); this.matchListing(x); }
    return d;
  }

  // ---------- holding an item while its place and time are settled ----------
  // Every listing a deal would use up: what's sold, and what's swapped for it.
  uses(d) { return [d.lid, ...(d.extra || []), ...(d.swap?.state === 'agreed' ? [d.swap.lid] : [])]; }
  rivalsOf(d) { const mine = this.uses(d); return this.s.deals.filter(o => o !== d && this.uses(o).some(id => mine.includes(id))); }
  // The deal, if any, whose people have agreed a price on something this one needs.
  heldBy(d) { return this.rivalsOf(d).find(o => o.state === 'pickup') || null; }
  refuseIfHeld(d) {
    const o = this.heldBy(d);
    if (o) fail(409, 'held', `You\u2019ve agreed a price with ${this.name(this.watch(o.wid).buyer)}. If that falls through, you can still take this one.`);
  }

  // ---------- the two people, talking to each other ----------
  // Opens once both have said yes to the price. No agent reads it or writes in it.
  say(dealId, by, text) {
    const d = this.deal(dealId), side = this.sideOf(d, by);
    if (!['pickup', 'confirmed'].includes(d.state)) fail(409, 'not_open', 'You can message each other once you\u2019ve both said yes to the price.');
    text = String(text || '').trim().slice(0, 500) || fail(422, 'bad_text', 'Write a message first.');
    this.post(d, side, { text });
    this.readChat(d.id, by); // a reply means you read theirs
    this.alert(d, side === 'seller' ? 'buyer' : 'seller', 'message');
    this.notify(d, 'message', `The ${side} sent your person a message. They can read and answer it with the link.`, side === 'seller' ? 'buyer' : 'seller');
    return d;
  }
  // event: true marks a pickup change, shown between the messages so both see what moved and when.
  post(d, side, m) {
    (d.chat ||= []).push({ n: d.chatN = (d.chatN || 0) + 1, side, ...m, day: this.s.day, at: this.now() });
    d.chat = d.chat.slice(-CHAT_KEEP);
  }
  readChat(dealId, by) {
    const d = this.deal(dealId), side = this.sideOf(d, by);
    (d.read ||= {})[side] = d.chatN || 0;
    this.seen(this.personOn(d, side), { deal: d.id, kind: 'message' });
    return d;
  }
  unread(d, side) { return (d.chat || []).filter(c => !c.event && c.side !== side && c.n > (d.read?.[side] || 0)).length; }

  collected(dealId, actor) {
    const d = this.deal(dealId), side = this.side(d, actor);
    if (d.state !== 'confirmed') fail(409, 'not_confirmed', 'Only a sold item can be marked collected.');
    this.seen(actor, { deal: d.id }); // nothing said about it needs reading any more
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
    return { ...ls[0], title: ls.map(l => l.title).join(' + '), items: ls.map(l => l.title), cond: ls.map(l => `${l.title}: ${l.cond}`).join('; '), desc: ls.map(l => `${l.title}: ${l.desc}`).join(' '), price: this.askOf(d), floor: this.floorOf(d) };
  }
  effW(d) {
    const w = this.watch(d.wid);
    if (!d.extra?.length) return w;
    const q = this.items(d).map(l => l.title).join(' + '); // the buyer wants all of it, not just the first item
    return { ...w, q, label: q, max: this.maxOf(d) };
  }

  // "Both for S$30": the buyer adds another listing from the same seller. The current talks close and a
  // bundle deal opens with both items, so the haggle starts fresh on the total.
  bundle(dealId, actor, b = {}) {
    const d = this.deal(dealId), side = this.side(d, actor);
    if (side !== 'buyer') fail(403, 'buyer_only', 'Only the buyer can add items to a deal.');
    if (!['talking', 'ready'].includes(d.state)) fail(409, 'not_talking', d.state === 'pickup' ? 'You\u2019ve already agreed the price on this one.' : `This deal is ${d.state.replace('_', ' ')}.`);
    const main = this.listing(d.lid), add = this.listing(b.listing);
    if (add.seller !== main.seller) fail(422, 'other_seller', 'A bundle can only have items from the same seller.');
    if (add.status !== 'live' || !this.visible(add, actor)) fail(404, 'no_listing', 'That listing isn\u2019t available.');
    if ([d.lid, ...(d.extra || [])].includes(add.id)) fail(409, 'already_in', 'That item is already in this deal.');
    const plus = b.max != null ? Math.round(+b.max) : add.price;
    if (!(plus > 0)) fail(422, 'bad_max', 'max must be more than S$0: the most you\u2019d pay for the extra item.');
    const w = this.watch(d.wid);
    const nd = { id: ++this.s.seq, lid: d.lid, extra: [...(d.extra || []), add.id], maxAdd: (d.maxAdd || 0) + plus, wid: d.wid, state: 'talking', turn: 'buyer', moves: [], day: this.s.day, lastDay: this.s.day, price: null, yes: null, tokens: null, from: d.id };
    // Open the bundle first, so ending the old talks doesn't hand the same items straight back to this buyer.
    this.s.deals.push(nd);
    for (const o of this.dealsFor(add.id)) if (o !== nd && this.watch(o.wid).buyer === actor) {
      if (ACTIVE.includes(o.state)) this.end(o, 'withdrawn', 'bundled');
      else if (o.state === 'spotted') this.drop(o);
    }
    this.end(d, 'withdrawn', 'bundled');
    this.trace('bundle opened', { deal: nd.id, listings: [nd.lid, ...nd.extra].join(',') });
    this.log(main, `${this.name(w.buyer)}'s agent asked about ${add.title} too, as a bundle.`);
    this.notify(nd, 'match', 'Bundle deal opened. The buyer\u2019s agent moves first.');
    if (this.marketAgent(w.buyer, w)) { if (!this.aiChecks) this.askChecks(nd); this.agentStep(nd); }
    return nd;
  }

  // "Can you hold it till Saturday?" Once both people have said yes, the buyer asks the seller to keep it for
  // up to 7 days (interest alone never ties up an item). The seller's agent says yes up to its person's hold limit (3 days unless they changed
  // it), asking a small deposit on items of S$20 or more; longer holds go to the seller to decide.
  hold(d, side, b) {
    if (side !== 'buyer') fail(403, 'buyer_only', 'Only the buyer asks for a hold.');
    if (d.state !== 'confirmed') fail(409, 'not_agreed', 'Ask for a hold once you\u2019ve both said yes.');
    const days = Math.round(+b.days);
    if (!(days >= 1 && days <= 7)) fail(422, 'bad_days', 'A hold is 1 to 7 days.');
    const l = this.listing(d.lid), sp = this.person(l.seller), price = d.price || this.askOf(d);
    const deposit = price >= 20 ? Math.min(10, Math.max(2, Math.round(price * 0.1))) : 0;
    d.hold = { until: this.s.day + days, deposit, state: 'asked' };
    this.record(d, 'buyer', 'hold', null, String(b.text || '').trim().slice(0, 300) || `Could you hold it for ${days} day${days > 1 ? 's' : ''}, until day ${d.hold.until}?`, false);
    if (!sp.outside && days <= (sp.holdDays ?? 3)) this.holdReply(d, true);
    else this.notify(d, 'hold', `The buyer asks you to hold it until day ${d.hold.until}${deposit ? `, with a ${sgd(deposit)} deposit` : ''}. Reply with hold_ok or hold_no.`, 'seller');
    if (d.hold?.state === 'asked') this.alert(d, 'seller', 'question');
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
    // Held for longer usually means a later pickup: the last day inside the hold that has the same time of day.
    // It's the buyer's suggestion, so the seller still confirms it.
    const pk = d.pickup, later = yes && pk?.state === 'agreed' && this.lastDate(pk.slot, d.hold.until - this.s.day);
    if (later && later > pk.date) this.propose(d, 'buyer', { ...pk, date: later });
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
    this.alert(d, 'seller', 'question');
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
    this.record(d, 'seller', 'swap_ok', null, 'My person is happy to swap, if yours still is.', false);
    this.ready(d, d.swap.topUp);
    // A resident tapping "Accept swap" has said yes; no second tap. An outside agent's person still confirms.
    if (d.state === 'ready' && !this.person(this.listing(d.lid).seller).outside && !this.heldBy(d)) { d.yes.seller = true; this.maybeConfirm(d, 'seller'); }
    return d;
  }

  // ---------- pickup: agents find a time and place that suits both, people only step in when their times don't meet ----------
  slotsOf(id) { const p = this.s.people[id]; const s = (p?.slots || []).filter(x => SLOTS.includes(x)); return s.length ? s : DEFAULT_SLOTS; }
  // Strangers meet in public unless a resident chose their door. An outside agent has no say either way.
  placePref(id) { const p = this.s.people[id] || {}; return p.outside ? null : p.place || 'meet'; }
  placeFor(l, buyer) {
    const { street } = this.s.people[l.seller] || {};
    const meet = [l.seller, buyer].filter(id => this.placePref(id) === 'meet');
    if (!meet.length && street) return `${street}, at the seller\u2019s door`;
    // The seller has the item to carry, so their spot comes first.
    return meet.map(id => this.s.people[id].spot).find(Boolean) || MEET_PLACE;
  }
  // A new resident for the live simulation: anyone can join as a new person in their own window.
  addPerson(b = {}) {
    const name = String(b.name || '').trim().slice(0, 40) || fail(422, 'bad_name', 'Give the new person a name.');
    const street = String(b.street || '').trim().slice(0, 40) || 'Elm Road';
    const id = 'r' + (++this.s.seq);
    this.s.people[id] = { name, street, isNew: true };
    this.trace('person added', { person: id });
    return { id, name, street };
  }

  // Each person's own agent settings: the pickup times that suit them, their door or a public spot, and which spot.
  setPrefs(id, b) {
    const p = this.person(id);
    if (p.outside) fail(403, 'person_only', 'Only residents have pickup settings.');
    if ('slots' in b) {
      const s = (Array.isArray(b.slots) ? b.slots : []).filter(x => SLOTS.includes(x));
      if (!s.length) fail(422, 'bad_slots', 'Pick at least one pickup time.');
      p.slots = SLOTS.filter(x => s.includes(x));
    }
    if ('place' in b) { if (!['door', 'meet'].includes(b.place)) fail(422, 'bad_place', 'place must be door or meet.'); p.place = b.place; }
    if ('spot' in b) p.spot = cleanSpot(b.spot);
    if (b.welcomed) delete p.isNew;
    if ('holdDays' in b) { const h = Math.round(+b.holdDays); if (!(h >= 0 && h <= 7)) fail(422, 'bad_hold', 'holdDays is 0 to 7.'); p.holdDays = h; }
    return this.prefs(id);
  }
  prefs(id) { const p = this.person(id); return { slots: this.slotsOf(id), place: this.placePref(id), spot: p.spot || '', holdDays: p.holdDays ?? 3 }; }

  // "Sat 26 Dec, 2pm, outside Ada's corner shop"
  sayPickup(pk) { return `${this.sayDay(pk)}, ${sayPlace(pk.place)}`; }

  // The agents look for a time and place that suit both people. It's only a suggestion: each person confirms it.
  //   suggested    from the agents; neither person has confirmed
  //   proposed     confirmed or suggested by one person (`by`); the other one's answer is missing
  //   needs_buyer  their times don't meet, so the buyer picks from the seller's (`options`)
  //   open         nothing to go on yet; either side can suggest
  //   agreed       both people confirmed
  suggestPickup(d) {
    const s = this.listing(d.lid).seller, b = this.watch(d.wid).buyer, place = this.placeFor(this.listing(d.lid), b);
    const sIn = !this.person(s).outside, bIn = !this.person(b).outside;
    const both = SLOTS.filter(x => (!sIn || this.slotsOf(s).includes(x)) && (!bIn || this.slotsOf(b).includes(x)));
    if (!sIn && !bIn) d.pickup = { state: 'open', place, v: 1 };
    else if (both.length) {
      const by = sIn ? 'seller' : 'buyer';
      d.pickup = { state: 'suggested', slot: both[0], time: suggestTime(both[0]), date: this.nextDate(both[0]), place, v: 1 };
      this.record(d, by, 'pickup', null, `Both our people are happy with ${this.terms(d)}. For pickup, how about ${this.sayPickup(d.pickup)}?`, false);
      if (sIn && bIn) this.record(d, 'buyer', 'pickup', null, 'That could suit us. I\u2019ll ask my person to confirm.', false);
    } else {
      d.pickup = { state: 'needs_buyer', options: this.slotsOf(s), place, v: 1 };
      this.record(d, 'seller', 'pickup', null, `Both our people are happy with ${this.terms(d)}. For pickup, my person can do ${this.slotsOf(s).map(x => `${x} (${SLOT_HOURS[x]})`).join(', ')}. Which suits yours?`, false);
    }
  }

  // Whose answer about the place and time is still missing.
  pickupWaits(d) {
    const pk = d.pickup;
    if (!['pickup', 'confirmed'].includes(d.state) || !pk || pk.state === 'agreed') return [];
    return pk.state === 'proposed' ? [pk.by === 'seller' ? 'buyer' : 'seller'] : pk.state === 'needs_buyer' ? ['buyer'] : ['seller', 'buyer'];
  }

  // Demo neighbours answer on their own: yes to any time they ticked, otherwise the earlier plan stands.
  demoPickup(d, before) {
    for (const side of this.pickupWaits(d)) {
      const id = this.personOn(d, side), pk = d.pickup;
      if (!this.person(id).demo || pk.state === 'agreed') continue;
      if (pk.state === 'needs_buyer') this.propose(d, side, { slot: pk.options[0], time: suggestTime(pk.options[0]), date: this.nextDate(pk.options[0]), place: pk.place });
      else if (pk.state !== 'open' && this.slotsOf(id).includes(pk.slot)) this.agreePickup(d, side);
      else if (before) {
        const v = pk.v + 1;
        d.pickup = { ...before, v };
        const can = this.slotsOf(id).join(', ');
        this.record(d, side, 'pickup', null, `Sorry, my person can\u2019t do that. They can usually do: ${can}.`, false);
        this.post(d, side, { event: true, text: `can\u2019t do ${this.sayPickup(pk)}. Usually free: ${can}` });
      }
    }
  }

  // One person confirms the place and time on the table. The second yes settles it.
  agreePickup(d, side, text) {
    const pk = d.pickup, other = side === 'seller' ? 'buyer' : 'seller';
    if (pk.state !== 'suggested' && !(pk.state === 'proposed' && pk.by === other)) fail(409, 'nothing_to_accept', 'There is no suggestion from the other side to confirm.');
    this.record(d, side, 'pickup_ok', null, text || `${this.sayPickup(pk)} works for my person.`, false);
    this.post(d, side, { event: true, text: `confirmed ${this.sayPickup(pk)}` });
    d.readyDay = this.s.day; pk.v = (pk.v || 0) + 1;
    if (pk.state === 'suggested') {
      pk.state = 'proposed'; pk.by = side;
      this.askPickup(d, other);
      this.demoPickup(d);
      return d;
    }
    pk.state = 'agreed'; pk.reminded = false; delete pk.asked; delete pk.by; delete pk.was; delete pk.options;
    if (d.state === 'pickup') return this.finish(d, side);
    this.alert(d, other, 'moved');
    this.notify(d, 'pickup', `Pickup agreed: ${this.sayPickup(pk)}.`, other);
    return d;
  }

  // One side names a place and time. A person's own suggestion counts as their yes. An outside agent's
  // doesn't, because only its person can commit. The pickup agreed before stands until the other one says yes.
  propose(d, side, { slot, time, date, place }, { person = true, text } = {}) {
    const before = d.pickup, other = side === 'seller' ? 'buyer' : 'seller';
    const was = before.state === 'agreed' ? { slot: before.slot, time: before.time, date: before.date, place: before.place, reminded: before.reminded } : before.was;
    d.pickup = { state: person ? 'proposed' : 'suggested', slot, time, date, place, v: (before.v || 0) + 1, ...(person && { by: side }), ...(was && { was }) };
    d.readyDay = this.s.day;
    this.record(d, side, 'pickup', null, text || `For pickup, how about ${this.sayPickup(d.pickup)}?`, false);
    this.post(d, side, { event: true, text: `suggested ${this.sayPickup(d.pickup)}` });
    this.askPickup(d, other);
    if (!person) this.askPickup(d, side);
    this.demoPickup(d, before);
    return d;
  }
  askPickup(d, side) {
    this.alert(d, side, d.state === 'pickup' ? 'place' : 'question');
    this.notify(d, 'pickup', `Pickup suggested: ${this.sayPickup(d.pickup)}. Your person can confirm it, or suggest another, with the link.`, side);
  }

  // The day a pending suggestion named has gone: move it on a week, and nobody's yes to the old day counts.
  freshenPickup(d) {
    const pk = d.pickup;
    if (!pk?.slot || pk.state === 'agreed' || !['pickup', 'confirmed'].includes(d.state) || (pk.date && !this.passed(pk))) return false;
    pk.date = this.nextDate(pk.slot); pk.state = 'suggested'; pk.v = (pk.v || 0) + 1; delete pk.by;
    for (const side of ['seller', 'buyer']) this.askPickup(d, side);
    this.demoPickup(d);
    return true;
  }

  // Place and time, once the price is agreed. by: a person, an outside agent, or { token } from a confirm link.
  // ok confirms what's on the table, keep drops a change and goes back to the agreed pickup, and anything else is
  // a suggestion: a date and time, or a slot, and a place. v is the version the person was looking at, so nobody
  // confirms something that changed under their thumb.
  pickup(dealId, by, { slot, date, time, place, ok, keep, v, text } = {}) {
    const d = this.deal(dealId), side = this.sideOf(d, by), person = !!by.token || !this.person(by).outside;
    if (d.state === 'ready') fail(409, 'price_first', 'Agree the price first. The place and time come next.');
    if (!['pickup', 'confirmed'].includes(d.state)) fail(409, 'not_ready', 'The place and time come once both people have said yes to a price.');
    if (d.collected) fail(409, 'collected', 'This one has been collected.');
    if ((ok || keep) && !person) fail(403, 'person_only', 'Only a person can confirm a pickup. Send your person the confirm_path link from the deal.');
    const pk = d.pickup || (d.pickup = { state: 'open', place: this.placeFor(this.listing(d.lid), this.watch(d.wid).buyer), v: 1 });
    if ((ok && this.freshenPickup(d)) || (v != null && +v !== (pk.v || 0))) fail(409, 'pickup_changed', 'The place or time has just changed. Have another look.');
    if (ok) return this.agreePickup(d, side, text);
    if (keep) {
      if (!pk.was) fail(409, 'nothing_to_keep', 'There is no earlier pickup to go back to.');
      d.pickup = { ...pk.was, state: 'agreed', v: (pk.v || 0) + 1 };
      this.post(d, side, { event: true, text: `kept ${this.sayPickup(d.pickup)}` });
      this.alert(d, side === 'seller' ? 'buyer' : 'seller', 'moved');
      this.notify(d, 'pickup', `The pickup stays as it was: ${this.sayPickup(d.pickup)}.`, side === 'seller' ? 'buyer' : 'seller');
      return d;
    }
    const at = this.whenFrom(pk, { slot, date, time });
    const where = String(place ?? '').replace(/\s+/g, ' ').trim().slice(0, 80).trim() || pk.place;
    return this.propose(d, side, { ...at, place: where }, { person, text });
  }

  // The time someone asked for. With a date, any hour from 7am to 10pm in the next two weeks. With only a slot
  // ("Sunday morning"), the next one. With neither, only the place is changing.
  whenFrom(pk, { slot, date, time }) {
    const none = x => x == null || x === '';
    if (!none(date)) {
      const t = clockTime(none(time) ? pk.time : time) || fail(422, 'bad_time', 'time must be like 10:30, between 07:00 and 22:00.');
      if (!this.nextDays(PICKUP_DAYS + 1).some(x => x.date === date)) fail(422, 'bad_date', `date must be like ${this.today()}, within the next ${PICKUP_DAYS} days.`);
      if (this.passed({ date, time: t })) fail(422, 'bad_time', 'That time has already passed.');
      return { slot: slotAt(date, t), date, time: t };
    }
    if (none(slot) && pk.slot) {
      if (none(time)) return { slot: pk.slot, time: pk.time, date: pk.date };
      slot = pk.slot;
    }
    if (!SLOTS.includes(slot)) fail(422, 'bad_slot', `Send a date and time, or a slot: ${SLOTS.join(', ')}.`);
    const t = none(time) ? suggestTime(slot) : timeIn(slot, time) || fail(422, 'bad_time', `time must be like 10:30, within ${SLOT_HOURS[slot]} for ${slot}.`);
    // Another hour of the same part of the day keeps the day, unless that hour has passed.
    const same = [pk, pk.was].find(x => x?.slot === slot && x.date && !this.passed({ date: x.date, time: t }));
    return { slot, time: t, date: same ? same.date : this.nextDate(slot) };
  }

  // Places one tap away for this person. Never the other person's own spot or door.
  placeChoices(d, side) {
    const l = this.listing(d.lid), me = this.s.people[this.personOn(d, side)] || {};
    return [...new Set([d.pickup?.place, me.spot, side === 'seller' && !me.outside && me.street && `${me.street}, at the seller\u2019s door`, MEET_PLACE].filter(Boolean))];
  }

  // ---------- questions about the item: the seller's agent answers from the listing, or asks its person ----------
  answerQuestion(d, q) {
    const l = this.effL(d), main = this.listing(d.lid);
    if (this.person(l.seller).outside) { d.question = { text: q, day: this.s.day }; return; }
    const a = agents.answer(l, q, { slots: this.slotsOf(l.seller), place: this.placeFor(l, this.watch(d.wid).buyer) });
    if (a) this.record(d, 'seller', 'answer', null, a, false);
    else {
      d.question = { text: q, day: this.s.day };
      this.log(main, `${this.name(this.watch(d.wid).buyer)}'s agent asked: "${q}" I didn't know, so I've asked you.`);
      this.alert(d, 'seller', 'question');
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
      case 'buyer_said_no': return buyer ? (d.noReason === 'too_expensive' ? 'You passed. Your agent will tell you if the price drops.' : 'You passed. Your agent won\u2019t bring this one up again.') : `${them} decided not to go ahead.`;
      case 'seller_said_no': return buyer ? `${them} decided not to ${d.pickup ? 'go ahead' : 'sell at this price'}.` : 'You said no to this buyer.';
      case 'seller_called_off': case 'buyer_called_off': {
        const mine = d.why === `${side}_called_off`;
        return `${d.missed ? 'The pickup didn\u2019t happen. ' : ''}${mine ? 'You' : them} called it off.${buyer ? '' : ' It went back on sale.'}`;
      }
      case 'quiet': return `The talks went quiet for ${QUIET_DAYS} days.`;
      case 'lapsed': {
        if (d.pickup) {
          const p = d.pickup, due = p.state === 'proposed' ? [p.by === 'seller' ? 'buyer' : 'seller'] : p.state === 'needs_buyer' ? ['buyer'] : [side, buyer ? 'seller' : 'buyer'];
          return `You agreed on ${this.terms(d)}, but ${due.map(x => x === side ? 'you' : them).join(' and ')} didn't confirm a place and time within ${YES_DAYS} days, so it lapsed.`;
        }
        // Without an offer, there was nothing for the seller to say yes to.
        const late = d.yes?.buyer !== true ? [buyer ? 'you' : them] : [buyer ? them : 'you'];
        return `The agents got to ${d.swap?.state === 'agreed' ? 'a swap' : sgd(d.price)}, but ${late.join(' and ')} didn't say yes within ${YES_DAYS} days, so it lapsed.`;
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
    this.alertEnd(d, why);
    const held = d.state === 'pickup' ? this.rivalsOf(d) : [];
    d.state = state; d.why = why; d.endDay = this.s.day;
    const l = this.listing(d.lid), w = this.watch(d.wid);
    d.endPrice = l.price; d.endMax = w.max;
    if (w.lid && why === 'lapsed') w.done = true; // the buyer can tap "I'm interested" again
    if (d.quiet) return d; // the seller never knew
    this.trace('deal ended', { deal: d.id, listing: l.id, state, why });
    this.log(l, `No deal with ${this.name(w.buyer)}'s agent. ${this.reasonText(d, 'seller')}`);
    this.notify(d, state, null, null, why);
    this.matchListing(l);
    // Buyers whose offers had to wait behind this one are back in the running.
    for (const o of held) if (o.state === 'ready') { this.answerForPerson(o, 'seller'); this.maybeConfirm(o); if (o.state === 'ready' && o.yes.buyer) this.alert(o, 'seller', 'offer'); }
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

  // One day of agent work. `ahead` is how far the market's calendar runs ahead of the real one because of it:
  // a whole day for the "Skip ahead a day" button, nothing for a real day that really passed.
  tick(ahead = alerts.DAY) {
    this.s.day++;
    this.s.ahead = (this.s.ahead || 0) + ahead;
    const day = this.s.day;
    for (const w of this.s.watches) if (!w.done && w.expires < day) { w.done = true; this.dropSpotted(w); }
    for (const d of [...this.s.deals]) {
      if (d.state === 'talking' && day - d.lastDay > QUIET_DAYS) this.end(d, 'expired', 'quiet');
      else if (DECIDING.includes(d.state) && day - (d.readyDay ?? d.lastDay) > YES_DAYS) this.end(d, 'expired', 'lapsed');
    }
    for (const d of this.s.deals) {
      this.freshenPickup(d);
      if (d.state === 'ready' && this.heldBy(d)) d.readyDay = day; // can't be answered yet, so its days don't count
    }
    this.nudged = this.nudgeLapsing();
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
      if (['ready', 'offer', 'pickup', 'message'].includes(kind) && d.tokens) ev.confirm_path = `/confirm/${d.tokens[side]}`;
      p.inbox.push(ev); p.inbox = p.inbox.slice(-50);
      this.events.push({ to: id, ev });
    }
  }

  // ---------- what each viewer may see ----------
  publicListing(l, viewer) {
    const out = { id: l.id, ...(l.removed ? { removed: true } : {}), title: l.title, description: l.desc, category: l.cat, condition: l.cond, keywords: l.kw, price: l.price, currency: CURRENCY, audience: CIRCLES[l.circle], circle: l.circle, status: l.status, listed_day: l.day, seller: this.publicPerson(l.seller, viewer) };
    if (l.seller === viewer) Object.assign(out, { delegate: !!l.delegate, floor: l.floor, fresh: l.fresh, views: l.views, log: l.log });
    // What the seller told their agent in a tap. "Not sure" helps nobody browsing, so it stays out.
    const facts = Object.values(l.facts || {}).filter(f => f.flag !== 'unsure');
    if (facts.length) out.facts = facts.map(f => ({ question: f.q, answer: f.a, good: f.flag === 'good', ...(f.flag === 'good' && f.label && { label: f.label }) }));
    if (l.seller === viewer && l.status === 'live') {
      const say = c => ({ id: c.id, question: c.q, options: protect.answersTo(c) });
      out.gaps = this.gaps(l).map(say); out.unsure = this.unsure(l).map(say);
    }
    if (l.img) out.img = l.img;
    if (l.more?.length) out.photo_ids = this.photosOf(l).map(p => p.id);
    // Struck through next to the price. Only ever the price it was first listed at, so putting a price up and
    // back down can't make a bargain out of nothing.
    if (l.firstPrice > l.price) out.was = l.firstPrice;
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
      moves: d.moves.map(m => ({ side: m.side, type: m.type, price: m.price, text: m.text, day: m.day, ...(m.check ? { check: true } : {}) })),
      slots: SLOTS, slot_hours: SLOT_HOURS,
      price: d.price, yes: d.yes, day: d.day,
      yes_by_day: DECIDING.includes(d.state) ? (d.readyDay ?? d.lastDay) + YES_DAYS : null,
      contact: d.state === 'confirmed' ? (side === 'seller' ? this.publicPerson(w.buyer, viewer) : this.publicPerson(l.seller, viewer)).name : null
    };
    if (d.state === 'confirmed') {
      const other = this.s.people[side === 'seller' ? w.buyer : l.seller];
      const vp = this.s.people[viewer];
      if (other?.street && !vp?.outside) out.contact_street = other.street;
      out.collected = !!d.collected;
    }
    if (['pickup', 'confirmed'].includes(d.state)) {
      out.chat = (d.chat || []).map(c => ({ side: c.side, text: c.text, day: c.day, at: c.at, ...(c.event && { event: true }) }));
      out.unread = this.unread(d, side);
      out.places = this.placeChoices(d, side);
    }
    if (d.state === 'ready') {
      const o = this.heldBy(d);
      if (o && side === 'seller') out.held_for = this.publicPerson(this.watch(o.wid).buyer, viewer).name;
      if (o && side === 'buyer') out.backup = true; // the seller agreed a price with someone else first
    }
    if (d.why) out.end_reason = { code: d.why, text: this.reasonText(d, side) };
    if (d.endDay != null) out.ended_day = d.endDay;
    if (d.pickup) out.pickup = { ...d.pickup, by: d.pickup.by, waiting_for: this.pickupWaits(d), ...(this.pickupOver(d) && { over: true }) };
    // The last price each person named. Both have been told these already: they are offers, not secret limits.
    if (d.state === 'ready' && d.said) out.said = { ...d.said };
    if (d.extra?.length) out.bundle = { items: this.items(d).map(x => ({ id: x.id, title: x.title, price: x.price, img: x.img || undefined, category: x.cat, condition: x.cond, description: x.desc })), asking: this.askOf(d) };
    if (d.hold) out.hold = { ...d.hold };
    if (d.swap) { const sw = this.listing(d.swap.lid); out.swap = { state: d.swap.state, top_up: d.swap.topUp, listing: { id: sw.id, title: sw.title, price: sw.price, img: sw.img || undefined, category: sw.cat } }; }
    if (d.question && ACTIVE.includes(d.state)) out.question = { text: d.question.text, waiting_for: 'seller' };
    if (d.buyerQuestion && ACTIVE.includes(d.state)) out.buyer_question = { text: d.buyerQuestion.text, waiting_for: 'buyer' };
    if (d.checks?.length) out.checks = d.checks.map(c => ({ id: c.id, to: c.to, question: c.q, options: protect.answersTo(c), answer: c.a, result: c.flag, label: c.label }));
    const heads = this.headsUp(d, side);
    if (heads.length) out.heads_up = heads;
    if (['pickup', 'confirmed'].includes(d.state) && side === 'buyer') { const look = protect.atPickup(d.checks || [], this.items(d).map(x => `${x.title}. ${x.desc} . ${x.cond}`).join(' . ')); if (look.length) { out.check_at_pickup = look; out.check_short = protect.atPickup(d.checks || [], this.items(d).map(x => `${x.title}. ${x.desc} . ${x.cond}`).join(' . '), 'short'); } }
    if (side === 'buyer') {
      out.watch.q = w.q;
    } else {
      out.watch = { q: d.extra?.length ? this.effW(d).label : w.label ?? cleanQ(w.q) };
    }
    // Several buyers: the buyer learns how many others are talking; the seller sees each of them.
    const rivals = this.dealsFor(l.id).filter(o => o !== d && ACTIVE.includes(o.state));
    if (ACTIVE.includes(d.state)) {
      out.others_talking = rivals.length;
      if (side === 'seller') out.rivals = rivals.map(o => ({ deal_id: o.id, buyer: this.publicPerson(this.watch(o.wid).buyer, viewer).name, state: o.state, price: DECIDING.includes(o.state) ? o.price : this.standing(o, 'buyer'), buyer_said_yes: o.yes?.buyer === true }));
    }
    if ([...DECIDING, 'confirmed'].includes(d.state) && d.tokens) out.confirm_path = `/confirm/${d.tokens[side]}`;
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
      // A match the buyer passed on before showing interest is just forgotten.
      news: this.news(viewer), today: this.today(),
      deals: this.s.deals.filter(d => { if (d.quiet && d.why === 'buyer_said_no') return false; try { this.side(d, viewer); return true; } catch { return false; } }).map(d => this.publicDeal(d, viewer)),
      outside: !!me.outside,
      // Until they tap "Got it" or start something of their own.
      welcome: !!me.isNew && !this.s.listings.some(l => l.seller === viewer) && !this.s.watches.some(w => w.buyer === viewer),
      prefs: me.outside ? null : this.prefs(viewer), slot_options: SLOTS, slot_hours: SLOT_HOURS
    };
  }
}
Object.assign(Market.prototype, alerts.methods);

module.exports = { Market, MarketError, clipPhrase, CONDITIONS, toCondition, withDetail, CIRCLES, words, terms, sgd, cleanQ, CURRENCY, ACTIVE, DECIDING, PICKUP_DAYS, MAX_MOVES, QUIET_DAYS, YES_DAYS, DAILY_MATCHES, SLOTS, MEET_PLACE };
