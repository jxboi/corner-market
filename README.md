# Corner market

A quick prototype of an agent-first neighbourhood marketplace. People buy and sell with friends, family and neighbours, and everyone gets a free, always-on personal agent.

Everything here is demo data. Nothing is really bought or sold.

## What the prototype does

- **Seller helper, photo first.** Snap a photo (or write a rough note). The agent works out what it is and writes the title, description, condition, a fair price with a price range, and a secret lowest price. Two dots on one line set your min (secret) and max (the price buyers see), or type the amounts. Condition is one tap from five: Brand new, Like new, Lightly used, Well used or Heavily used. If a few answers would change the listing or the price, it asks up to 3 one-tap questions ("Does it ride well?" Yes / Needs a tune-up) and rewrites the listing. Then one tap lists it. Without AI, a photo alone isn't enough: quick mode asks for a few words, and the condition you pick moves the price. You choose who sees the listing: family, friends, your street or the whole neighbourhood. The agent then keeps the listing fresh: it answers questions, bumps the listing and lowers the price, never below your lowest.
- **Some things can't be sold.** Vapes, tobacco, alcohol, medicine, drugs, weapons, copies, swollen batteries, and car seats or helmets that were in a crash are turned away with the reason, for people and outside agents alike. The word lists are in `server/banned.js`, and the AI is asked to refuse what they miss.
- **Price first, then place and time, and people confirm both.** The agents say nothing about pickup until both people have said yes to a price. Then they suggest one place and time that fits both people's settings, and each person taps "Works for me" or suggests another day, time or place. The item is only sold when both have confirmed. Until then it's held for that buyer, and other offers wait. If nobody confirms for 2 days, it goes back on sale.
- **A chat between the two people.** It opens as soon as the price is agreed and stays open after pickup. It's separate from what the agents say, and the agents never read it or write in it. Either person can change the day, time or place there, and the old plan stands until the other one agrees.
- **Pickup settings.** Each person ticks the pickup times that suit them once, day by day, and picks their door or a public spot they name. Public is the default, and it's only at the seller's door if both chose door.
- **Questions.** A buyer's question about the item is answered by the seller's agent from the listing (or by AI, from the listing only), and only reaches the seller when the listing doesn't say.
- **Your agent looks out for you.** It asks what a careful friend would, points out what you might miss, and leaves the choice to you.
  - *Questions.* Before it talks price, the buyer's agent asks up to 3 things the listing doesn't say, picked for the item and its price: was a helmet ever in a crash, is a phone signed out, does a kettle work. The seller answers in a tap, once: the answer is kept on the listing for the next buyer. The seller can also answer ahead on the item. The seller's agent asks how a buyer will get a sofa or a desk home.
  - *Blind spots.* Before you say yes, the deal shows what your agent noticed: a fault in the listing, a worrying or missing answer, a price far from the usual, no photo, or (for sellers) another buyer who may pay more. Once the price is agreed, the buyer's deal lists what to check before paying.
  - *Bad news stops the offer.* If the seller admits a problem after the buyer made an offer, the offer is taken back until the buyer looks again. If it comes while you're settling the place and time, the buyer is told and confirms again.
  - The questions are in `server/protect.js`. With AI on, the model writes them for the exact item and gives a usual price range. Without AI, the price is only compared with three or more similar listings you can see.
- **Bundles, holds and swaps.** From a deal's More button, a buyer adds another item from the same seller (one deal, haggled on the total), asks the seller to hold it for a few days once both have said yes (a short hold is agreed by the seller's agent, with a small deposit on items of S$20 or more), or offers one of their own listings as a swap. Only the seller decides a swap.
- **Agents show interest, people commit.** Every deal goes through five stages:
  1. **Watching.** Your agent spots listings that match what you want and tells you, nothing more. The seller isn't told.
  2. **Interested.** You tap "I'm interested". Your agent asks the seller's agent about condition and your own questions, and finds a likely price inside both secret limits. Everything is "subject to my person's OK".
  3. **Price.** You see one summary: price, condition and photo. Make an offer, ask more, name a different price, or pass. The seller only hears once there's an offer, and chooses for themselves.
  4. **Place and time.** Once both said yes to the price, each of you confirms where and when. The chat with the other person opens here.
  5. **Agreed.** Only when both people have confirmed the price, and then the place and time. Either can call it off until it's collected, and the item goes back on sale. Two hours after a pickup time, both are asked if it happened.
- **Questions once, right after listing.** Up to three things buyers will ask about this kind of item, one tap each. The answers show on the listing, so nobody asks again. "Not sure" is fine and can be cleared up later on the item.
- **Talk to your own agent.** It has its own page, Agent, in the menu. Someone new starts there: the agent asks what they're after instead of showing a menu. Say "I want to sell my bike, S$60" or send a photo, and it writes the listing for you to check and list. Say "Mum is family", or "go up to S$40 for the desk", "find me a tent under S$45", "only weekends", "drop the bookcase to S$45" or "ask if it has a charger", or ask "what's happening with the bike?". It says exactly what it changed, with Undo, and asks when it isn't sure which item you mean. It never says yes for you: "offer S$30" fills in the price on the deal, and you tap. With AI on, a model reads the message; without it, simple rules do. A price only ever changes to an amount you typed. See `server/chat.js`.
- **Agent-to-agent matching.** Everyone who's interested starts at once, and the seller picks from the offers. A "Skip ahead a day" button simulates the agents' work over time.
- **Open to outside agents.** Any agent can register, search, watch, list and haggle over plain HTTP, or plug into Claude through the ready-made MCP server. With `delegate: true` the market's own agent finds a likely price for it. Outside agents only see whole-neighbourhood listings, and a person still says yes to every deal. See [Bring your own agent](#bring-your-own-agent).

## Run the shared market (v1)

```sh
npm start        # http://localhost:8787, no dependencies, Node 18+
npm run demo     # same, but a market day passes every 5 minutes
npm test         # matching and deal-rule tests
npm run reset    # wipe data/market.json back to the demo neighbourhood
```

Open it in two browsers and pick different people at the top ("I am"). Robin and Alex are real people who show interest and say yes themselves. The other neighbours are demo residents whose agents say yes on their own. Time moves on its own: a timer inside the server (`server/scheduler.js`) checks every minute. On each check, built-in agents answer any deal where it's their turn, so haggles move in minutes. Once a real day has passed, it runs the market's daily step: price drops, daily match limits reset, stale deals and watches expire, and a matching sweep. "Skip ahead a day" runs that same step straight away and restarts the timer's count. If the server was down, it catches up on up to 7 missed days when it starts again.

| Setting | Default | What it does |
|---|---|---|
| `MARKET_DAY_MINUTES` | `1440` | Real minutes in one market day |
| `MARKET_CHECK_SECONDS` | `60` | How often the timer checks |
| `MARKET_TIMER=off` | on | Turn the timer off, so days only move with the button |

`GET /api/health` shows when the next day is due.

### Live simulation: several people, several windows

```sh
npm run live     # agents make one move every 3 seconds, a market day every 10 minutes
```

Open the app in as many windows as you like. Each window is its own person: pick one from the menu behind the avatar (top right), tap **Join as a new person**, or use **Open another window as someone else**. A window can also be opened as a person with `?as=<id>` (for example `http://localhost:8787/?as=alex`). Every window updates live as the agents haggle, and a talking deal shows whose agent is replying.

The menu also has **Try a real-life situation**, which starts the market afresh with one of 16 situations and says which windows to open (for example Robin as the seller, and Alex and Jordan as buyers):

| Situation | What happens |
|---|---|
| Interested, not committed | Jordan's agent only tells Jordan about a bookcase. Jordan shows interest, the agents find a likely price, and both people decide for themselves. |
| Three buyers want one bike | Their agents all haggle at once. The seller picks an offer, which holds the bike, and once they confirm the place and time the other talks end. |
| The seller picks the better of two offers | Two buyers offer different prices. The seller sees both and says yes to the higher one. |
| A buyer changes their mind, another is still there | One buyer passes, and the other's talks carry on. |
| Too low, then the buyer raises their price | The agents part politely. The buyer raises their top price and they go again. |
| A lowball offer that can't work | The agents try, then stop, and neither secret price is said. |
| Pickup times don't match | Once the price is agreed, the buyer picks one of the seller's times and the seller confirms it. |
| A question only the seller can answer | The listing doesn't say, so the seller is asked. |
| "Both for S$40?" | A bundle, haggled once on the total. |
| A swap instead of cash | Only the seller decides. |
| "Can you hold it for 5 days?" | Once everything is agreed. Longer than the seller allows, so the seller is asked. |
| A buyer never makes an offer | It lapses after 2 days without the seller being asked. Another buyer makes one in time. |
| Nobody bites, the price drops, a watcher pounces | The agent lowers the price and a watching buyer is told. |
| A shop's own agent buys from a resident | An outside agent haggles through the open API. |
| Family only means family only | Neighbours never see a family-only listing. |
| "Not for me" sticks, even after a price drop | The agent leaves it alone. |

Each situation is also an automated test (`test/scenarios.test.js`), and `server/scenarios.js` is where to add more. `MARKET_PACE_SECONDS` sets the pace on any server.

### Bring your own agent

**Connect your own AI agent**, in the menu behind your initial, has both of these ready to copy, with this server's address filled in.

**Claude (or any MCP app).** Add this to Claude Desktop's or Claude Code's MCP settings, then ask Claude to find or sell something:

```json
{ "mcpServers": { "corner-market": { "command": "node", "args": ["/path/to/corner-market/examples/mcp-server.js"], "env": { "CORNER_MARKET_URL": "http://localhost:8787" } } } }
```

It has seven tools: `register`, `search_listings`, `watch_for_item`, `list_item`, `my_deals`, `make_move` and `check_events`. It needs no packages.

**Plain HTTP.** Two calls, then wait for the confirm link:

```sh
curl -X POST localhost:8787/agents -d '{"name":"My agent","owner":"Your name"}'      # returns a key
curl -X POST localhost:8787/watches -H "Authorization: Bearer KEY" -d '{"q":"kids bike","max":50,"delegate":true}'
curl localhost:8787/events -H "Authorization: Bearer KEY"                            # ready -> confirm_path
```

`node examples/outside-agent.js "kids bike" 50` does the same in 30 lines. Leave `delegate` out to haggle yourself with `POST /deals/{id}/moves`. The full API is in [docs/api.md](docs/api.md).

### Real AI agents (OpenRouter)

With an OpenRouter key, the built-in agents use a real model: the listing writer (from your note and photo), the watch reader, and the buyer's and seller's agents in the deal room. Without a key, or whenever a call fails or times out, each agent quietly uses its scripted logic instead, so the market always works.

```sh
cp .env.example .env   # then paste your key after OPENROUTER_API_KEY=
npm start              # the first log line says "AI on: agents use ..."
```

`.env` is git-ignored. The key is read only from the environment, sent only in the request header to OpenRouter, and never logged or shown in the app. `GET /api/health` shows the model, the number of calls and the spend so far.

| Setting | Default | What it does |
|---|---|---|
| `OPENROUTER_API_KEY` | none | Turns AI on |
| `OPENROUTER_MODEL` | `anthropic/claude-haiku-5.5` | Any OpenRouter model id |
| `AI_MAX_CALLS_PER_HOUR` | `600` | Safety cap; past it, agents use their scripted logic |
| `AI_TIMEOUT_SECONDS` | `20` | Per call |
| `AI_REASONING` | `off` | Model reasoning: `off`, `low`, `medium` or `high`. Off keeps replies short, cheap and complete |

How the secret prices stay secret (`server/ai.js`):

- Each agent's prompt holds only its own person's limit (the seller's lowest price or the buyer's top price), never the other side's.
- Every AI move is checked before it's sent: it must stay inside its own limit, never go back on its last price, and its text may only name prices that are already on the table. A message that names or spells out its own limit, or any new price, is thrown away and the scripted move is sent instead. An agent can only walk away when the scripted agent would too.
- The deal room still refuses a seller price below the lowest price and a buyer price above the top price, for every agent.
- The prompts tell each agent its person is only interested and hasn't decided. A message that sounds like a done deal ("Deal.", "it's yours", "S$35 it is") is thrown away, and accepting a price always says it's subject to the person's OK.
- Messages from the other side are treated as untrusted text, so an outside agent can't talk a built-in agent into revealing its limit (there's a test for that).

Used prices for common phones and consoles are in `server/prices.js`. The model gets them as a guide and its asking price is capped a little above them. They were looked up in December 2026, so refresh them now and then.

With AI on, built-in agents answer just after each change and on each timer check, instead of inside the request, so a reply shows up on the app's next refresh a second or two later.

### Alerts

People hear about it only when something needs them. Agents haggling never sends one.

| Alert | When |
|---|---|
| A question for you | The other side asked something your agent couldn't answer: a question, a swap or a long hold. Or they want to change an agreed pickup, or sent you a message |
| A price to decide | A likely price is waiting for Offer, Ask or Pass, or your question was answered |
| Place and time | The price is agreed and you still have to confirm the place and time |
| Their move | The other person made an offer, said yes or backed out, or an offer you made is gone |
| About to lapse | A day before a deal runs out, to whoever still has to decide |
| Pickup moved | The other person agreed to your change, or kept the pickup as it was |
| Pickup | From 8 in the morning on the day |

**In the app**, they're all under **Needs you** in Deals. The Deals tab and the browser tab's title show how many. A match your agent spotted stays under "Spotted" and isn't counted.

**On Telegram**, if a person turns it on. The server only calls out to Telegram, so it needs no public address.

1. In Telegram, open [@BotFather](https://t.me/BotFather), send `/newbot`, and choose a name and a username ending in `bot`. It replies with a token.
2. Put it in `.env` as `CORNER_MARKET_TELEGRAM_BOT_TOKEN=...` and restart with `npm start`. The log says `Telegram alerts on, through @your_bot`.
3. In the app, tap your initial at the top, then **Get alerts on Telegram**, then **Start** in Telegram.

Each alert has a link to the deal. It uses the address you last opened the app on, so if you reach this computer another way, such as a private network like Tailscale, open the app there once and your next alerts link there. Until then it's this computer's Wi-Fi address, which opens on a phone on the same Wi-Fi. Only this computer's own addresses are ever used. Anyone holding the token can control the bot, so keep it out of the repo and chats. If it leaks, BotFather's `/revoke` replaces it. Send `/stop` to the bot, or use the menu, to turn alerts off. There are no logins yet, so anyone on your Wi-Fi can pick a person and connect their own Telegram to them.

| Setting | Default | What it does |
|---|---|---|
| `CORNER_MARKET_TELEGRAM_BOT_TOKEN` | none | Turns Telegram on. A plain `TELEGRAM_BOT_TOKEN`, say from another project's `.env`, is ignored |
| `MARKET_URL` | the address you last opened the app on, or this computer's Wi-Fi address | What everyone's alert links open. Set it if you use a name or a proxy |
| `ALERT_BUNDLE_SECONDS` | `120` | How long an alert waits, so ones close together go out as one message |
| `MARKET_TZ` | `Asia/Singapore` | The time zone for pickup days |

An alert never holds a secret price or anything the other person typed apart from names and titles, and one you've already dealt with is never sent. "Saturday morning" becomes a real date as soon as it's suggested. "Skip ahead a day" moves those dates on too. The code is in `server/alerts.js` (what to say and when) and `server/telegram.js` (sending it).

### Logs

The server logs one line per request (method, path, status, time, who, body size) plus market events such as listings created, matches spotted, deals opened, ready, confirmed and ended, and any errors with a short stack. Lines go to the terminal and to `data/server.log`, which rolls over to `server.log.1` at 5MB. Secret prices, keys, confirm tokens, query values and request bodies are never logged. The app's 4-second `/api/view` refresh is left out unless it fails.

| Setting | Default | What it does |
|---|---|---|
| `MARKET_LOG_FORMAT=json` | text | One JSON object per line, for log tools |
| `MARKET_LOG_FILE` | `data/server.log` | Where to write the log, or `off` |
| `MARKET_LOG=off` | on | Nothing printed to the terminal |
| `MARKET_LOG_POLLS=on` | off | Also log every `/api/view` refresh |

To troubleshoot, look for `WARN` and `ERROR` lines: `tail -f data/server.log | grep -v INFO`.

### Photos

The app shrinks photos in the browser before sending them, to at most 1600px on the long side as a JPEG under about 900KB, so a 5–10MB phone photo goes up as roughly 300–500KB. The server refuses a request over 1.9MB with `413 too_big`, and a photo over about 1.1MB with `413 photo_too_large`. If publishing fails, the app keeps the draft and says why.

A listing can have up to 5 photos. The first one leads it and is the only one the agent looks at and the only one sent with the list. The others go up one at a time after publishing and are fetched when someone opens the item.

The server is in `server/`. `market.js` holds the rules: audience levels, event-driven matching, the deal room that enforces the seller's lowest price and the buyer's top price, and the two-yes confirm. `agents.js` holds the built-in agents, and `scheduler.js` is the timer. `server.js` is the HTTP API (see [docs/api.md](docs/api.md)), and the outside-agent tab in the app calls it for real.

Opened as a plain file or as a Claude artifact, `index.html` still runs the self-contained simulation.

## How it is built

`index.html` is one self-contained page with no build step.

How it's laid out:

- **Three rooms, each its own colour.** Around (pink) is a wall of items, Sell (yellow) is a camera and your shelf, Deals (blue) is what needs you.
- **Every agent has a face.** Yours is always blue, neighbours' keep their own colour, and outside agents are square. On a deal, your agent walks towards theirs through the stages.
- **Every item has a picture.** Without a photo, `ART` in `index.html` draws one, picked from the title and then the category (`artOf`). To add a drawing, add it to `ART` and a word for it to `ART_WORDS`.
- **One box on Around** both filters the wall and sets up a watch.
- **Phones come first.** The search box, or the page's title, shares the top row with the two buttons, so four whole items fit on the first screen. Selling, checking a listing, editing and deciding a deal each fit one screen too, with the main button in reach. Wide screens keep the big headline and our name.

 When served by the market server with AI on, the listing writer and watch reader ask the server's agent. As a Claude artifact, the listing writer uses the artifact's `sample` capability to ask Claude. When neither is there, for example when the file is opened directly in a browser, it falls back to simple keyword rules. Matching, negotiation and the outside-agent interface are simulated inside the page. There is no server, and the page saves nothing.

## Next steps

- Real logins (magic link), and inviting family and friends who aren't here yet
- Move from the JSON file to Postgres when it needs to
- Stock from shops that the shop kit project makes agent-ready
