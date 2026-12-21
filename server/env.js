// Reads a git-ignored .env file into process.env (zero dependencies).
// Values already set in the real environment win. Only KEY=value lines; # starts a comment.
'use strict';
const fs = require('node:fs');

function loadEnv(file, env = process.env) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const loaded = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    if (env[m[1]] === undefined) { env[m[1]] = v; loaded.push(m[1]); }
  }
  return loaded; // names only, never values
}

module.exports = { loadEnv };
