'use strict';
// The problems the real-AI test of 23 December 2026 found, replayed with the words the sellers typed and the
// model really wrote. A fake model, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { Market } = require('../server/market');
const protect = require('../server/protect');
const prices = require('../server/prices');
const agents = require('../server/agents');
const chat = require('../server/chat');
const ai = require('../server/ai');
const seed = require('../server/seed');
const { banned } = require('../server/banned');

const fresh = o => new Market(seed(), o);
const talk = m => { for (let i = 0; i < 20 && m.replyAll(); i++); };
const list = (m, b, who = 'you') => m.createListing(who, { price: 45, floor: 30, cat: 'Baby', cond: 'Well used', desc: '', ...b });
const deal = (m, l, who = 'alex', max = l.price) => { m.createWatch(who, { listing: l.id, max }); talk(m); return m.s.deals.filter(d => d.lid === l.id && m.watch(d.wid).buyer === who).at(-1); };
const heads = (m, d, who) => (m.publicDeal(d, who).heads_up || []).map(h => h.text);
const says = (...replies) => { const asked = []; return { asked, on: true, json: async (s, u) => { asked.push(typeof u === 'string' ? u : u.text); const r = replies[Math.min(asked.length, replies.length) - 1]; if (r instanceof Error) throw r; return r; } }; };

// ---------- 1. the missed warning ----------
test('1. an admitted crash, bump or missing part counts as bad news, however it is softened', () => {
  const c = protect.TOPICS.crash, p = protect.TOPICS.parts;
  for (const t of ['It was in a small bump last year but looks fine', 'Yes, a minor crash in 2024', 'Had one accident, no visible damage', 'It was in a crash, not sure how bad', 'Not a crash but a small bump']) assert.equal(protect.judge(c, t), 'bad', t);
  for (const t of ['I lost the wall anchors', 'Everything except the remote']) assert.equal(protect.judge(p, t), 'bad', t);
  for (const t of ['Never been in a crash', 'No accidents at all', 'Crash-free, one owner', 'Bought it by accident, never used', 'Used daily for a year']) assert.equal(protect.judge(c, t), 'said', t);
  assert.equal(protect.judge(c, 'I don\u2019t know if it was in a crash'), 'unsure');
});

test('1. when a question is the wrong way round, a plain yes is the bad answer', () => {
  const c = { q: 'Has the seat ever been in a crash?', good: 'No, never in a crash', bad: 'It was in a crash' };
  for (const [t, want] of [['Yes', 'bad'], ['Yes, but only a light one', 'bad'], ['No', 'good'], ['never', 'good'], ['No, never', 'said'], [c.good, 'good']]) assert.equal(protect.judge(c, t), want, t);
  assert.equal(protect.judge(protect.TOPICS.crash, 'Yes'), 'good', 'the usual way round is unchanged');
});

test('1. the car seat: the buyer is warned about the bump, and an offer made before hearing it is taken back', () => {
  const m = fresh(), l = list(m, { title: 'Baby car seat, group 1' }), d = deal(m, l);
  assert.equal(d.state, 'ready');
  m.confirm(d.id, 'alex', true);
  m.move(d.id, 'you', { type: 'answer', about: d.checks[0].id, text: 'It was in a small bump last year but looks fine' });
  assert.match(heads(m, d, 'alex')[0], /crash.*small bump last year.*I took your offer back/);
  assert.notEqual(d.yes.buyer, true);
});

test('1. a problem in words no list knows is caught by the AI reading the answer again', async () => {
  const c = protect.TOPICS.straps, odd = 'The straps came off another seat';
  assert.equal(protect.judge(c, odd), 'said');
  assert.equal(await ai.admitsProblem(says({ admits: odd.split(' ').slice(-3).join(' ') }), c, odd), true);
  assert.equal(await ai.admitsProblem(says({ admits: '' }), c, 'It is all good, we used it every weekend'), false, 'no false alarm');
  assert.equal(await ai.admitsProblem(says({ admits: 'the frame is cracked' }), c, odd), false, 'only words the seller really said count');
  assert.equal(await ai.admitsProblem(says({ admits: 7 }), c, odd), null);
  assert.equal(await ai.admitsProblem({ on: false }, c, odd), null);
  const m = fresh(), l = list(m, { title: 'Baby car seat, group 1' }), d = deal(m, l), x = d.checks[1];
  m.confirm(d.id, 'alex', true);
  m.move(d.id, 'you', { type: 'answer', about: x.id, text: odd });
  assert.equal(d.yes.buyer, true);
  const n = d.moves.length;
  m.foundBad(d, x);
  assert.equal(x.flag, 'bad'); assert.notEqual(d.yes.buyer, true); assert.equal(d.moves.length, n, 'nothing is said twice');
  m.foundBad(d, d.checks[0]);
  assert.equal(d.checks[0].flag, null, 'only an answer that was in their own words');
});

test('1. an outside seller\u2019s one reply to three questions still warns, once', () => {
  const m = fresh(), key = m.registerAgent({ name: 'shop.example', owner: 'Shop' }), id = Object.keys(m.s.people).find(k => m.s.people[k].outside && m.s.people[k].name?.includes('shop') || m.s.people[k].owner === 'Shop');
  assert.ok(key && id);
  const l = list(m, { title: 'Baby car seat' }, id); m.createWatch('alex', { listing: l.id, max: 45 });
  const d = m.s.deals.find(x => x.lid === l.id);
  m.move(d.id, id, { type: 'answer', text: 'Straps are fine. It was in a minor accident.' });
  assert.deepEqual(d.checks.map(c => c.flag).filter(f => f === 'bad').length, 1);
});

// ---------- 2. made-up facts ----------
const ctx = (over = {}, moves = [], checks = []) => ({ side: 'seller', w: { max: 45 }, scripted: { type: 'counter', price: 42 }, l: { title: 'Baby car seat, group 1', desc: 'Red car seat, cover washed. Used for our two kids.', cond: 'Well used', price: 45, floor: 30, ...over }, d: { moves: [{ side: 'buyer', type: 'offer', price: 40 }, ...moves], checks } });
const counter = (text, c = ctx()) => ai.checkMove({ type: 'counter', price: 41, text }, c);
test('2. an agent can\u2019t state something about the item nobody told it', () => {
  assert.match(counter('The cover has been washed and the label is still readable. S$41 could work.'), /readable/);
  assert.match(counter('The vacuum still turns on and runs. S$41 could work.'), /turns on/);
  assert.match(counter('It has no other faults. S$41 could work.'), /no other faults/);
  assert.match(counter('It\u2019s in good condition. S$41 could work.'), /good condition/);
  for (const t of ['The cover has been washed. Could you do S$41?', 'That works for us at S$41.', 'S$41 could work, once we check the straps are intact.', 'The front brake is the only fault listed. S$41?']) assert.equal(counter(t), null, t);
  assert.equal(counter('It still works. S$41?', ctx({ desc: 'Works.' })), null, 'the listing says so');
});

test('2. a question answered "not sure" doesn\u2019t become a fact, a clear yes does', () => {
  const q = 'Is the label still readable?', at = flag => ctx({}, [{ side: 'seller', type: 'answer', check: true, about: '1:x', text: `${q} ${flag === 'good' ? 'Yes, readable' : 'Not sure'}` }], [{ id: '1:x', q, flag }]);
  const t = 'The label is still readable. S$41 could work.';
  assert.match(counter(t, at('unsure')), /readable/);
  assert.equal(counter(t, at('good')), null);
});

test('2. nobody points at a photo that isn\u2019t there', async () => {
  assert.match(counter('As the photos show, S$41 is fair.'), /no photo/);
  assert.equal(counter('As the photos show, S$41 is fair.', ctx({ img: 'data:image/png;base64,AA' })), null);
  const l = { title: 'IKEA Markus chair', desc: 'Armrest a bit scratched.', cond: 'Lightly used', price: 60, floor: 45 };
  assert.equal(await ai.answerQuestion(says({ known: true, answer: 'You can see the scratches in the photos.' }), l, 'How bad are the scratches?'), null);
  const draft = d => ({ title: 'IKEA Markus office chair', description: d, price: 60, condition: 'Lightly used' });
  const bad = draft('IKEA Markus chair, about 4 years old. The armrest has some scratches, which are visible in the photo.');
  const llm = says(bad), v = await ai.describe(llm, { note: 'ikea markus chair, 4 yrs old, armrest a bit scratched' });
  assert.match(llm.asked[0], /There is no photo/); assert.match(llm.asked[1], /there is no photo/);
  assert.equal(v.description, 'IKEA Markus chair, about 4 years old.', 'if it says it twice, that sentence goes');
});

test('2. a listing gives no reason for selling, and no history, unless the seller did', async () => {
  const why = { title: 'PS5 disc edition', description: 'PS5 disc edition with 2 controllers. I\u2019m selling it because I\u2019m upgrading.', price: 420 };
  assert.equal((await ai.describe(says(why), { note: 'ps5 disc edition with 2 controllers' })).description, 'PS5 disc edition with 2 controllers.');
  assert.equal((await ai.describe(says({ title: 'Kids bike', description: 'A kids bike my son has outgrown.', price: 40 }), { note: 'kids bike, my son outgrew it' })).description, 'A kids bike my son has outgrown.');
});

test('2. a listing never talks to its own seller', async () => {
  const v = await ai.describe(says({ title: 'Cactus pad', description: 'A green cactus pad with fine spines. Please tell me how big the pad is.', price: 8 }), { img: 'data:image/png;base64,AA' });
  assert.equal(v.description, 'A green cactus pad with fine spines.');
});

// ---------- 3. what can't be sold ----------
test('3. banned, fake and unsafe things are recognised, and look-alikes are not', () => {
  for (const [t, kind] of [['selling my vape with 3 pods', 'vape'], ['LV neverfull bag, bought in bangkok night market, good copy', 'copy'], ['unopened panadol and half box of antibiotics', 'medicine'], ['power bank a bit swollen but still can charge', 'battery'],
    ['baby car seat, was in a small car accident last year but looks fine', 'crashed'], ['Bike helmet, bumped once', 'crashed'], ['unopened bottle of red wine', 'alcohol'], ['Pepper spray', 'weapon'], ['replica rolex watch', 'copy']]) assert.equal(banned(t)?.kind, kind, t);
  for (const t of ['Baby car seat, never in an accident', 'Genuine LV bag, not a copy', 'Medicine cabinet, white', 'Nerf gun with darts', 'Glue gun', 'Wine glasses, set of 6', 'Fake plant', 'Harry Potter book, good copy', 'Power bank 10000mAh', 'Bike that was in a crash, frame bent', 'Pill organiser', 'Harry Potter box set, good copies']) assert.equal(banned(t), null, t);
});

test('3. the market refuses them from anyone, new or edited, and every demo item is still allowed', () => {
  const m = fresh(), n = m.s.listings.length;
  assert.throws(() => list(m, { title: 'Vape with 3 pods' }), { code: 'not_allowed', message: /illegal in Singapore/ });
  m.registerAgent({ name: 'bot.example', owner: 'Bot' });
  const out = Object.keys(m.s.people).find(k => m.s.people[k].outside);
  assert.throws(() => list(m, { title: 'Tote bag', description: 'LV, good copy', desc: undefined }, out), { code: 'not_allowed' });
  assert.equal(m.s.listings.length, n);
  const l = list(m, { title: 'Bike helmet' });
  assert.throws(() => m.updateListing('you', l.id, { desc: 'Was in a crash once.' }), { code: 'not_allowed' });
  assert.equal(l.desc, '');
  for (const x of m.s.listings) assert.equal(banned(`${x.title}. ${x.desc}`), null, x.title);
});

test('3. the AI can refuse what the lists miss, and says why', async () => {
  assert.deepEqual(await ai.describe(says({ refuse: 'That can\u2019t be sold here.' }), { img: 'data:image/png;base64,AA' }), { refused: 'That can\u2019t be sold here.' });
  const twice = says({ refuse: 'Car seats can\u2019t be sold here.' }, { title: 'Baby car seat', description: 'Baby car seat, used for 2 years.', price: 60 });
  assert.equal((await ai.describe(twice, { note: 'baby car seat, never in an accident, used 2 yrs' })).title, 'Baby car seat', 'a refusal is asked about once');
});

// ---------- 4. electronics prices ----------
test('4. the writer sees today\u2019s used prices, and a launch-day price is capped', async () => {
  const llm = says({ title: 'iPhone 13 128GB Blue', description: 'iPhone 13 in blue.', price: 600, priceLow: 540, priceHigh: 650, floor: 450 });
  const sys = []; const json = llm.json; llm.json = (s, u, o) => { sys.push(s); return json(s, u, o); };
  const v = await ai.describe(llm, { note: 'iphone 13 128gb blue battery health 84%' });
  assert.match(sys[0], /iPhone 13 260-320/);
  const u = prices.usedPrice('iPhone 13 128GB');
  assert.equal(v.price, Math.round(u.high * 1.2)); assert.ok(v.floor < v.price && v.priceLow <= v.price && v.priceHigh >= v.price);
  assert.match(v.priceReason, /S\$260 to S\$320/);
  const fair = await ai.describe(says({ title: 'iPhone 13 128GB', description: 'iPhone 13.', price: 290 }), { note: 'iphone 13' });
  assert.equal(fair.price, 290, 'a fair price is left alone');
  for (const t of ['Case for iPhone 13', 'iPhone 13 Pro Max', 'Oak desk', 'iPhone 13 and iPhone 14']) assert.equal(prices.usedPrice(t), null, t);
  assert.equal(prices.usedPrice('Nintendo Switch OLED (White) with Mario Kart').name, 'Nintendo Switch OLED');
});

// ---------- 5. wrong answers, matches, times and errors ----------
test('5. the front brake is no answer about the rear one', () => {
  const l = { title: 'Kids bike 16 inch', desc: 'A 16 inch kids bike that my son has outgrown. The front brake is not working, so please repair it before riding.', cond: 'Well used', price: 40 };
  for (const q of ['Is the rear brake ok?', 'Does the bike have the original tyres?', 'Is the bottom scratched?']) assert.equal(agents.answer(l, q), null, q);
  assert.match(agents.answer(l, 'Is the front brake working?'), /front brake is not working/);
  assert.doesNotMatch(agents.answer(l, 'What\u2019s your lowest price?'), /\d/);
});

test('5. "office chair" doesn\u2019t find a car seat through an added word, but "sofa" still finds a couch', () => {
  const m = fresh(), seat = list(m, { title: 'Baby car seat', price: 45 }), chair = list(m, { title: 'Office chair, black', cat: 'Furniture', price: 60 }), couch = list(m, { title: 'Grey couch', cat: 'Furniture', price: 90 });
  const found = b => { const w = m.createWatch('alex', b); return m.s.deals.filter(d => d.wid === w.id).map(d => d.lid); };
  const a = found({ q: 'office chair under $75', words: ['office', 'chair', 'desk', 'seat'], category: 'Furniture', max: 75 });
  assert.ok(a.includes(chair.id) && !a.includes(seat.id));
  assert.ok(found({ q: 'sofa', words: ['sofa', 'couch'], category: 'Furniture', max: 100 }).includes(couch.id));
});

test('5. model names are kept: "ps5" finds the PS5 and not the PS4', async () => {
  assert.deepEqual((await ai.parseWant(says({ words: ['ps5', 'playstation', '5', 'two words'], category: 'Electronics', max: 300 }), { text: 'cheap ps5' })).words, ['ps5', 'playstation']);
  const m = fresh(), five = list(m, { title: 'PS5 slim', cat: 'Electronics', price: 300, floor: 250 }), four = list(m, { title: 'PS4 slim', cat: 'Electronics', price: 100 });
  const w = m.createWatch('alex', { q: 'cheap ps5', max: 320 }), got = m.s.deals.filter(d => d.wid === w.id).map(d => d.lid);
  assert.ok(got.includes(five.id) && !got.includes(four.id));
  assert.deepEqual(m.search('alex', { q: 'ps5' }).map(l => l.id), [five.id]);
});

test('5. a place and times in one message are both kept, with and without AI', async () => {
  const text = 'meet at Bishan MRT, weekday evenings after 7', now = m => m.prefs('you');
  const m = fresh(), r = await chat.send(m, 'you', { text }, {});
  assert.equal(now(m).spot, 'Bishan MRT'); assert.deepEqual(now(m).slots, ['Weekday evening']);
  assert.equal(r.messages[1].changes.length, 2); assert.doesNotMatch(r.messages[1].text, /as a rule/);
  const m2 = fresh(); await chat.send(m2, 'you', { text }, { llm: says({ asks: [{ type: 'place', place: 'meet', spot: 'Bishan MRT' }] }) });
  assert.equal(now(m2).spot, 'Bishan MRT'); assert.deepEqual(now(m2).slots, ['Weekday evening']);
  const m3 = fresh(), r3 = await chat.send(m3, 'you', { text: 'meet at Bishan MRT, weekday evenings after 8.30' }, {});
  assert.match(r3.messages[1].text, /can\u2019t keep \u201cafter 8.30\u201d as a rule/, 'what it can\u2019t keep, it says');
  const m4 = fresh(), was = now(m4).slots; await chat.send(m4, 'you', { text: 'meet at Bishan MRT' }, {});
  assert.deepEqual(now(m4).slots, was, 'a place alone leaves the times');
});

test('5. "can\u2019t show whether it works" is not a claim that it works, and a photo with no price gets another go', async () => {
  const img = 'data:image/png;base64,AA', d = { title: 'Piano', description: 'Upright piano. The photo can\u2019t show whether it works.', price: 300 };
  const a = says(d); assert.equal((await ai.describe(a, { img })).description, d.description); assert.equal(a.asked.length, 1);
  const b = says({ ...d, price: 0 }, d); assert.equal((await ai.describe(b, { img })).price, 300); assert.match(b.asked[1], /a price above 0/);
  assert.deepEqual(await ai.describe(says({ ...d, price: 0 }), { img }), { unclear: true });
  const slip = Object.assign(new Error('x'), { code: 'bad_reply' });
  assert.equal((await ai.describe(says(slip, d), { img })).title, 'Piano', 'broken JSON gets one more go');
  assert.deepEqual(await ai.describe(says(slip), { img }), { unclear: true }, 'it replied, so the connection isn\u2019t to blame');
  assert.equal(await ai.describe(says(Object.assign(new Error('x'), { code: 'network' })), { img }), null);
});

test('5. the server says what is wrong instead of "couldn\u2019t reach the AI"', async () => {
  const http = require('node:http');
  let reply = {}; const fake = http.createServer((q, s) => { q.resume(); q.on('end', () => { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] })); }); });
  await new Promise(ok => fake.listen(0, ok));
  Object.assign(process.env, { MARKET_DATA: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cm-real-')), 'market.json'), MARKET_TIMER: 'off', MARKET_LOG: 'off', MARKET_LOG_FILE: 'off', MARKET_ENV_FILE: 'off', OPENROUTER_API_KEY: 'sk-or-fake-test-key', OPENROUTER_BASE_URL: `http://127.0.0.1:${fake.address().port}` });
  const app = require('../server/server'); await new Promise(ok => app.server.listen(0, ok));
  const ask = async b => { const r = await fetch(`http://127.0.0.1:${app.server.address().port}/api/agent/describe`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-person': 'you' }, body: JSON.stringify(b) }); return [r.status, await r.json()]; };
  try {
    reply = { title: 'Something', price: 0 };
    let [s, j] = await ask({ img: 'data:image/png;base64,AA' }); assert.equal(s, 422); assert.equal(j.error, 'unclear'); assert.match(j.message, /Add a few words/);
    [s, j] = await ask({ note: 'my vape' }); assert.equal(s, 422); assert.equal(j.error, 'not_allowed');
    [s, j] = await ask({ note: 'bike helmet', answers: [{ q: 'Has it been in a crash?', a: 'Yes, a small crash' }] }); assert.equal(j.error, 'not_allowed', 'an answer can give it away too');
    [s, j] = await ask({ note: 'bike helmet', answers: [{ q: 'Has it been in a crash?', a: 'No, never' }] }); assert.notEqual(j.error, 'not_allowed', 'a no is a no');
    reply = 'nonsense'; [s, j] = await ask({ note: 'desk' }); assert.notEqual(j.error, 'not_allowed');
  } finally { app.server.closeAllConnections?.(); await new Promise(ok => app.server.close(ok)); await new Promise(ok => fake.close(ok)); }
});
