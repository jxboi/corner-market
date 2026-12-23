// Alerts: tell a person only when something is theirs to do, or when the other person makes a move.
// Agent-to-agent haggling never raises one. An alert holds a deal, a side and a kind, never any text:
// the words are written when it is read or sent, from what is true then, so one that has been dealt
// with simply disappears. The words never include a secret price, and the only things people typed in them
// are titles, names and pickup spots, which go through plain().
'use strict';
const { partOf, sayTime, sayPlace } = require('./pickup');

const DAY = 864e5;
const TZ = process.env.MARKET_TZ || 'Asia/Singapore';
const REMIND_HOUR = 8;  // pickup reminders go out from 8 in the morning
const LATE_MINUTES = 120; // how long after the pickup time to ask whether it happened
const KEEP = 60;        // most alerts kept per person
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Kinds with something to decide on the deal's own card. Only the most pressing one per deal is sent.
const DECIDE = ['lapse', 'place', 'answer', 'offer', 'ready'];
// Kinds with no card asking for a tap, so the app lists them itself until they're read.
const NEWS = ['agreed', 'moved', 'out', 'message', 'pickup'];

const parts = ms => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, dow: WEEKDAYS.indexOf(p.weekday), hour: +p.hour, minute: +p.minute };
};
const fits = (slot, dow) => slot.startsWith('Weekday') ? dow >= 1 && dow <= 5 : slot.startsWith(WEEKDAYS[dow]);
const sayDate = date => new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
// Titles and names are typed by people and outside agents. One line, short, and nothing a chat app turns into a link.
const plain = (s, n = 60) => {
  s = String(s ?? '').replace(/\s+/g, ' ').replace(/\w+:\/\//g, '').replace(/[@/]/g, ' ').replace(/\.(?=\w)/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '\u2026' : s;
};
const other = side => side === 'seller' ? 'buyer' : 'seller';

// Mixed into Market, so `this` is the market.
const methods = {
  // The market's calendar: real time, plus any days skipped with the button or run fast in a demo.
  calendar() { return this.now() + (this.s.ahead || 0); },
  today() { return parts(this.calendar()).date; },

  personOn(d, side) { return side === 'seller' ? this.listing(d.lid).seller : this.watch(d.wid).buyer; },

  // ---------- raising ----------
  alert(d, side, kind) {
    const to = this.personOn(d, side), p = this.person(to);
    if (p.outside || p.demo) return; // outside agents have /events; demo neighbours decide on their own
    const a = { id: ++this.s.seq, to, deal: d.id, side, kind, at: this.now() };
    if (!this.alertStands(a)) return;
    const mine = (this.s.alerts ||= []);
    if (mine.some(x => x.to === to && x.deal === d.id && x.kind === kind && !x.sent)) return; // already on its way
    this.s.alerts = mine.filter(x => !(x.to === to && x.deal === d.id && x.kind === kind));
    this.s.alerts.push(a);
    const all = this.s.alerts.filter(x => x.to === to);
    if (all.length > KEEP) this.s.alerts = this.s.alerts.filter(x => x !== all[0]);
    this.trace('alert', { to, kind, deal: d.id });
  },

  // A deal both sides were deciding on is ending. Tell the person who didn't end it, but only about a
  // "no" from the other person, or when an offer they had made is gone. A lapse had its own nudge.
  alertEnd(d, why) {
    if (!['ready', 'pickup', 'confirmed'].includes(d.state)) return;
    const side = { seller_said_no: 'buyer', buyer_said_no: 'seller', seller_called_off: 'buyer', buyer_called_off: 'seller' }[why]
      || (['sold_to_other', 'paused', 'circle'].includes(why) && d.yes?.buyer === true ? 'buyer' : null);
    if (side) { d.out = side; this.alert(d, side, 'out'); }
  },

  // Deals that end at the next daily step unless someone acts now. Returns how many people were nudged.
  nudgeLapsing() {
    const { YES_DAYS, QUIET_DAYS } = require('./market');
    let n = 0;
    for (const d of this.s.deals) {
      const swap = d.state === 'talking' && d.swap?.state === 'asked' && this.s.day - d.lastDay === QUIET_DAYS;
      const decide = ['ready', 'pickup'].includes(d.state) && this.s.day - (d.readyDay ?? d.lastDay) === YES_DAYS;
      for (const side of swap ? ['seller'] : decide ? ['seller', 'buyer'] : []) {
        const p = this.person(this.personOn(d, side));
        if (p.outside || p.demo || (decide && !this.dueFrom(d, side))) continue;
        this.alert(d, side, 'lapse'); n++;
      }
    }
    return n;
  },

  // ---------- pickup days ----------
  // The next n days, today first, in the market's calendar.
  nextDays(n) { const now = this.calendar(); return Array.from({ length: n }, (_, i) => ({ i, ...parts(now + i * DAY) })); },
  // "Saturday morning" as a date: the next one. Once its hours have started, it means next week's.
  nextDate(slot) { const start = partOf(slot).from; return this.nextDays(8).find(x => fits(slot, x.dow) && (x.i > 0 || x.hour < start)).date; },
  // The last day like that in the next `days` days, if there is one.
  lastDate(slot, days) { return this.nextDays(days + 1).filter(x => x.i > 0 && fits(slot, x.dow)).at(-1)?.date; },
  passed(pk) { const t = parts(this.calendar()); return pk.date < t.date || (pk.date === t.date && !!pk.time && t.hour >= +pk.time.slice(0, 2)); },
  sayDay(pk) { return `${pk.date ? sayDate(pk.date) : pk.slot}${pk.time ? `, ${sayTime(pk.time)}` : ''}`; },
  // The pickup both people confirmed. While a change waits for an answer, that's still the one before it.
  agreedPickup(d) { return d.pickup?.state === 'agreed' ? d.pickup : d.pickup?.was || null; },
  // The agreed time came and went, and nobody has said it was collected. Two hours' grace, for people running late.
  pickupOver(d) {
    const pk = d.pickup, t = parts(this.calendar());
    if (d.state !== 'confirmed' || d.collected || pk?.state !== 'agreed' || !pk.date) return false;
    return pk.date < t.date || (pk.date === t.date && !!pk.time && t.hour * 60 + t.minute >= +pk.time.slice(0, 2) * 60 + +pk.time.slice(3) + LATE_MINUTES);
  },
  // Is this deal waiting for this person: on the price, or on the place and time? A seller has nothing to decide until there's an offer.
  dueFrom(d, side) { return d.state === 'ready' ? d.yes?.[side] == null && (side === 'buyer' || (d.yes?.buyer === true && !this.heldBy(d))) : d.state === 'pickup' && this.pickupWaits(d).includes(side); },

  // Checked every minute: on the day, remind both people once. After the time has gone, ask both once if it happened.
  remindPickups({ anyHour = false } = {}) {
    const t = parts(this.calendar());
    if (!anyHour && t.hour < REMIND_HOUR) return 0;
    let n = 0;
    for (const d of this.s.deals) {
      if (this.pickupOver(d) && !d.pickup.asked) {
        d.pickup.asked = d.pickup.reminded = true; n++;
        for (const side of ['seller', 'buyer']) this.alert(d, side, 'happened');
        continue;
      }
      const pk = d.state === 'confirmed' && !d.collected && this.agreedPickup(d);
      if (!pk || pk.date !== t.date || pk.reminded) continue;
      pk.reminded = true; n++;
      for (const side of ['seller', 'buyer']) this.alert(d, side, 'pickup');
    }
    return n;
  },

  // ---------- reading ----------
  // Is it still worth saying? Anything answered, decided or read since then isn't.
  alertStands(a) {
    const d = this.s.deals.find(x => x.id === a.deal);
    if (!d || a.seen) return false;
    const active = ['talking', 'ready', 'pickup'].includes(d.state), theirs = other(a.side), set = this.agreedPickup(d);
    const deciding = this.dueFrom(d, a.side);
    switch (a.kind) {
      case 'question': return (active && !!(a.side === 'seller' ? d.question || d.swap?.state === 'asked' : d.buyerQuestion))
        || (a.side === 'seller' && d.hold?.state === 'asked')
        || (d.state === 'confirmed' && !d.collected && this.pickupWaits(d).includes(a.side));
      case 'ready': return deciding && d.state === 'ready';
      case 'answer': return deciding;
      case 'place': return deciding && d.state === 'pickup';
      case 'offer': return deciding && d.state === 'ready' && d.yes?.[theirs] === true;
      case 'lapse': return deciding || (d.state === 'talking' && a.side === 'seller' && d.swap?.state === 'asked');
      case 'agreed': return d.state === 'confirmed' && !d.collected && !this.pickupOver(d);
      case 'moved': return d.state === 'confirmed' && !d.collected && d.pickup?.state === 'agreed';
      case 'message': return ['pickup', 'confirmed'].includes(d.state);
      case 'out': return d.out === a.side;
      case 'pickup': return d.state === 'confirmed' && !d.collected && set?.date === this.today() && !this.pickupOver(d);
      case 'happened': return this.pickupOver(d);
      default: return false;
    }
  },

  alertText(a) {
    const d = this.deal(a.deal), l = this.listing(d.lid), sell = a.side === 'seller', theirs = other(a.side);
    const who = plain(this.publicPerson(this.personOn(d, other(a.side)), a.to).name.split(/,| \(/)[0], 40);
    const item = plain(l.title) + (d.extra?.length ? ` and ${d.extra.length} more` : ''), it = `${sell ? 'your' : 'the'} ${item}`;
    const swap = d.swap?.state === 'agreed', price = `S$${Math.round(d.price)}`;
    const plan = pk => {
      const at = pk.time ? sayTime(pk.time) : pk.slot.split(' ')[1]; // agreed before times existed: just "morning"
      return `${pk.date === this.today() ? 'today' : pk.date ? sayDate(pk.date) : pk.slot}, ${at}, ${plain(sell ? sayPlace(pk.place).replace('the seller\u2019s door', 'your door') : sayPlace(pk.place), 80)}`;
    };
    const pk = d.pickup, set = this.agreedPickup(d);
    const agreed = d.yes?.[theirs] === true, mine = d.said?.[a.side], moved = agreed && !swap && mine && mine !== d.price;
    const choices = sell || (agreed && !swap) ? 'Accept, ask more or pass.' : 'Make offer, ask more or pass.';
    const decide = swap ? `${who} is happy to swap for ${it}. ${choices}`
      : moved ? `${who} ${sell ? 'offers' : 'wants'} ${price} for ${it}. You said S$${Math.round(mine)}. ${choices}`
      : agreed ? (sell ? `${who} offers ${price} for ${it}. ${choices}` : `${who} is happy with ${price} for ${it}. ${choices}`)
      : `Ready for you: ${item}, likely ${price} with ${who}. ${choices}`;
    const where = !pk ? '' : pk.state === 'proposed' && pk.by === theirs ? `${who} is happy with ${plan(pk)}, for ${it}. Confirm it, or suggest another.`
      : `You and ${who} agreed on ${swap ? 'the swap' : price} for ${it}. ${pk.date ? `Next, confirm the place and time: ${plan(pk)}.` : 'Next, pick a place and time.'}`;
    switch (a.kind) {
      case 'place': return where;
      case 'question':
        if (sell && d.swap?.state === 'asked') return `${who} offers a swap for ${it}. Only you can decide.`;
        if (sell && d.hold?.state === 'asked') return `${who} asks you to hold ${it} for longer than your agent can agree.`;
        if (!(sell ? d.question : d.buyerQuestion) && pk?.date) return `${pk.by === theirs ? `${who} suggests` : 'There\u2019s a new suggestion:'} ${plan(pk)}, for picking up ${it}. Does that work?`;
        return `${who} has a question about ${it} that your agent couldn\u2019t answer.`;
      case 'answer': return `${who} answered your question. ${d.state === 'pickup' ? where : decide}`;
      case 'lapse': return d.state === 'talking' ? `Last day to answer ${who}\u2019s swap offer for ${it}.` : `Last day to ${d.state === 'pickup' ? `confirm. ${where}` : `decide. ${decide}`}`;
      case 'agreed': return `It\u2019s agreed: ${item} with ${who}. ${set ? `Pickup ${plan(set)}. ` : ''}${swap && !d.price ? 'It\u2019s a swap, so no cash.' : `${sell ? 'Collect' : 'Bring'} ${price} cash.`}`;
      case 'moved': return `Pickup for ${it} with ${who} is ${plan(pk)}.`;
      case 'message': return `${who} sent you a message about ${it}.`;
      case 'out': return d.why === 'sold_to_other' ? `${item} went to another buyer.` : d.why === 'paused' || d.why === 'circle' ? `${who} took ${item} off the market.` : /called_off$/.test(d.why) ? `${who} called off the deal for ${it}.${sell ? ' It\u2019s back on sale.' : ''}` : `${who} backed out of ${it}.`;
      case 'happened': return `Did the pickup happen? ${item} with ${who}, ${plan(set)}. Say yes, change the time or call it off.`;
      case 'pickup': return `Pickup today: ${item}, ${plan(set).replace(/^today, /, '')}. ${swap && !d.price ? 'It\u2019s a swap, so no cash.' : `${sell ? 'Collect' : 'Bring'} ${price} cash.`}`;
      default: {
        // Still one alert: it says when there's something to answer or know before deciding.
        if (a.kind !== 'ready' && !(a.kind === 'offer' && sell)) return decide;
        const ask = (d.checks || []).filter(c => c.to === a.side && c.a == null).length, know = this.headsUp(d, a.side).filter(h => !['photo', 'waiting', 'unsure'].includes(h.kind)).length;
        return decide + (ask ? ` ${ask > 1 ? `${ask} quick questions` : 'One quick question'} for you first.` : '') + (know ? ` I spotted ${know > 1 ? `${know} things` : 'one thing'} to know before you say yes.` : '');
      }
    }
  },

  // What the app lists under "Needs you" besides the deal cards that ask for a tap.
  news(who) {
    return (this.s.alerts || []).filter(a => a.to === who && NEWS.includes(a.kind) && this.alertStands(a))
      .map(a => ({ id: a.id, deal_id: a.deal, kind: a.kind, text: this.alertText(a) })).reverse();
  },

  // Read: by id, or everything on a deal (optionally one kind).
  seen(who, { id, deal, kind }) {
    let n = 0;
    for (const a of this.s.alerts || []) if (a.to === who && !a.seen && NEWS.includes(a.kind) && (id ? a.id === id : a.deal === deal && (!kind || a.kind === kind))) { a.seen = true; n++; }
    return n;
  },

  // ---------- sending ----------
  // Alerts wait `waitMs` from the first one, then go out together, one batch per person.
  takeAlerts(waitMs) {
    const t = this.now(), out = [], mine = new Map();
    for (const a of this.s.alerts || []) if (!a.sent) mine.set(a.to, [...(mine.get(a.to) || []), a]);
    for (const [to, list] of mine) {
      if (t - Math.min(...list.map(a => a.at)) < waitMs) continue;
      for (const a of list) a.sent = true;
      const good = list.filter(a => this.alertStands(a));
      const top = d => Math.min(...good.filter(a => a.deal === d && DECIDE.includes(a.kind)).map(a => DECIDE.indexOf(a.kind)));
      const batch = good.filter(a => !DECIDE.includes(a.kind) || DECIDE.indexOf(a.kind) === top(a.deal));
      if (batch.length) out.push({ to, alerts: batch, lines: batch.map(a => ({ deal: a.deal, text: this.alertText(a) })) });
    }
    // Sent and with nothing left to show in the app: forget it.
    if (this.s.alerts) this.s.alerts = this.s.alerts.filter(a => !a.sent || (NEWS.includes(a.kind) && this.alertStands(a)));
    return out;
  },
  // Sending failed: put them back for the next try.
  returnAlerts(batch) {
    for (const a of batch.alerts) { a.sent = false; if (!this.s.alerts.includes(a)) this.s.alerts.push(a); }
  }
};

module.exports = { methods, DAY, sayDate, plain };
