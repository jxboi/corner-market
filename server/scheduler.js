// Simple in-process timer: the server runs the market's daily step on real time.
// It calls the same market.tick() as the "Skip ahead a day" button, so the rules don't change.
// If the server is down, nothing runs; when it comes back it catches up on missed days (up to MAX_CATCH_UP).
// A Postgres-backed job queue can replace this later by calling the same functions.
'use strict';

const MAX_CATCH_UP = 7;
const DAY = 864e5;

// replyAll: how built-in agents answer. Default is the scripted, in-line market.replyAll();
// with AI on, the server passes one that starts the async AI runner and returns 0.
function createScheduler({ market, onChange, dayMs, checkMs, now = Date.now, log = () => {}, replyAll = m => m.replyAll() }) {
  let timer = null;

  // One check: let built-in agents reply, then run any market days that are due.
  function runDue() {
    const m = market();
    const t = now();
    if (!m.s.clock) m.s.clock = { lastDayAt: t };
    let days = 0, replies = 0;
    replies += replyAll(m);
    while (t - m.s.clock.lastDayAt >= dayMs && days < MAX_CATCH_UP) {
      m.tick(DAY - dayMs); // a real day adds nothing; a 5-minute demo day moves the calendar on by the rest of a day
      m.s.clock.lastDayAt += dayMs;
      days++;
      // Someone was just told a deal is about to lapse. If the server slept through several days, stop
      // here so they get a full day to answer, instead of lapsing it in the same breath.
      if (m.nudged && t - m.s.clock.lastDayAt >= dayMs) { m.s.clock.lastDayAt = t; break; }
    }
    // After a long outage, skip what we couldn't catch up rather than looping forever.
    if (t - m.s.clock.lastDayAt >= dayMs) m.s.clock.lastDayAt = t;
    const pickups = m.remindPickups?.() || 0;
    if (days || replies || pickups) { onChange(); log(`scheduler: ${days} day(s) run, ${replies} agent reply(ies), now day ${m.s.day}`); }
    return { days, replies, day: m.s.day };
  }

  // The manual button counts as a day, so the timer restarts its count from now.
  function manualDay() { const m = market(); m.s.clock = { lastDayAt: now() }; }

  function nextDayAt() { const c = market().s.clock; return c ? c.lastDayAt + dayMs : null; }

  return {
    runDue, manualDay, nextDayAt, dayMs, checkMs,
    start() { if (!timer) { runDue(); timer = setInterval(runDue, checkMs); timer.unref?.(); } return this; },
    stop() { clearInterval(timer); timer = null; }
  };
}

module.exports = { createScheduler, MAX_CATCH_UP };
