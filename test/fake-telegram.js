'use strict';
// A stand-in for Telegram's bot API: getMe, getUpdates (long polling) and sendMessage. Used by the tests only.
const http = require('node:http');
const TOKEN = '123456789:made-up-token-for-tests-only-000000';

function fakeTelegram() {
  const updates = [], self = { sent: [], fail: null };
  let id = 1;
  const srv = http.createServer((req, res) => {
    let s = ''; req.on('data', c => s += c);
    req.on('end', async () => {
      const b = JSON.parse(s || '{}'), out = (status, j) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
      const m = req.url.match(/^\/bot([^/]+)\/(\w+)$/);
      if (m?.[1] !== TOKEN) return out(401, { ok: false, error_code: 401, description: 'Unauthorized' });
      if (m[2] === 'getMe') return out(200, { ok: true, result: { id: 1, is_bot: true, username: 'corner_test_bot' } });
      if (m[2] === 'getUpdates') {
        while (updates.length && updates[0].update_id < (b.offset || 0)) updates.shift();
        for (let i = 0; i < 100 && !updates.length && !res.destroyed; i++) await new Promise(ok => setTimeout(ok, 20));
        return out(200, { ok: true, result: updates.slice() });
      }
      if (self.fail) return out(self.fail.error_code, { ok: false, ...self.fail });
      self.sent.push(b); out(200, { ok: true, result: { message_id: self.sent.length } });
    });
  });
  // Someone types something to the bot.
  self.type = (chat, text, type = 'private') => updates.push({ update_id: id++, message: { chat: { id: chat, type }, text } });
  self.start = () => new Promise(ok => srv.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${srv.address().port}`)));
  self.stop = () => { srv.closeAllConnections?.(); srv.close(); };
  return self;
}
const until = async (f, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(ok => setTimeout(ok, 15))) if (await f()) return; throw new Error('timed out waiting for ' + f); };

module.exports = { fakeTelegram, TOKEN, until };
