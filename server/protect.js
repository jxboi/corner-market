// Looking out for your own person: the questions a careful friend would ask before a deal, and the
// blind spots to point out before they say yes. Pure functions. market.js keeps the answers on the deal
// and on the listing, and ai.js can swap this question list for ones written for the exact item.
//
// Every question is worded so that "yes" is the good answer. Nothing here ever uses a secret price.
'use strict';

const sgd = n => 'S$' + Math.round(n);
const clip = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '\u2026' : s; };

// q: the question. short: what it's about, for a list. label: what we know if the answer is good. about: the same thing in the middle of a sentence.
// good, bad: the one-tap answers (none means it needs typing). told: the listing already covers it, so don't ask.
const TOPICS = {
  works: { q: 'Does it work properly?', short: 'if it works', label: 'Works properly', about: 'whether it works', good: 'Yes, all working', bad: 'Not fully', told: /\b(?:works?|working|functional|powers? (?:on|up)|runs|broken|faulty)\b/i },
  ride: { q: 'Is it safe to ride as it is, brakes included?', short: 'if it\u2019s safe to ride', label: 'Safe to ride', about: 'whether it\u2019s safe to ride', good: 'Yes, safe to ride', bad: 'Needs work first', told: /\b(?:brakes?|safe to ride|rides|serviced|tune-?up)\b/i },
  crash: { q: 'Can you confirm it was never in a crash?', short: 'any crash', label: 'Never in a crash', about: 'whether it was ever in a crash', good: 'Yes, never', bad: 'It was, or I can\u2019t say', told: /\b(?:crash(?:ed)?|accident)\b/i },
  straps: { q: 'Do the straps, locks and brakes all work?', short: 'straps and locks', label: 'Straps and locks work', about: 'whether the straps and locks work', good: 'Yes, all work', bad: 'Not all of them', told: /\b(?:straps?|harness|locks?|brakes?|buckles?)\b/i },
  clean: { q: 'Is it free of stains, smells and bugs?', short: 'stains or smells', label: 'Clean, no smells or bugs', about: 'whether it\u2019s clean and bug-free', good: 'Yes, clean', bad: 'Some marks or smells', told: /\b(?:stain(?:s|ed)?|smells?|clean(?:ed)?|washed|(?:pet|cat|dog|smoke)[- ]free|bugs?)\b/i },
  sturdy: { q: 'Is it sturdy, with no damage?', short: 'damage', label: 'Sturdy, no damage', about: 'whether anything is damaged', good: 'Yes, sturdy', bad: 'Some damage', told: /\b(?:sturdy|scratch(?:es|ed)?|marks?|crack(?:s|ed)?|damaged?|wobbl\w+|dents?|chip(?:s|ped)?)\b/i },
  parts: { q: 'Is everything there, with no parts missing?', short: 'missing parts', label: 'Nothing missing', about: 'whether anything is missing', good: 'Yes, all there', bad: 'Something\u2019s missing', told: /\b(?:complete|missing|all (?:the )?(?:parts|pieces)|all there|incomplete)\b/i },
  size: { q: 'What size is it?', short: 'size', label: 'Size', about: 'the size', told: /\d\s?(?:cm|mm|m|inch(?:es)?|in|ft|")(?![a-z])|\bsize\b|\d+\s?x\s?\d+|\b(?:uk|us|eu)\s?\d/i },
  battery: { q: 'Does the battery still hold a good charge?', short: 'battery', label: 'Battery holds charge', about: 'whether the battery holds charge', good: 'Yes, holds charge', bad: 'Runs down fast', told: /\b(?:batter(?:y|ies)|holds? charge)\b/i },
  account: { q: 'Is it unlocked and signed out of every account?', short: 'accounts signed out', label: 'Unlocked and signed out', about: 'whether it\u2019s unlocked and signed out', good: 'Yes, signed out', bad: 'Not yet', told: /\b(?:unlocked|signed out|factory reset|wiped)\b/i },
  proof: { q: 'Do you have a receipt or other proof it\u2019s yours?', short: 'proof of purchase', label: 'Has proof of purchase', about: 'whether there\u2019s proof of purchase', good: 'Yes, I have proof', bad: 'No proof', told: /\b(?:receipt|proof of purchase|warranty|invoice)\b/i },
  dry: { q: 'Is it waterproof, with nothing torn or missing?', short: 'waterproofing', label: 'Waterproof, nothing missing', about: 'whether it\u2019s waterproof and complete', good: 'Yes, all good', bad: 'Not quite', told: /\b(?:waterproof|leaks?|poles?|no holes|torn)\b/i },
  plays: { q: 'Does it play properly, with nothing cracked?', short: 'if it plays well', label: 'Plays properly', about: 'whether it plays properly', good: 'Yes, plays fine', bad: 'Not fully', told: /\b(?:plays|cracks?|cracked|in tune|broken)\b/i },
  rest: { q: 'Does the listing mention every fault?', short: 'other faults', label: 'No other faults', about: 'whether there are other faults', good: 'Yes, all of them', bad: 'There\u2019s more' }
};
// What kind of thing it is decides what matters, most important first. Read from the title, then the category.
const KINDS = [
  ['safety', /\b(?:car seat|helmet)\b/i, ['crash', 'straps', 'clean']],
  ['pram', /\b(?:pram|buggy|pushchair|stroller|high ?chair)\b|^baby$/i, ['straps', 'clean', 'parts']],
  ['cot', /\b(?:cot|crib)\b/i, ['parts', 'sturdy', 'clean']],
  ['accessory', /\b(?:phone|laptop|tablet|camera|guitar|bike|tv|drum|piano) (?:case|bag|cover|stand|holder|rack|stool|bench|lock|sleeve|strap)\b/i, ['sturdy']],
  ['light', /\b(?:lamps?|lights?|lantern)\b/i, ['works']],
  ['device', /\b(?:phone|iphone|laptop|macbook|tablet|ipad|camera|playstation|xbox|nintendo|smartwatch)\b/i, ['works', 'account', 'battery', 'proof']],
  ['tool', /\b(?:drill|mower|strimmer|saw|sander|vacuum)\b/i, ['works', 'battery', 'parts']],
  ['appliance', /\b(?:tv|television|monitor|speakers?|console|printer|kettle|toaster|microwave|blender|fan|fridge|freezer|washing machine|dryer|air ?fryer|rice cooker|heater)\b|^electronics$/i, ['works', 'parts', 'proof']],
  ['bike', /\b(?:bike|bicycle|scooter|tricycle)\b|^bikes$/i, ['ride', 'parts', 'proof']],
  ['soft', /\b(?:sofa|couch|armchair|mattress|bed|rug|carpet|curtains?|futon)\b/i, ['clean', 'sturdy', 'size']],
  ['furniture', /\b(?:desk|table|chairs?|stool|shelf|shelves|bookcase|bookshelf|drawers|wardrobe|cabinet|dresser)\b|^furniture$/i, ['sturdy', 'size', 'parts']],
  ['ladder', /\bladder\b/i, ['sturdy']],
  ['camping', /\b(?:tent|sleeping bag|kayak|canoe)\b/i, ['dry', 'clean']],
  ['music', /\b(?:guitar|ukulele|violin|keyboard|piano|drums?)\b|^music$/i, ['plays', 'parts']],
  ['toys', /\b(?:lego|duplo|toys?|puzzle|board game|doll)\b|^toys$/i, ['parts', 'clean']],
  ['clothes', /\b(?:jacket|coat|dress|shoes|boots|trainers|jeans|shirt|clothes)\b|^clothes$/i, ['size', 'clean']],
  ['books', /\b(?:books?|novels?|paperbacks)\b|^books$/i, ['parts', 'clean']]
];
const kindOf = l => (KINDS.find(k => k[1].test(l.title)) || KINDS.find(k => k[1].test(l.cat)) || [null, null, ['sturdy', 'parts']]);

// How many questions an item is worth: a S$8 book gets one, a S$90 desk three.
const worth = price => price < 15 ? 1 : price < 50 ? 2 : 3;

// What a careful buyer would still want to know after reading the listing.
function questions(l, { price = l.price, known = {} } = {}) {
  const text = `${l.title}. ${l.desc}. ${l.cond}`;
  // Under S$15 only the thing that matters most is worth anyone's time.
  const ids = price < 15 ? kindOf(l)[2].slice(0, 1) : [...kindOf(l)[2], ...(price >= 50 ? ['rest'] : [])];
  // Something brand new hasn't had time to wear, but can still be incomplete or not theirs to sell.
  const fresh = /^(?:brand )?new\b/i.test(l.cond);
  // The list is cut to size before what's known is taken off, so an answer never brings up another question.
  return ids.filter(id => !(fresh && ['clean', 'sturdy', 'battery', 'plays'].includes(id)) && !TOPICS[id].told?.test(text) && (id !== 'proof' || price >= 150))
    .slice(0, worth(price)).filter(id => !known[id]).map(id => { const { told, ...t } = TOPICS[id]; return { id, ...t }; });
}

// The questions the seller's own agent asked while writing the listing, kept when the seller lists without answering.
// It saw the photo, so they fit the item better than the list above.
const OFF_TOPIC = /https?:|www\.|@|[$\u00a3\u20ac]\s?\d|\b(?:price|pay|paid|paynow|bank|address|phone number|deposit|discount|budget|condition)\b/i;
function ownQuestions(qs) {
  const seen = new Set();
  return (Array.isArray(qs) ? qs : []).map(x => {
    const q = clip(x?.q, 90), options = [...new Set((Array.isArray(x?.options) ? x.options : []).map(o => clip(o, 48)).filter(o => o && !/^not sure$/i.test(o)))].slice(0, 4);
    return { id: 'own-' + (q.toLowerCase().match(/[a-z0-9]+/g) || []).join('-').slice(0, 60), q, short: clip(x?.short, 24) || `\u201c${q}\u201d`, about: `about \u201c${q}\u201d`, options };
  }).filter(x => x.id !== 'own-' && x.options.length >= 2 && ![x.q, x.short, ...x.options].some(t => OFF_TOPIC.test(t)) && !seen.has(x.id) && seen.add(x.id)).slice(0, 3);
}
// Everything still worth asking about a listing: its agent's own questions, then the list above for what they don't cover.
// Whether it's safe always comes first, and is asked even when the agent forgot it.
const SAFETY = ['crash', 'ride'];
function openQuestions(l, { price = l.price } = {}) {
  const known = l.facts || {}, own = l.asked || [];
  if (!own.length) return questions(l, { price, known });
  const covered = own.map(x => `${x.q} ${x.options.join('. ')}`).join('. ');
  const rest = questions(l, { price }).filter(x => !TOPICS[x.id].told?.test(covered)), safe = rest.filter(x => SAFETY.includes(x.id));
  return [...safe, ...own, ...rest.filter(x => !safe.includes(x))].slice(0, Math.max(worth(price), safe.length + own.length)).filter(x => !known[x.id]);
}
// The one-tap answers to a question, or null when it needs typing.
const answersTo = c => c.good ? [c.good, c.bad] : c.options?.length ? c.options : null;

// What a careful seller would want to know about the buyer. Big things need a way home.
const BULKY = /\b(?:sofa|couch|armchair|wardrobe|mattress|bed|bookcase|bookshelf|desk|table|fridge|freezer|washing machine|dryer|piano|cabinet|drawers|dresser|treadmill)\b/i;
const SMALL = /\b(?:lamp|cloth|tennis|runner|book|toy|dolls?|mini|frame|sheets?|linen|cover|mat)\b/i;
const buyerQuestions = items => items.some(l => BULKY.test(l.title) && !SMALL.test(l.title))
  ? [{ id: 'carry', q: 'Do you have a way to get it home?', short: 'how they\u2019ll get it home', label: 'Has a way to get it home', about: 'how they\u2019ll get it home', good: 'Yes, sorted', bad: 'Not yet' }] : [];

// ---------- reading what people wrote ----------
const FAULT = /\b(?:crack(?:s|ed)?|broken?|faulty|fault|rust(?:y|ed)?|stain(?:s|ed)?|torn|ripped|leak(?:s|ing|y)?|dent(?:s|ed)?|damaged?|chipped|missing|snapped|wobbl(?:y|es)|loose|worn out|(?:not|isn['\u2019]?t|doesn['\u2019]?t|don['\u2019]?t|won['\u2019]?t) (?:work(?:ing)?|turn on|charge|close|open|hold)|needs? (?:a |an |some |new )?(?:repair\w*|fix\w*|tune-?up|replac\w*|batter\w*|work|tlc))\b/i;
const NOT_FAULT = /\b(?:no|not|never|without|nothing|zero|isn['\u2019]?t|wasn['\u2019]?t|hasn['\u2019]?t|free (?:of|from))\b[^.;!?]{0,30}$/i;
// Something happened to it: a crash, a drop, a missing part, a recall. "Crash mat", "baby bump" and "by accident" aren't that.
const HAPPENED = /\b(?:crash(?:ed|es)?(?! (?:mat|helmet|pad|cymbal|course)s?\b)|(?<!by )accidents?|collisions?|(?<!baby )bump(?:ed|s)?|knock(?:s|ed)?|(?:been|was|got|i|we|he|she|they|once) (?:hit|dropped)|dropped (?:it|once|twice)|fell (?:off|over|down|out)|recalled|expired|except|apart from|gone|water damaged?|flooded|lost)\b(?![- ]free)/i;
const CRASH = /\b(?:crashed|(?:in|had|after) (?:an?|one|two|some) (?:\w+ ){0,2}(?:crash|accident|collision|bump))\b/i;
const UNSURE = /\b(?:not (?:really |quite |too )?sure|unsure|no idea|(?:don['\u2019]?t|do not) (?:know|remember|think)|can['\u2019]?t (?:say|tell|remember))\b/i;
const parts = text => String(text || '').split(/(?<=[.;!?])\s+|,\s*|\s[\u2013\u2014-]\s|\b(?:but|though|although|however)\b/);
// The first part of the text that `re` finds and that isn't a "no", "never" or "not sure", as written.
function trouble(text, re) {
  for (const part of parts(text)) {
    if (UNSURE.test(part)) continue;
    for (const m of part.matchAll(new RegExp(re.source, 'gi'))) if (!NOT_FAULT.test(part.slice(0, m.index))) return clip(part.replace(/[.;!]+$/, ''), 80);
  }
  return null;
}
// The first thing in the text that says something is wrong, as written. "No cracks" and "nothing missing" don't count.
const fault = text => trouble(text, FAULT);

// good: nothing to worry about. bad: something is wrong. unsure: they can't say. said: their own words, for a person to judge.
// Someone who admits a crash and adds "but looks fine" has still admitted it, so that comes before anything reassuring.
function judge(c, text) {
  const t = String(text || '').trim();
  if (c.good && t === c.good) return 'good';
  if (c.bad && t === c.bad) return 'bad';
  if (c.options?.includes(t)) return fault(t) || trouble(t, HAPPENED) || trouble(t, /\bchips?\b/i) ? 'bad' : UNSURE.test(t) ? 'unsure' : 'said';
  if (c.good && (fault(t) || trouble(t, HAPPENED))) return 'bad';
  if (UNSURE.test(t)) return 'unsure';
  if (!c.good) return 'said';
  // An AI's question can come out the wrong way round ("Has it ever been dropped?"). Then a plain yes is the bad answer.
  const noIsGood = /^(?:no|never|not|none)\b/i.test(c.good), yes = /^(?:yes|yep|yeah|yup)\b/i.test(t), bare = /^\S+[\s,.!]*$/.test(t);
  if (noIsGood) return yes ? 'bad' : bare && /^(?:no|nope|never|none)\b/i.test(t) ? 'good' : 'said';
  if (yes && bare) return 'good';
  if (/^(?:no|nope|not|sadly|unfortunately|afraid)\b/i.test(t) && !/^(?:no|not a|not any)\b[\s,]*(?:other |single )?(?:problems?|issues?|faults?|damage|marks?|stains?|cracks?|scratch\w*|crash\w*|accidents?|bumps?|worries)\b/i.test(t)) return 'bad';
  return 'said';
}

// ---------- blind spots ----------
const either = xs => xs.length < 2 ? xs[0] || '' : `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}`;
const median = ns => { const s = [...ns].sort((a, b) => a - b), i = s.length >> 1; return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };

// Is this price far from what such things usually cost? `usual` is the AI's range; otherwise similar listings
// here, and only when there are at least three. No guess is better than a made-up one.
function priceCheck(price, { usual, similar = [] }) {
  if (usual) return price > usual.high * 1.15 ? { off: 'high', text: `things like this usually go for ${sgd(usual.low)} to ${sgd(usual.high)}`, short: `usually ${sgd(usual.low)} to ${sgd(usual.high)}` }
    : price < usual.low * 0.6 ? { off: 'low', text: `things like this usually go for ${sgd(usual.low)} to ${sgd(usual.high)}`, short: `usually ${sgd(usual.low)} to ${sgd(usual.high)}` } : null;
  if (similar.length < 3) return null;
  const mid = median(similar), text = `${similar.length} similar listings here ask about ${sgd(mid)}`, short = `others ask about ${sgd(mid)}`;
  return price > mid * 1.5 ? { off: 'high', text, short } : price < mid * 0.5 ? { off: 'low', text, short } : null;
}

// What this side's person might miss, most important first. At most `max`, so they get read.
// text is the full sentence, for the chat and for outside agents. short is the same fact for a card with a picture beside it.
// c: { them, checks, open, listing, photo, price, swap, usual, similar, better, outsideAtDoor }
function blindSpots(side, c, max = 3) {
  const out = [], add = (kind, text, short) => out.push({ kind, text, short }), Cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const asked = c.checks.filter(x => x.to !== side), by = f => asked.filter(x => x.flag === f);
  const waiting = asked.filter(x => x.a == null).map(x => x.short || x.about);
  const pc = c.swap ? null : priceCheck(c.price, c);
  if (side === 'buyer') {
    for (const x of by('bad')) add('answer', `I asked ${x.about}. ${c.them} said \u201c${clip(x.a, 90)}\u201d.${x.held ? ' I took your offer back so you can look again.' : ''}`, `${Cap(x.short || x.about)}: \u201c${clip(x.a, 90)}\u201d.${x.held ? ' I took your offer back.' : ''}`);
    const f = fault(c.listing) || trouble(c.listing, CRASH);
    if (f) add('fault', `The listing mentions \u201c${f}\u201d. Make sure the price allows for it.`, `\u201c${f}\u201d`);
    if (pc?.off === 'high') add('price', `${sgd(c.price)} is on the high side: ${pc.text}.`, `Pricey: ${pc.short}`);
    if (pc?.off === 'low') add('price', `${sgd(c.price)} is unusually cheap: ${pc.text}. Look it over before you pay.`, `Very cheap: ${pc.short}`);
    if (waiting.length || c.open) add('waiting', `${c.them} hasn\u2019t answered yet: ${[...(c.open ? ['your question'] : []), ...waiting].join(', ')}.`, `${c.them} hasn\u2019t said: ${[...(c.open ? ['your question'] : []), ...waiting].join(', ')}`);
    if (by('unsure').length) add('unsure', `${c.them} isn\u2019t sure ${either(by('unsure').map(x => x.about))}. Check before you pay.`, `${c.them} isn\u2019t sure: ${by('unsure').map(x => x.short || x.about).join(', ')}`);
    if (!c.photo) add('photo', 'There\u2019s no photo, so look it over before you pay.', 'No photo');
  } else {
    if (c.better) add('better', `${c.better.name} may pay more: ${sgd(c.better.price)} ${c.better.offered ? 'is their offer' : 'looks likely'}.`, `${c.better.name} ${c.better.offered ? 'offers' : 'may pay'} ${sgd(c.better.price)}`);
    for (const x of by('bad')) add('answer', `I asked ${x.about}. ${c.them} said \u201c${clip(x.a, 90)}\u201d.`, `${Cap(x.short || x.about)}: \u201c${clip(x.a, 90)}\u201d`);
    if (pc?.off === 'low') add('price', `${sgd(c.price)} is low: ${pc.text}.`, `Low: ${pc.short}`);
    if (waiting.length) add('waiting', `${c.them} hasn\u2019t said yet: ${waiting.join(', ')}.`, `${c.them} hasn\u2019t said: ${waiting.join(', ')}`);
    if (by('unsure').length) add('unsure', `${c.them} isn\u2019t sure ${either(by('unsure').map(x => x.about))}.`, `${c.them} isn\u2019t sure: ${by('unsure').map(x => x.short || x.about).join(', ')}`);
    if (c.outsideAtDoor) add('door', 'This buyer comes through an outside agent, and pickup is at your door. You can pick a public spot instead.', 'Outside agent, pickup at your door');
  }
  return out.slice(0, max);
}

// Once it's agreed: what the buyer should still look at before handing over cash.
// say: 'about' reads inside a sentence, 'short' as an item on a list.
const atPickup = (checks, listing, say = 'about') => [...checks.filter(x => x.to === 'seller' && (x.a == null || x.flag === 'unsure' || x.flag === 'bad')).map(x => x[say] || x.about), ...(fault(listing) ? [`\u201c${fault(listing)}\u201d`] : [])].slice(0, 3);

module.exports = { worth, TOPICS, kindOf, questions, ownQuestions, openQuestions, answersTo, buyerQuestions, fault, trouble, judge, priceCheck, blindSpots, atPickup, clip };
