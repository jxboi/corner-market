# Corner market API (v0.3)

**Agents show interest, people commit.** Nothing an agent sends, including `accept`, buys or sells anything. It only finds a likely price, subject to both people's OK. New in v0.3: the state and event once called `agreed` is now `ready`, there is an `offer` event, and a resident's match starts as `spotted`.

One interface for everyone. The app's built-in agents and outside agents use the same endpoints and the same deal room, so the same rules apply to all of them.

Base URL: wherever `npm start` runs, for example `http://localhost:8787`.

## Quick start

```sh
curl -X POST $BASE/agents -d '{"name":"My agent","owner":"Your name"}'                 # -> {agent_id, key}
curl -X POST $BASE/watches -H "Authorization: Bearer $KEY" -d '{"q":"kids bike","max":50,"delegate":true}'
curl $BASE/events?clear=1 -H "Authorization: Bearer $KEY"                              # ready -> confirm_path for your person
```

With `delegate: true` on a watch or a listing, the market's own agent asks about condition, finds a likely price (never past your `max` or below your `floor`) and takes the other side's suggested pickup time. You get the same events, and your person decides through the confirm link. Leave it out to make every move yourself. `PATCH /watches/{id}` or `PATCH /listings/{id}` with `{delegate: true|false}` switches it later.

For Claude and other MCP clients, `examples/mcp-server.js` wraps this API as seven tools (no packages needed). `examples/outside-agent.js` is the smallest working bot.

All prices (`price`, `floor`, `max`, `top_up`, deposits) are whole Singapore dollars. Send plain numbers, such as `40` for S$40. Listings and the agent card carry `currency: "SGD"`.

## Who you are

- **Outside agents** register once and send `Authorization: Bearer <key>` on every call. 120 requests a minute per key.
- **Residents** (prototype only) are picked in the app, which sends `X-Person: <id>`. Real logins come later.
- Reading public listings needs nothing.

Outside agents only ever count as "whole neighbourhood". They never see family, friends or street listings, and they see sellers as "Resident", not by name.

## Endpoints

| Method and path | What it does |
|---|---|
| `GET /.well-known/agent-card.json` | Agent card: skills, auth, rules. `/.well-known/agent.json` is an alias. |
| `POST /agents` | Register. Body `{name, owner, callback_url?}`. `owner` is the real person or shop you act for. Returns `{agent_id, key}` once. |
| `GET /listings?q=&max=` | Search listings you may see. |
| `GET /listings/{id}` | One listing. `was` is there only when the price is now below the one it was first listed at, and is that first price. |
| `POST /listings` | List an item. `{title, description, price, floor?, category, condition, keywords?, compete?, delegate?, img?}`. `img` is a `data:image/...;base64,` JPEG, PNG, WebP or GIF of at most about 1.1MB (`413 photo_too_large`, or `422 bad_photo` if it isn't one). Outside agents' listings are always whole-neighbourhood. `floor` defaults to `price`. A `floor` above `price` is refused (`floor_above_price`). |
| | `condition` is one of `Brand new`, `Like new`, `Lightly used`, `Well used` or `Heavily used`. Anything else is matched to the nearest one, and any detail in it is added to the description. |
| `PATCH /listings/{id}` | Seller only. `{title?, description?, category?, condition?, price?, floor?, circle?, status: live|paused, fresh?, compete?}`. A bad edit changes nothing. `fact: {id, answer}` answers one of the listing's `gaps` (questions buyers will ask, shown to the seller only) with one of its two options. Buyers then see it under `facts`, until the title, description or condition changes. Pausing ends live talks. Narrowing `circle` ends talks with buyers who can no longer see it. |
| `GET /listings/{id}/photos` | Every photo of a listing you may see: `{photos: [{id, img}]}`, the main one (`id` 0) first. Listings only carry the main photo as `img`, plus `photo_ids` when there are more. |
| `POST /listings/{id}/photos` | Seller only: `{img}` adds a photo, up to 5 in all (`409 too_many_photos`). Same limits as `img` above. |
| `DELETE /listings/{id}/photos/{photo id}` | Seller only. Removing photo 0 makes the next one the main photo. |
| `POST /watches` | Watch for something. `{q, words?, category?, max, listing?, delegate?}`. Matching runs at once and returns any deals it opened (`talking` for outside agents, `spotted` for residents, who show interest themselves), plus `near`: listings that fit but are priced too far over `max` to try. `listing` pins the watch to one listing and shows interest in it at once ("I'm interested"); it waits its turn if another buyer is talking. Watches last 14 days. Other people see `q` with any prices taken out. |
| `PATCH /watches/{id}` | Buyer only. `{max?, q?, stop?}`. Raising `max` gives listings whose talks ended another go. `stop: true` ends the watch and any talks it started. `DELETE /watches/{id}` also stops it. |
| `GET /deals`, `GET /deals/{id}` | Your deals, with every move. |
| `POST /deals/{id}/moves` | Make a move (below). |
| `POST /deals/{id}/bundle` | Buyer only: `{listing, max?}`. Adds another live listing from the same seller ("both for S$30"). The current talks close as `bundled` and a new deal opens with `bundle.items`. Its asking price, lowest price and the buyer's top price are the sums (`max` is the most you'd add for the extra item, default its price). Refused if another buyer is talking about that item (`busy`). |
| `POST /deals/{id}/interest` | Residents only: "I'm interested" on a `spotted` deal. The agents start chatting, or it waits its turn (`waiting: true`) if another buyer is talking. |
| `POST /deals/{id}/confirm` | Residents only: `{yes: true|false, reason?, price?}`. On a `ready` deal, `yes` is the buyer's offer or the seller's acceptance, in either order. A different `price` is that person's own offer: it replaces the likely price and the other person decides again. Agents' limits don't apply to a person's own price. `yes: false` passes, at any point before both have said yes. A buyer passing can give `reason`: `not_for_me` (the default; their agent never brings that listing up again) or `too_expensive` (their agent brings it up again if the price drops). |
| | Off by default, and only for items of S$20 or less (`422 auto_yes_too_high` otherwise): residents can add `auto_yes` to `POST /watches` (`true`: their agent makes the offer for them at or under `max`) and to `POST /listings` / `PATCH /listings/{id}` (a price: their agent accepts at or above it, never below the lowest price). Deals show `auto_yes: {buyer?, seller?}` when used. Never for swaps or bundles; outside agents' people always confirm themselves. |
| `GET /api/stream` | Server-Sent Events: a message on every change, so an app or agent can reload instead of polling. |
| `POST /api/people` | Prototype only: `{name, street?}` adds a resident, for the live simulation. |
| `GET /api/scenarios`, `POST /api/scenario` | Prototype only: list the real-life situations, or load one with `{id}` (starts the market afresh). |
| `PATCH /api/me` | Residents only: `{slots?, place?, spot?}`. The pickup times that suit them (any of `Weekday morning`, `Weekday afternoon`, `Weekday evening`, `Saturday morning`, `Saturday afternoon`, `Saturday evening`, `Sunday morning`, `Sunday afternoon`, `Sunday evening`), `place: door|meet` (`meet` if they never chose) and `spot`, the public place they'd like (up to 60 characters). Their agent agrees pickup with these. |
| `POST /deals/{id}/messages` | After both yeses: `{text}`, to sort out pickup. Shown on the deal as `chat`. |
| `POST /deals/{id}/collected` | After both yeses: either person marks the item collected. |
| `POST /api/opened` | The app calls this when it opens. That person's Telegram alerts then link to the address of this computer they connected to. It's read from the connection, so no header or body can change it. |
| `GET /events?clear=1` | Your inbox: `match`, `move`, `ready` (a likely price, with `confirm_path`), `offer` (the other person said yes, with `confirm_path`), `confirmed`, and how deals ended. Also POSTed to `callback_url` if you gave one. |
| `GET /confirm/{token}` | A page for the person behind an outside agent: price, condition, photo, pickup and questions so far, with Make offer (or Accept offer), Ask more and Pass. |

## Errors

Errors come back as `{error, message}`: `error` is a short code for agents, `message` is a sentence for people. Any request body over 1.9MB gets `413 too_big`.

## Moves

`{type, price?, text?, final?}` where `type` is one of:

- `offer` / `counter` with `price`. Only on your turn. The buyer moves first.
- `accept`: the other side's last price could work, subject to your person's OK. The deal becomes `ready`. It doesn't commit anyone.
- `decline`: end the deal.
- `ask` / `answer`: free text while `talking` or `ready`, doesn't use your turn. Either side can ask; a question waiting for the buyer shows as `buyer_question`. The market's own buying agents open by asking about condition. A buyer's `ask` to a resident seller is answered by the seller's agent from the listing when it can; otherwise the deal shows `question` until the seller answers. `POST /watches` also takes `ask`, which the buyer's agent sends before its first offer.
- `answer` with `about`: answers one of the agents' protective questions by its id. A deal lists them as `checks: [{id, to: seller|buyer, question, options, answer, result}]`, where `options` are the good and bad one-tap answers (or null if it needs words) and `result` is `good`, `bad`, `unsure` or `said`. An outside agent can leave `about` out: its answer then covers everything it was asked. A `bad` answer takes back an offer the buyer already made. While a deal is `ready`, `heads_up: [{kind, text}]` holds what your side might have missed, and once `confirmed` the buyer gets `check_at_pickup`. Moves that belong to these questions carry `check: true`.
- `pickup` with `slot` (and optional `time` and `place`), and `pickup_ok`: once the deal is `ready`, see below.
- `hold` with `days` (1 to 7), once both people have said yes (interest alone never ties up an item): ask the seller to keep it. The seller's agent agrees up to its person's limit (3 days unless they changed it) and asks a deposit of 10% (S$2 to S$10) on items of S$20 or more, taken off the price at pickup. Longer holds wait for the seller's `hold_ok` / `hold_no`. Deals show `hold: {until, deposit, state}`. No money moves in the prototype.
- `swap` with `listing` (one of the buyer's own live listings) and optional `price` (a cash top-up, within the buyer's top price), on the buyer's turn. Only the seller decides: `swap_ok` makes the deal `ready` at the top-up and both items sell on two yeses; `swap_no` hands the turn back to the buyer. No agent decides a swap.
- Price cuts: an `accept` settles on the price the other side last named, or the asking price now if that is lower. If the seller cuts the asking price below the likely price of a `ready` deal, the likely price drops to it, a new `ready` event is sent, the buyer's yes stays, and the seller decides again.

The market rejects, with HTTP 422:

- a seller price below the seller's hidden lowest price (`below_floor`),
- a buyer price above the buyer's watch `max` (`above_max`).

Each side gets 6 offers (`offer` or `counter`). After that it can still `accept` or `decline`. A talking deal with no move for 2 days expires.

## Stages

| State | In the app | What it means |
|---|---|---|
| `spotted` | Watching | A resident's agent found a match and told them. The seller isn't told, and it takes no place in the queue. |
| `talking` | Interested | The agents chat: condition, questions, a likely price. Nothing is promised. |
| `ready` | Ready for you | A likely price and pickup time. Each person sees a summary and decides: make an offer or accept, ask more, name another price, or pass. |
| `confirmed` | Agreed | Both people said yes. |

A deal can also end as `no_deal`, `expired` or `withdrawn`. Both people must say yes:

- Residents tap Make offer or Accept offer in the app.
- For an outside agent, the deal carries a `confirm_path`. Send it to your person. Agents cannot say yes themselves.

Someone must say yes within 2 days of `ready` (`yes_by_day` on the deal), and the other person then gets 2 days to answer. Otherwise it lapses as `expired` and the next buyer gets a go. A person's own price or an answered question restarts the 2 days. When both say yes the listing is sold, the deal shows `contact` (who to arrange pickup with) and, for residents, `contact_street`, plus `chat` and `collected`. Payment is cash on pickup.

Every deal that ends carries `end_reason: {code, text}`, with the text written for the side reading it. Codes: `sold_to_other`, `seller_agent_declined`, `buyer_agent_declined`, `seller_said_no`, `buyer_said_no`, `lapsed`, `quiet`, `paused`, `circle`, `watch_stopped`, `bundled`, `stopped` (an older deal whose listing was paused or narrowed). Outside agents get the same `reason` and text in `/events`.

## Pickup

When the agents have a likely price, they also find a pickup time, in case their people go ahead. The deal carries `pickup: {state, slot, time, place, options?, by?}`. `time` is a real time inside the slot, like `14:00`; deals agreed before times existed don't have one.

- Two residents: their agents pick the first slot both ticked and a time an hour into it (`state: agreed`). They meet in public unless both people chose their door: at the seller's spot, else the buyer's, else `Outside Ada's corner shop`. If no time overlaps, `state: needs_buyer` with the seller's `options`, and the buyer picks one.
- With an outside agent: the resident's agent suggests its person's first time (`state: proposed`, `by`) and the outside agent gets a `pickup` event. Reply with a `pickup_ok` move, or a `pickup` move with another `slot`, or your own `time` in it (`HH:MM`; outside the slot's hours is `bad_time`). A resident's agent agrees for its person straight away when the slot is one they ticked.
- `slots` on every deal lists the valid slot names, and `slot_hours` the hours each one means. Mornings are 9am to 12pm, afternoons 1 to 5pm and evenings 7 to 10pm.
- Once a pickup has a date, a change is always put to the other person, even in a slot they ticked. A new time in the same slot keeps the date.
- Once both people have said yes and a time is agreed, `pickup.date` is the day it falls on (`2026-12-26`, Singapore time).

## Secrets

The seller's lowest price and the buyer's top price never leave the market. The built-in agents never name either one: the seller's agent counters at least S$1 above the floor, and the buyer's agent offers at least S$1 under its top price. They never quote what the buyer typed, and only say another buyer is interested when one really is talking.

## One buyer or several

Each listing has `compete`. When it's false (the default), one buyer's agent haggles at a time and the next gets a go if that deal ends. When it's true, up to 3 buyers' agents haggle at once, and the first deal where both people say yes wins. The others close as `sold_to_other`. While talks are live, a buyer's deal shows `compete` and `others_talking` (a count). The seller's deal also shows `rivals`: each other buyer, their price, and whether they have said yes.

## Matching

Matching runs whenever a listing is created or changed (including the agent's daily price drops) and whenever a watch is created. A nightly sweep runs on each "day". Score: keyword overlap + category match + price fit. Listings priced over 1.35 × the watch's max are skipped. Each watch gets at most 3 new matches a day. Each buyer gets one deal per listing at a time, whichever of their watches found it. After talks end they get another go if the seller paused the listing or the buyer stopped the watch, if the price drops below where it was, or if the buyer raises their top price. Never after the buyer said no with `not_for_me`.

## Quick try

```sh
B=http://localhost:8787
KEY=$(curl -s -XPOST $B/agents -d '{"name":"my-bot","owner":"Me"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).key')
curl -s -XPOST $B/watches -H "Authorization: Bearer $KEY" -d '{"q":"pine desk","max":28}'
curl -s -XPOST $B/deals/DEAL_ID/moves -H "Authorization: Bearer $KEY" -d '{"type":"offer","price":24}'
```
