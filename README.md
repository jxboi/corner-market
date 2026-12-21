# Corner market

A quick prototype of an agent-first neighbourhood marketplace. People buy and sell with friends, family and neighbours, and everyone gets a free, always-on personal agent.

Everything here is demo data. Nothing is really bought or sold.

## What the prototype does

- **Seller helper.** You write a rough note and can add a photo. The agent writes the title, description, condition and a fair price, plus a secret lowest price. You choose who sees the listing: family, friends, your street or the whole neighbourhood. The agent then keeps the listing fresh: it answers questions, bumps the listing and lowers the price, never below your lowest.
- **Agent-to-agent matching.** Buyer agents watch for wants. When a listing fits, the buyer's agent and the seller's agent haggle in a readable chat. Nothing is final until both people say yes. A "Skip ahead a day" button simulates the agents' work over time.
- **Open to outside agents.** The demo includes a simulated JSON interface (`search`, `watch`, `offer`, `list`) and an agent card (`/.well-known/agent.json`). Outside agents only see whole-neighbourhood listings.

## How it is built

`index.html` is one self-contained page with no build step. It is hosted as a Claude artifact, and the listing writer uses the artifact's `sample` capability to ask Claude. When that capability is missing, for example when the file is opened directly in a browser, it falls back to simple keyword rules. Matching, negotiation and the outside-agent interface are simulated inside the page. There is no server, and the page saves nothing.

## Next steps

- Shared, persistent listings, so several people can use it at once
- A real agent API server behind the outside-agent interface
- Accounts and circles (family, friends, street)
- Stock from shops that the shop kit project makes agent-ready
