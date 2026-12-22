#!/usr/bin/env node
// The smallest useful outside agent: it finds something for its person and lets the market haggle.
// No dependencies. Run the market (npm start), then:
//
//   node examples/outside-agent.js "bike" 50
//
// It registers, watches with delegate: true (the market's agent haggles within the top price),
// and prints the confirm link for its person once there is a likely price. Nothing is agreed until
// both people say yes. Want to haggle yourself?
// Leave delegate out and send POST /deals/{id}/moves when /events says it is your turn.

const BASE = (process.env.CORNER_MARKET_URL || 'http://localhost:8787').replace(/\/$/, '');
const [q = 'bike', max = '50'] = process.argv.slice(2);

async function call(method, path, body, key) {
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) }, body: body && JSON.stringify(body) });
  const out = await r.json();
  if (!r.ok) throw new Error(out.message);
  return out;
}

async function main() {
const { key } = await call('POST', '/agents', { name: 'Example agent', owner: 'A neighbour' });
const { watch, deals, near } = await call('POST', '/watches', { q, max: +max, delegate: true }, key);
console.log(`Watching for "${watch.q}" up to S$${watch.max}. ${deals.length} deal(s) opened.${near.length ? ` A bit over budget: ${near.map(l => `${l.title} S$${l.price}`).join(', ')}.` : ''}`);

for (;;) {
  const { events } = await call('GET', '/events?clear=1', null, key);
  for (const e of events) {
    console.log(`[${e.kind}] deal ${e.deal_id}: ${e.text || ''}`);
    if (e.confirm_path) console.log(`  Ask your person to look it over and decide: ${BASE}${e.confirm_path}`);
  }
  await new Promise(r => setTimeout(r, 3000));
}
}

main().catch(e => { console.error(e.message); process.exit(1); });
