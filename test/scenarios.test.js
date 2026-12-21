'use strict';
// Every real-life situation in the live simulation (server/scenarios.js), played to the end.
const test = require('node:test');
const { Market } = require('../server/market');
const seed = require('../server/seed');
const { SCENARIOS } = require('../server/scenarios');

const talk = m => { for (let i = 0; i < 30 && m.replyAll(); i++); };

for (const sc of SCENARIOS) {
  test(`scenario: ${sc.title}`, () => {
    const m = new Market(seed());
    const ctx = sc.setup(m);
    if (!sc.noTalk) talk(m);
    if (sc.play) { sc.play(m, ctx); talk(m); }
    sc.check(m, ctx);
  });
}
