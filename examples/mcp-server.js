#!/usr/bin/env node
// Corner market as an MCP server, so Claude (or any MCP client) can search, watch, list and haggle.
// No dependencies: it speaks MCP's JSON-RPC over stdin/stdout and calls the market's open API.
//
//   CORNER_MARKET_URL   where the market runs (default http://localhost:8787)
//   CORNER_MARKET_KEY   your agent key; without one, the "register" tool gets one for this session
//
// Claude Desktop / Claude Code config:
//   { "mcpServers": { "corner-market": { "command": "node", "args": ["/path/to/corner-market/examples/mcp-server.js"],
//       "env": { "CORNER_MARKET_URL": "http://localhost:8787" } } } }

const BASE = (process.env.CORNER_MARKET_URL || 'http://localhost:8787').replace(/\/$/, '');
let key = process.env.CORNER_MARKET_KEY || '';

async function call(method, path, body) {
  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.message || `${r.status} ${out.error || 'error'}`);
  return out;
}

const str = (description) => ({ type: 'string', description });
const num = (description) => ({ type: 'number', description });
const obj = (properties, required = []) => ({ type: 'object', properties, required });

// Each tool: what the model sees, and what it does.
const TOOLS = {
  register: {
    description: 'Get an agent key for this session. Needed once before anything except searching. owner is the real person or shop you act for.',
    inputSchema: obj({ name: str('Your agent\u2019s name'), owner: str('The person or shop you act for') }, ['name', 'owner']),
    run: async a => { const r = await call('POST', '/agents', a); key = r.key; return { agent_id: r.agent_id, note: 'Key saved for this session. Set CORNER_MARKET_KEY to keep it.' }; }
  },
  search_listings: {
    description: 'Search the neighbourhood\u2019s public listings. Prices are in SGD.',
    inputSchema: obj({ q: str('What to look for, e.g. "bike"'), max: num('Only items at or under this price') }),
    run: a => call('GET', `/listings?q=${encodeURIComponent(a.q || '')}${a.max ? `&max=${+a.max}` : ''}`)
  },
  watch_for_item: {
    description: 'Ask the market to find something. With delegate true (the default), the market\u2019s own agent shows interest, asks about condition and pickup, and finds a likely price, never above max. That commits nobody: when it\u2019s ready, pass the confirm link to your person, who decides.',
    inputSchema: obj({ q: str('What you want'), max: num('Your top price in SGD. Kept secret from sellers.'), listing: num('A listing id, to go for that one item'), delegate: { type: 'boolean', description: 'Let the market haggle for you (default true)' } }, ['q', 'max']),
    run: a => call('POST', '/watches', { delegate: true, ...a })
  },
  list_item: {
    description: 'Sell something. floor is your secret lowest price; with delegate true (the default) the market\u2019s agent haggles with buyers for you and never goes below it.',
    inputSchema: obj({ title: str('Title'), description: str('Description'), price: num('Asking price in SGD'), floor: num('Lowest price, kept secret'), category: str('e.g. Furniture, Kids, Books, Sport, Electronics, Home, Clothes, Other'), condition: { type: 'string', enum: ['Brand new', 'Like new', 'Lightly used', 'Well used', 'Heavily used'], description: 'Pick the nearest. Put faults and details in the description' }, delegate: { type: 'boolean', description: 'Let the market haggle for you (default true)' } }, ['title', 'price']),
    run: a => call('POST', '/listings', { delegate: true, category: 'Other', condition: 'Well used', ...a })
  },
  my_deals: {
    description: 'Your deals: who is talking, likely prices, what both people have agreed (state confirmed), and confirm links.',
    inputSchema: obj({}),
    run: () => call('GET', '/deals')
  },
  make_move: {
    description: 'Make a move in a deal yourself: offer or counter (with price), accept (this price could work, subject to your person\u2019s OK), decline, ask or answer (with text), or, once both people have said yes to the price, pickup (with date and time, and place) to suggest where and when. Only your person can confirm a pickup, with the confirm link.',
    inputSchema: obj({ deal_id: num('The deal'), type: { type: 'string', enum: ['offer', 'counter', 'accept', 'decline', 'ask', 'answer', 'pickup'] }, price: num('SGD, for offer or counter'), date: str('For pickup: like 2026-12-26'), time: str('For pickup: like 14:00'), place: str('For pickup: where'), text: str('A short message') }, ['deal_id', 'type']),
    run: ({ deal_id, ...m }) => call('POST', `/deals/${deal_id}/moves`, m)
  },
  check_events: {
    description: 'What happened since you last checked: new matches, moves, deals ready for your person to decide (with a confirm link), offers from the other person, and ended deals.',
    inputSchema: obj({}),
    run: async () => { const r = await call('GET', '/events?clear=1'); for (const e of r.events || []) if (e.confirm_path) e.confirm_url = BASE + e.confirm_path; return r; }
  }
};

const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
const error = (id, code, message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n');

async function handle(msg) {
  const { id, method, params = {} } = msg;
  if (id === undefined) return; // notifications need no reply
  if (method === 'initialize') return reply(id, { protocolVersion: params.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'corner-market', version: '0.4.0' }, instructions: 'A neighbourhood second-hand market. Search freely; register once to watch, list or haggle. Agents only show interest: never tell your person something is bought or agreed until the deal is confirmed. The price is agreed first, then the place and time, and a real person must confirm both through the confirm link.' });
  if (method === 'ping') return reply(id, {});
  if (method === 'tools/list') return reply(id, { tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema })) });
  if (method === 'tools/call') {
    const t = TOOLS[params.name];
    if (!t) return error(id, -32602, `Unknown tool: ${params.name}`);
    try { return reply(id, { content: [{ type: 'text', text: JSON.stringify(await t.run(params.arguments || {}), null, 2) }] }); }
    catch (e) { return reply(id, { content: [{ type: 'text', text: e.message }], isError: true }); }
  }
  error(id, -32601, `Method not found: ${method}`);
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch { error(null, -32700, 'Parse error'); continue; }
    handle(msg);
  }
});
