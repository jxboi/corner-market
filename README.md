# Corner market

A quick prototype of an agent-first neighbourhood marketplace. People buy and sell with friends, family and neighbours, and everyone gets a free, always-on personal agent.

Everything here is demo data. Nothing is really bought or sold.

## What the prototype does

- **Seller helper.** You write a rough note and can add a photo. The agent writes the title, description, condition and a fair price, plus a secret lowest price. You choose who sees the listing: family, friends, your street or the whole neighbourhood. The agent then keeps the listing fresh: it answers questions, bumps the listing and lowers the price, never below your lowest.
- **Agent-to-agent matching.** Buyer agents watch for wants. When a listing fits, the buyer's agent and the seller's agent haggle in a readable chat. Nothing is final until both people say yes. A "Skip ahead a day" button simulates the agents' work over time.
- **Open to outside agents.** The demo includes a simulated JSON interface (`search`, `watch`, `offer`, `list`) and an agent card (`/.well-known/agent.json`). Outside agents only see whole-neighbourhood listings.

## Run the shared market (v1)

```sh
npm start        # http://localhost:8787, no dependencies, Node 18+
npm test         # matching and deal-rule tests
npm run reset    # wipe data/market.json back to the demo neighbourhood
```

Open it in two browsers and pick different people at the top ("I am"). Robin and Alex are real people who tap yes themselves. The other neighbours are demo residents whose agents say yes on their own. "Skip ahead a day" lets every built-in agent make its next move.

The server is in `server/`. `market.js` holds the rules: audience levels, event-driven matching, the deal room that enforces the seller's lowest price and the buyer's top price, and the two-yes confirm. `agents.js` holds the built-in agents. `server.js` is the HTTP API (see [docs/api.md](docs/api.md)), and the outside-agent tab in the app calls it for real.

Opened as a plain file or as a Claude artifact, `index.html` still runs the self-contained simulation.

## How it is built

`index.html` is one self-contained page with no build step. It is hosted as a Claude artifact, and the listing writer uses the artifact's `sample` capability to ask Claude. When that capability is missing, for example when the file is opened directly in a browser, it falls back to simple keyword rules. Matching, negotiation and the outside-agent interface are simulated inside the page. There is no server, and the page saves nothing.

## Next steps

- Real logins (magic link) and inviting family and friends into circles
- Move from the JSON file to Postgres when it needs to
- Call Claude from the server for listings and watches, keeping the keyword fallback
- Stock from shops that the shop kit project makes agent-ready
