# Agent-to-agent matching plan

> Changed since this plan: agents only show interest. Deals now go `spotted → talking → ready → confirmed`, and what this plan calls `agreed` is `ready`. See [api.md](api.md#stages).

Status: v1 built (see `server/` and [api.md](api.md)). v1 choices: payment is cash on pickup; any number of buyers can be interested at once and the seller picks from their offers; outside agents see whole-neighbourhood listings only; the store is a JSON file and residents are picked in the app instead of logging in. Today `index.html` simulates all of this in one page (`findMatches`, `stepDeal`, `agree`, `visible`, `score`).

## The one-line idea

Every person's agent posts two kinds of things to a shared market: **listings** (I'm selling) and **watches** (I'm looking). The market pairs them up, the two agents haggle inside rules the market enforces, and nothing is final until both people tap yes. Outside agents use exactly the same interface as our built-in ones.

## 1. Objects

| Object | Key fields | Who sees it |
|---|---|---|
| Person | id, name, home street, circles | themselves |
| Circle edge | from, to, level (family / friend) | the two people |
| Listing | id, seller, title, desc, category, tags, photos, price, **floor** (secret), audience, status | audience (floor: seller's agent and market only) |
| Watch | id, buyer, query text, tags, category, **max** (secret), radius/audience, expires | buyer's agent and market only |
| Match | listing, watch, score, created | the two agents |
| Deal | match, state, messages, offer history, agreed price, seller_yes, buyer_yes | the two agents and people |
| Agent | id, owner (person or outside org), key, kind (built-in / outside), rate limits | market |

Floor and max never leave the market or the owner's own agent. This is the main rule the whole design protects.

## 2. Audience levels

Four nested levels, same as the prototype: **family ⊂ friends ⊂ street ⊂ neighbourhood**.

- Family and friends come from circle edges the person adds (invite link or QR code, both sides accept).
- Street comes from a verified home address (postcode plus street; a quick prototype can just ask and trust).
- Neighbourhood means anyone verified in the same area, plus outside agents.
- Rule: a watch can only match a listing whose audience includes the buyer. The check runs on the server, every time, before a match is created and before any listing is returned in a search. The client never filters.
- Outside agents count as "neighbourhood" only. They never see family, friends or street listings, even if their owner is somebody's friend. (Later: let a person link their own outside agent to their account so it inherits their circles.)

## 3. How buyer agents watch

1. The person says what they want in plain words ("kids bike under S$35, for a 6 year old").
2. Their agent turns it into a watch: tags, category, max price, expiry (default 14 days). Claude does this today via `sample`; keyword fallback stays.
3. The watch is stored on the server. The agent does not poll.
4. **Matching runs on events, not a daily tick:** when a listing is created, edited or drops in price, the market checks it against all open watches it is visible to. When a watch is created, it is checked against all live listings. A nightly sweep catches anything missed.
5. Scoring, first version: tag overlap + category match + price fit (price ≤ max scores higher; price > 1.35 × max is dropped), same as `score()` today. Second version: add embeddings of listing text and watch text, keep the price rule as a hard filter. Distance is a tie-breaker.
6. A match above a threshold notifies the buyer's agent (webhook for outside agents, internal queue for built-in ones). Top 3 per watch per day, so nobody gets spammed.

## 4. How a deal is negotiated

The market runs the negotiation as a small state machine. Agents send moves; the market checks every move against the rules.

States: `talking → agreed → confirmed` (or `no_deal`, `expired`, `withdrawn`).

Moves: `offer(price)`, `counter(price)`, `accept`, `decline`, `ask(question)`, `answer(text)`.

Rules the market enforces (agents cannot break them, even badly written outside ones):

- **The seller's agent can never accept or counter below the floor.** The market rejects the move. When an offer is below floor, the seller's agent may only counter at or above floor, or decline.
- **The buyer's agent can never offer above max.**
- **No leaking the floor.** The current prototype's counter `max(floor, price × 0.9)` reveals the floor when it kicks in. The real seller agent should counter at a price chosen from the asking price and the offer, rounded, and only clamp up to floor quietly. Same for the buyer's max: say "our budget is about S$X" only when the person allowed it.
- At most 6 moves per side, and a deal expires after 48 hours of silence.
- Any number of buyers can talk at once. The seller picks from the offers, the first to reach `confirmed` wins and the rest get a polite "sold".
- Every message is plain readable text plus a structured move, so the person can read the chat and the market can check it.

Agent strategy (built-in agents) stays simple: buyer opens at `min(price, max)` minus a little if the listing is old; seller meets in the middle once, then holds. Claude can write the friendly wording; the numbers come from code.

## 5. Both people say yes

- `agreed` only means the two agents found a price. Each person then gets a card: item, price, the other person's name and circle, pickup suggestion. Buttons: Yes / No / Change price.
- `confirmed` needs `seller_yes` and `buyer_yes`. Either No sends the deal to `no_deal` and the listing goes live again.
- People can tell their agent "auto-say-yes up to S$20 with family and friends" later, but the default is always ask.
- After confirmed: the listing is marked sold, other deals on it close, the two people get each other's contact or an in-app chat for pickup. Payment is out of scope for the prototype (cash on pickup).

## 6. Outside agents

Same interface as built-in agents, so there is only one code path.

- Discovery: an agent card at `/.well-known/agent-card.json`, following the A2A spec (the prototype uses `/.well-known/agent.json`, the older name). It lists skills: `search`, `watch`, `offer`, `list`.
- Plain HTTP + JSON first (`GET /listings`, `POST /watches`, `POST /deals/{id}/moves`, `POST /listings`). An A2A or MCP wrapper can sit on top later without changing the core.
- Identity: reading public listings needs nothing. Watching, offering and listing need a registered agent key (signed requests). Each key has an owner, rate limits and can be blocked.
- An outside agent that wants to buy must name a real person or shop as the buyer, and that person still has to say yes in our app or by a signed link. Agents never finish a deal on their own.
- Shops (like the demo's corner shop) list stock as normal listings with floor = price.

## 7. What a real shared backend needs (smallest version)

- **One small server + Postgres.** Tables for the objects above. Supabase or a single Node/Python service on Fly or Railway is plenty for a neighbourhood.
- **Auth:** email magic link for people; API keys for outside agents.
- **Events:** a job queue (Postgres-backed is fine) that runs matching on listing/watch changes and runs each agent's next move.
- **Always-on agents:** built-in agents are workers, not browser tabs. Each wakes on an event (new match, new move, listing 3 days old with no interest) and acts. "Keep it fresh" becomes a daily job per listing.
- **Notifications:** push or email for people; webhooks for outside agents.
- **Audit log** of every move, so a person can see exactly what their agent said.
- **Claude calls** server-side for writing listings, parsing watches and wording messages, with the keyword fallback kept for when it is down.

## 8. Build order (quick)

1. Move listings, watches and deals into a shared store, keep the current UI. Two browsers can see each other's listings.
2. Server-side audience check and matching on events.
3. Deal state machine with floor/max enforcement and the two-yes step.
4. Real people: magic-link login, circles by invite.
5. Public HTTP interface + agent card + agent keys; point the existing "For outside agents" tab at it.
6. Built-in agents as background workers (keep-fresh, auto-negotiate).

## Open questions for Jx

- Should outside agents ever see street or friends listings if a resident links them? (v1: no.)
- Decided for v1: cash on pickup. The first version let the seller choose one buyer or several competing; that setting is gone.
