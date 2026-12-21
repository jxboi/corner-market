// Server logging for troubleshooting. One line per event, to the terminal and to a log file.
// Never logs request bodies, prices, keys or confirm tokens.
//
//   MARKET_LOG_FORMAT=json   one JSON object per line (default: readable text)
//   MARKET_LOG_FILE=path     where to append (default: data/server.log; "off" for terminal only)
//   MARKET_LOG=off           no logging at all (tests use this)
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const MAX_FILE = 5 * 1024 * 1024; // roll over to server.log.1 at 5 MB

function createLogger({ format = process.env.MARKET_LOG_FORMAT, file = process.env.MARKET_LOG_FILE, off = process.env.MARKET_LOG === 'off', out = s => process.stdout.write(s + '\n'), defaultFile } = {}) {
  const target = file === 'off' ? null : file || defaultFile || null;
  if (target) fs.mkdirSync(path.dirname(target), { recursive: true });
  const lines = []; // last 200 lines, kept for tests and quick checks

  function write(level, msg, fields = {}) {
    const at = new Date().toISOString();
    const rec = { at, level, msg, ...fields };
    const line = format === 'json'
      ? JSON.stringify(rec)
      : `${at} ${level.toUpperCase().padEnd(5)} ${msg}${Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => ` ${k}=${typeof v === 'string' && /\s/.test(v) ? JSON.stringify(v) : v}`).join('')}`;
    lines.push(line); if (lines.length > 200) lines.shift();
    if (off) return;
    out(line);
    if (target) {
      try {
        if (fs.existsSync(target) && fs.statSync(target).size > MAX_FILE) fs.renameSync(target, target + '.1');
        fs.appendFileSync(target, line + '\n');
      } catch { /* logging must never break the server */ }
    }
  }
  return {
    info: (m, f) => write('info', m, f),
    warn: (m, f) => write('warn', m, f),
    error: (m, f) => write('error', m, f),
    lines,
    file: target
  };
}

// Paths without query values or secrets: /confirm/<token> becomes /confirm/***.
function safePath(url) {
  const u = new URL(url, 'http://x');
  const keys = [...new Set(u.searchParams.keys())];
  return u.pathname.replace(/^\/confirm\/[^/]+/, '/confirm/***') + (keys.length ? '?' + keys.join('&') : '');
}

const size = n => n == null ? undefined : n < 1024 ? `${n}B` : n < 1048576 ? `${(n / 1024).toFixed(1)}KB` : `${(n / 1048576).toFixed(1)}MB`;

module.exports = { createLogger, safePath, size };
