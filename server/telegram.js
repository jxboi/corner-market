// Telegram alerts through a bot, with no packages. The server only calls out to Telegram (long polling),
// so it needs no public address. Each person connects themselves: the app gives them a one-time link,
// Telegram sends the bot "/start <code>", and the bot remembers which chat is theirs.
//
//   CORNER_MARKET_TELEGRAM_BOT_TOKEN  from @BotFather, in the git-ignored .env. Without it, nothing here runs
//   ALERT_BUNDLE_SECONDS              how long alerts wait so that ones close together go out as one (default 120)
//   TELEGRAM_API_BASE                 another address for the API; tests use a stand-in
//
// The token is part of every Telegram URL, so errors are logged by name or status, never with a URL.
'use strict';
const crypto = require('node:crypto');
const net = require('node:net');
const os = require('node:os');

const CODE_MS = 30 * 60_000; // a connect link works once, for up to 30 minutes
const MAX_LINES = 8;         // alerts in one message
const MAX_TRIES = 20;        // then a batch is dropped, not retried for ever

// This computer's address on the home network, so a link opens on a phone on the same Wi-Fi.
function lanUrl(port, nets = os.networkInterfaces()) {
  const all = Object.entries(nets).flatMap(([name, xs]) => (xs || []).map(x => ({ name, ...x })))
    .filter(x => (x.family === 'IPv4' || x.family === 4) && !x.internal && !/^(utun|docker|br-|bridge|veth|vmnet)/.test(x.name));
  const home = all.find(x => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x.address)) || all[0];
  return `http://${home ? home.address : 'localhost'}:${port}`;
}

// The address of this computer that a request came in on, or null for one opened on the computer itself.
// It's read from the connection and never from a header, so nobody can put another site's address in an alert.
function reachedAt(req) {
  const a = String(req.socket?.localAddress || '').replace(/^::ffff:/, '');
  return !net.isIP(a) || /^(127\.|::1$|fe80:)/i.test(a) ? null : a;
}
// Its link, while this computer still has that address.
function linkTo(address, port, nets = os.networkInterfaces()) {
  if (!address || !Object.values(nets).flat().some(x => x && !x.internal && x.address === address)) return null;
  return `http://${net.isIPv6(address) ? `[${address}]` : address}:${port}`;
}

function createTelegram({ market, onChange, appUrl, log = () => {}, env = process.env, tickMs = 5000, retryMs = 5000 }) {
  const token = (env.CORNER_MARKET_TELEGRAM_BOT_TOKEN || '').trim();
  const api = (env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/$/, '');
  const waitMs = (Number.isFinite(parseFloat(env.ALERT_BUNDLE_SECONDS)) ? Math.max(0, parseFloat(env.ALERT_BUNDLE_SECONDS)) : 120) * 1000;
  const good = /^\d+:[\w-]{20,}$/.test(token);
  if (token && !good) log('warn', 'CORNER_MARKET_TELEGRAM_BOT_TOKEN doesn\u2019t look like a bot token, so Telegram alerts are off');
  const codes = new Map(); // code -> { who, until }
  let bot = null, running = false, timer = null, stopping = null, busy = false, pauseUntil = 0;

  // One API call. Never throws: { ok, result } or { ok: false, status, retryAfter }.
  async function call(method, body, ms = 10_000) {
    const ctl = new AbortController(), off = () => ctl.abort();
    let late = false;
    const t = setTimeout(() => { late = true; off(); }, ms);
    stopping?.signal.addEventListener('abort', off, { once: true });
    try {
      const r = await fetch(`${api}/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), signal: ctl.signal });
      const j = await r.json().catch(() => ({}));
      return j.ok ? { ok: true, result: j.result } : { ok: false, status: j.error_code || r.status, retryAfter: j.parameters?.retry_after };
    } catch { return { ok: false, status: late ? 'timeout' : 'unreachable' }; }
    finally { clearTimeout(t); stopping?.signal.removeEventListener('abort', off); }
  }
  const say = (chat, text) => call('sendMessage', { chat_id: chat, text, link_preview_options: { is_disabled: true } });
  const people = () => Object.entries(market().s.people);
  const firstName = p => p.name.split(/,| \(/)[0];

  // ---------- connecting ----------
  // at: the address the app was opened on, which that person's alerts will link to.
  function link(who, at = null) {
    if (!bot) return null;
    const now = Date.now();
    for (const [c, x] of codes) if (x.until < now) codes.delete(c);
    let code = [...codes].find(([, x]) => x.who === who && x.until - now > CODE_MS / 2)?.[0];
    if (!code) { code = crypto.randomBytes(18).toString('base64url'); codes.set(code, { who, until: now + CODE_MS }); }
    if (at) codes.get(code).at = at;
    return `https://t.me/${bot}?start=${code}`;
  }

  // They opened the app: their next alerts link to the address that just worked for them.
  function opened(who, at) {
    const t = market().s.people[who]?.tg;
    if (!t || !at || t.at === at) return;
    t.at = at; onChange();
  }

  async function heard(msg) {
    if (msg?.chat?.type !== 'private' || typeof msg.text !== 'string') return;
    const chat = msg.chat.id, [cmd, code] = msg.text.trim().split(/\s+/);
    if (cmd === '/start' && code) {
      const x = codes.get(code), p = x && x.until > Date.now() && market().s.people[x.who];
      if (!p) return say(chat, 'That link has expired. Open Corner market, tap your initial at the top, and tap Get alerts on Telegram again.');
      codes.delete(code);
      p.tg = { chat, ...(x.at && { at: x.at }) };
      for (const a of market().s.alerts || []) if (a.to === x.who) a.sent = true; // start from now, not with a backlog
      onChange();
      log('info', 'telegram connected', { who: x.who });
      return say(chat, `You\u2019re connected as ${firstName(p)}. I\u2019ll message you only when something needs you. Send /stop to turn this off.`);
    }
    if (cmd === '/stop') {
      const mine = people().filter(([, p]) => p.tg?.chat === chat);
      for (const [, p] of mine) delete p.tg;
      if (mine.length) onChange();
      return say(chat, 'Alerts are off. You can turn them on again in Corner market.');
    }
    return say(chat, 'I only send alerts from Corner market. To connect, open the app, tap your initial at the top, and tap Get alerts on Telegram. Send /stop to turn alerts off.');
  }

  // ---------- listening ----------
  const sleep = ms => new Promise(ok => { const t = setTimeout(ok, ms); stopping.signal.addEventListener('abort', () => { clearTimeout(t); ok(); }, { once: true }); });
  async function listen() {
    let offset, wait = retryMs, told = null;
    while (running) {
      const r = bot ? await call('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] }, 35_000) : await call('getMe');
      if (!running) return;
      if (r.ok) {
        wait = retryMs; told = null;
        if (!bot) { bot = r.result.username; log('info', `Telegram alerts on, through @${bot}`); onChange(); continue; }
        for (const u of r.result) { offset = u.update_id + 1; await heard(u.message); }
        continue;
      }
      if (r.status === 401 || r.status === 404) { log('error', 'Telegram refused the bot token, so alerts are off. Check CORNER_MARKET_TELEGRAM_BOT_TOKEN and restart'); bot = null; onChange(); return stop(); }
      if (told !== r.status) log('warn', r.status === 409 ? 'another copy of this bot is running, or it has a webhook set. Retrying' : 'can\u2019t reach Telegram. Retrying', { status: told = r.status });
      await sleep(r.retryAfter ? r.retryAfter * 1000 : wait);
      wait = Math.min(wait * 2, 60_000);
    }
  }

  // ---------- sending ----------
  function compose(lines, base, who, shared) {
    const url = l => `${base}/?as=${encodeURIComponent(who)}&deal=${l.deal}#deals`;
    const name = shared ? `For ${firstName(market().s.people[who])}: ` : '';
    if (lines.length === 1) return `${name}${lines[0].text}\n${url(lines[0])}`;
    const more = lines.length - MAX_LINES;
    return `${name}${lines.length} updates for you\n\n${lines.slice(0, MAX_LINES).map(l => `\u2022 ${l.text}\n${url(l)}`).join('\n\n')}${more > 0 ? `\n\nAnd ${more} more in the app.` : ''}`;
  }

  async function deliver() {
    if (busy || Date.now() < pauseUntil) return;
    busy = true;
    try {
      const m = market(), batches = m.takeAlerts(waitMs);
      for (const b of batches) {
        const chat = m.s.people[b.to]?.tg?.chat;
        if (chat == null) continue; // not connected: the app shows it, and that's enough
        const shared = people().filter(([, p]) => p.tg?.chat === chat).length > 1;
        const r = Date.now() < pauseUntil ? { ok: false, status: 'paused' } : await say(chat, compose(b.lines, appUrl(m.s.people[b.to].tg.at), b.to, shared));
        if (r.ok) { log('info', 'telegram alert sent', { to: b.to, alerts: b.lines.length }); continue; }
        if (r.status === 403) { // they blocked the bot
          if (m.s.people[b.to]?.tg?.chat === chat) delete m.s.people[b.to].tg;
          log('info', 'telegram disconnected, the bot was blocked', { to: b.to });
          continue;
        }
        if (r.retryAfter) pauseUntil = Date.now() + r.retryAfter * 1000;
        for (const a of b.alerts) a.tries = (a.tries || 0) + (r.status === 'paused' ? 0 : 1);
        const again = r.status !== 400 && b.alerts.every(a => a.tries < MAX_TRIES);
        if (r.status !== 'paused') log('warn', 'telegram alert not sent', { to: b.to, status: r.status, again });
        if (!again) continue;
        m.returnAlerts(b);
        if (!r.retryAfter && r.status !== 'paused') pauseUntil = Date.now() + retryMs * 2 ** Math.min(b.alerts[0].tries, 6);
      }
      if (batches.length) onChange();
    } finally { busy = false; }
  }

  // sending: false only listens; the tests then send when they're ready, with deliver().
  function start({ sending = true } = {}) {
    if (!good || running) return;
    running = true; stopping = new AbortController();
    listen().catch(e => log('error', 'telegram listener stopped', { err: e.name }));
    if (sending) timer = setInterval(() => deliver().catch(e => log('error', 'telegram sender failed', { err: e.name })), tickMs);
    timer?.unref?.();
  }
  function stop() { running = false; clearInterval(timer); stopping?.abort(); }

  return {
    on: good, start, stop, link, opened, deliver,
    status: who => ({ on: !!bot, connected: !!(bot && market().s.people[who]?.tg) })
  };
}

module.exports = { createTelegram, lanUrl, linkTo, reachedAt };
