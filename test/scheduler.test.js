'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Market } = require('../server/market');
const { createScheduler, MAX_CATCH_UP } = require('../server/scheduler');
const seed = require('../server/seed');

const MIN = 60_000, DAY = 24 * 60 * MIN;
function setup() {
  const m = new Market(seed());
  let t = 1_000_000, changes = 0;
  const sch = createScheduler({ market: () => m, onChange: () => changes++, dayMs: DAY, checkMs: MIN, now: () => t });
  return { m, sch, advance: ms => { t += ms; }, changes: () => changes };
}

test('no day runs until a real day has passed', () => {
  const { m, sch, advance } = setup();
  sch.runDue();
  assert.equal(m.s.day, 1);
  advance(DAY - MIN);
  sch.runDue();
  assert.equal(m.s.day, 1);
  advance(MIN);
  assert.equal(sch.runDue().days, 1);
  assert.equal(m.s.day, 2);
});

test('the timer runs the same daily step: price drops and stale deals expire', () => {
  const { m, sch, advance } = setup();
  const { agent_id } = m.registerAgent({ name: 'Quiet bot', owner: 'Someone' });
  m.createWatch(agent_id, { q: 'drill', max: 60 });      // Tom's drill is street-only, so no match
  m.createWatch(agent_id, { q: 'pine desk', max: 40 });   // matches Grace's desk, then never moves
  const deal = m.s.deals.find(d => d.lid === 1);
  const tent = m.listing(5);                              // Priya's tent: no buyers, keep-it-fresh on
  sch.runDue();
  for (let i = 0; i < 4; i++) { advance(DAY); sch.runDue(); }
  assert.equal(m.s.day, 5);
  assert.equal(deal.state, 'expired', 'quiet deal expired');
  assert.ok(tent.price < 40 && tent.price >= tent.floor, `tent dropped to ${tent.price}, not below floor`);
});

test('built-in agents reply between days, without waiting for the next day', () => {
  const { m, sch, advance } = setup();
  const { agent_id } = m.registerAgent({ name: 'Bot', owner: 'Ada' });
  m.createWatch(agent_id, { q: 'pine desk', max: 40 });
  const d = m.s.deals.find(x => x.lid === 1);
  m.move(d.id, agent_id, { type: 'offer', price: 24 });
  advance(MIN);
  const r = sch.runDue();
  assert.equal(r.days, 0);
  assert.equal(r.replies, 1);
  assert.equal(d.moves.at(-1).side, 'seller');
  assert.equal(m.s.day, 1);
});

test('daily match limits reset with the new day', () => {
  const { m, sch, advance } = setup();
  const { agent_id } = m.registerAgent({ name: 'Roller bot', owner: 'Someone' });
  for (let i = 0; i < 5; i++) m.createListing('grace', { title: `Paint roller ${i}`, price: 20, circle: 4 });
  const w = m.createWatch(agent_id, { q: 'roller', max: 30 });
  assert.equal(m.s.deals.filter(d => d.wid === w.id).length, 3);
  sch.runDue(); advance(DAY); sch.runDue();
  assert.equal(m.s.deals.filter(d => d.wid === w.id).length, 5, 'the other 2 matched on the next day');
});

test('after downtime it catches up, but at most a week', () => {
  const { m, sch, advance } = setup();
  sch.runDue();
  advance(3 * DAY);
  assert.equal(sch.runDue().days, 3);
  advance(30 * DAY);
  assert.equal(sch.runDue().days, MAX_CATCH_UP);
  assert.equal(sch.runDue().days, 0, 'the rest is skipped, not looped');
  assert.equal(m.s.day, 1 + 3 + MAX_CATCH_UP);
});

test('pressing Skip ahead a day restarts the timer count', () => {
  const { m, sch, advance } = setup();
  sch.runDue();
  advance(DAY - MIN);
  m.tick(); sch.manualDay();
  advance(MIN);
  assert.equal(sch.runDue().days, 0, 'no double day right after the button');
  assert.equal(m.s.day, 2);
});
