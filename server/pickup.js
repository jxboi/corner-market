// Pickup times and places: the pills people tick, the hours each one means, and how they're said.
'use strict';

// The hours each part of the day covers, and the time an agent suggests inside it (an hour in, so nobody
// has to be there the moment it starts).
const PARTS = {
  morning: { from: 9, to: 12, suggest: '10:00' },
  afternoon: { from: 13, to: 17, suggest: '14:00' },
  evening: { from: 19, to: 22, suggest: '20:00' }
};
const SLOTS = ['Weekday', 'Saturday', 'Sunday'].flatMap(day => Object.keys(PARTS).map(part => `${day} ${part}`));
// Someone who never ticked anything isn't assumed to be free on a working day or a weekend evening.
const DEFAULT_SLOTS = ['Weekday evening', 'Saturday morning', 'Saturday afternoon', 'Sunday morning', 'Sunday afternoon'];
// Used when someone wants to meet in public and neither person has named a spot.
const MEET_PLACE = 'Outside Ada\u2019s corner shop';
const SPOT_MAX = 60;

const partOf = slot => PARTS[slot.split(' ')[1]];
// "19:30" -> "7.30pm", "10:00" -> "10am"
const sayTime = t => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? '.' + String(m).padStart(2, '0') : ''}${h < 12 ? 'am' : 'pm'}`; };
const hoursOf = slot => { const { from, to } = partOf(slot), a = sayTime(`${from}:00`), b = sayTime(`${to}:00`); return `${a.slice(-2) === b.slice(-2) ? a.slice(0, -2) : a} to ${b}`; };
const SLOT_HOURS = Object.fromEntries(SLOTS.map(s => [s, hoursOf(s)]));
const suggestTime = slot => partOf(slot).suggest;
// A time someone asked for, if it falls inside the slot's hours. Null otherwise.
const timeIn = (slot, t) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t)), { from, to } = partOf(slot);
  return m && +m[2] < 60 && +m[1] >= from && +m[1] < to ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
};
// A time someone picked themselves: any hour of the day people meet. Null otherwise.
const clockTime = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t)); return m && +m[2] < 60 && +m[1] >= 7 && (+m[1] < 22 || (+m[1] === 22 && m[2] === '00')) ? `${m[1].padStart(2, '0')}:${m[2]}` : null; };
// Which slot a date and time fall in, for the big print and for checking against the times people ticked.
const slotAt = (date, t) => {
  const dow = new Date(date + 'T00:00:00Z').getUTCDay(), h = +t.slice(0, 2);
  return `${dow === 6 ? 'Saturday' : dow === 0 ? 'Sunday' : 'Weekday'} ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}`;
};
// "Saturday morning, 10am". Deals agreed before times existed only have the slot.
const sayWhen = pk => pk.time ? `${pk.slot}, ${sayTime(pk.time)}` : pk.slot;
// Mid-sentence, only our own fallback loses its capital. "Bishan MRT" and "Elm Road" keep theirs.
const sayPlace = place => place === MEET_PLACE ? place.replace(/^O/, 'o') : place;
const cleanSpot = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, SPOT_MAX).trim();

module.exports = { PARTS, SLOTS, DEFAULT_SLOTS, SLOT_HOURS, MEET_PLACE, SPOT_MAX, partOf, sayTime, suggestTime, timeIn, clockTime, slotAt, sayWhen, sayPlace, cleanSpot };
