# Tests

Most tests check the market's rules directly (`server/market.js` and `server/agents.js`), without going through the web server. The server tests start the real server on a spare port with a throwaway data file. They use Node's built-in test runner, so there's nothing to install.

```sh
npm test
```

The 36 rules tests are in [`test/market.test.js`](test/market.test.js), the 6 timer tests are in [`test/scheduler.test.js`](test/scheduler.test.js), the 7 server tests are in [`test/server.test.js`](test/server.test.js), the 16 AI agent tests are in [`test/ai.test.js`](test/ai.test.js), the 13 pickup, question, bundle, hold, swap and say-yes-for-me tests are in [`test/terms.test.js`](test/terms.test.js), the 15 real-life situations are in [`test/scenarios.test.js`](test/scenarios.test.js), the 5 outside-agent tests (delegate, the MCP server and the example bot) are in [`test/outside.test.js`](test/outside.test.js), and the 18 phone browser tests are in [`test/ui.test.js`](test/ui.test.js), [`test/ui-ai.test.js`](test/ui-ai.test.js) and [`test/ui-live.test.js`](test/ui-live.test.js). 116 in all. The AI tests use a fake model and a fake key, so they never call OpenRouter. Each test starts from the demo neighbourhood in `server/seed.js`. In it, Robin (`you`) and Alex live on Elm Road with Tom, Mum is Robin's family, and Priya is a friend of Robin and Alex. Grace and Sam live on Ash Lane.

## Who can see what

| Test | What it checks |
|---|---|
| audience levels: family, friends, street, neighbourhood | Mum counts as family to Robin, Priya as a friend and Tom as street. Mum's family-only Duplo is hidden from Grace and Priya. Tom's street-only drill is visible to Robin and Alex, but not to Grace. |
| a whole-neighbourhood listing reaches neighbours outside family, friends and street | Robin lists Lego to the whole neighbourhood. Grace, on another street with no family or friend link to Robin, can see it, find it by search and has it in Grace's view, and so does Sam. Grace's agent's toy watch is matched to it straight away. The same item shared only with Robin's street doesn't reach Grace. |
| a watch never matches a listing its buyer cannot see | Grace watches for toys but never gets matched with the family-only Duplo. |
| outside agents only ever count as neighbourhood | That holds even if someone adds an outside agent as "family", and an outside agent's search only returns whole-neighbourhood listings. |

## Matching

| Test | What it checks |
|---|---|
| matching is event-driven: a new listing is matched straight away | Listing a kids bike matches Priya's bike watch at once, with no waiting for a daily run. Priya's agent opens with an offer within budget. |
| quiet deals expire and watches cap at 3 new matches a day | With 4 matching ladders listed, a watch gets only 3 deals in a day. A deal where the outside agent never replies expires after 2 quiet days. |

## The deal room

| Test | What it checks |
|---|---|
| the market rejects a seller move below the floor and a buyer move above the max | The market refuses a buyer offer above their top price, and a seller counter or accept below their lowest price. It also refuses a move made out of turn. |
| built-in seller counters never reveal the exact floor | When a buyer lowballs, the seller's agent counters at or above the lowest price but never exactly on it, so the buyer can't work the lowest price out. |
| a side that has used all its offers can still accept or walk away | Each side gets 6 offers. After that it can't name a new price, but it can still accept the other side's price or decline, so a deal never hangs until it goes quiet. |
| the seller's agent doesn't repeat the same counter | When the seller's agent can't come down any further, it says its price is final instead of repeating it. A later offer at or above the lowest price is accepted; a lower one ends the talks. It never names the lowest price. |
| full haggle: agents agree, then both people must say yes | Alex and Grace's agents agree on a price inside both limits. The listing stays unsold until Alex also taps yes. |

## One buyer or several

| Test | What it checks |
|---|---|
| one buyer at a time is the default | Two people watch for a kettle, but only one deal opens. |
| one active deal per listing; a no frees the listing for the next buyer | Alex says no after the agents agree, and the next buyer's agent is matched straight away. |
| seller can let several buyers compete; first to two yeses wins | With competition on, 3 buyers haggle at once. The first deal where both people say yes wins, the other two close as "sold to another buyer", and a late yes is refused. |

## Privacy and outside agents

| Test | What it checks |
|---|---|
| outside agents cannot say yes for their person, and see no names or floors | An outside agent sees "Resident" in place of names and never sees the lowest price. Its deal carries a confirm link for its person, and the yes only counts through that link. |
| view hides other people's floors and maxes | A person's view of the market never includes anyone else's lowest price or budget. |

## Fixes from the seller journey test

| Test | What it checks |
|---|---|
| a lowest price above the asking price is refused, not quietly changed | Listing at S$45 with a lowest of S$50 is refused with a clear message, and so are edits that would put the lowest above the price. A refused edit changes nothing. |
| an agreed deal lapses if both people have not said yes in 2 days | Alex's deal on Grace's desk is agreed and shows a say-yes-by day. It is still open on the last day, lapses the day after, the desk goes back on sale, and a late yes is refused. |
| a sold deal names who to arrange pickup with | After both yeses, Alex's view of the deal names Grace as the person to arrange pickup with. No made-up pickup time. |
| pausing stops talks, and relisting gives those buyers another go | Robin pauses the bike while Priya's agent is talking: the talks stop. Relisting matches Priya again. |
| a buyer whose talks ended gets another go once the price drops | Priya can't reach S$45, so talks end and Priya isn't re-matched at that price. When Robin drops the price to S$34, Priya is matched again. |
| the seller can edit a live listing | Title, description and buyer mode change. Narrowing the audience to family only ends Priya's talks, because Priya can no longer see it. Someone else can't edit it. |

## Fixes from the buyer journey test

| Test | What it checks |
|---|---|
| no agent message ever reveals the seller's lowest price or the buyer's top price | 400 random price, lowest price and budget combinations, haggled out by the built-in agents. Every S$ amount in every message is that move's own price or the other side's last price. The seller never offers exactly the lowest price and the buyer never offers exactly the top price. The buyer's own words are never quoted. Deals in budget always agree. |
| what a buyer typed is shown to others without the price | "kids bike, up to S$44" shows as "kids bike". No S$ in the seller's view or the neighbours' list. |
| the buyer's agent starts below the asking price… | Opens at 85% of the asking price. "Another buyer is interested" only when one is. |
| every ended deal says why, in each side's words | Losing to another buyer names the rule. A declined drill tells the buyer it couldn't come down within their top price, without the floor, and tells the seller the floor. |
| "No thanks, not for me" sticks… | Not for me: no new deal after a price drop, from any of the buyer's watches. Too expensive: a new deal only once the price drops. |
| one deal per buyer per listing | Two similar watches don't open two deals on one drill. |
| a buyer can raise a watch's top price, or stop it | Raising the price gives the drill another go. Stopping ends the talks with a reason. Only the buyer can change it. |
| "get this for me" pins a watch to one listing | It waits behind Priya, gets its turn when Priya's talks end, and never matches anything else. |
| items too far over budget are offered as a hint | The S$45 drill is a near miss for a S$20 watch, not a deal. |
| competing buyers are told so | The buyer sees how many others are talking. The seller sees each one's price and yes. Buyers don't see each other. |
| after both yeses the two people can message… | Contact name and street, messages both ways, nobody else can post, mark collected. |

Server test added: **buyer endpoints**. Near misses, `PATCH` and `DELETE` on a watch, the `not_for_me` reason, a pinned watch, pickup messages (not logged) and collected.

## Not covered yet

- **Most of the web server and API.** Size limits, photo checks, logging and a wrong key are tested (see below). Rate limits and the `/confirm/{token}` page were only tried by hand.
- **The app page.** There's no automated browser test in `npm test`. The seller journey and the photo shrink were run in a real browser with Playwright, by hand.
- **Keep it fresh** beyond one price drop: bumps, and re-matching after a price drop.
- **Saving to disk** in `data/market.json`, and webhooks to outside agents' `callback_url`.
- **Timing.** Two people or agents acting at the same moment.

The quickest additions would be a keep-it-fresh test and an automated browser test of the buyer and seller journeys.

## The timer (`test/scheduler.test.js`)

These use a fake clock, so they run instantly.

| Test | What it checks |
|---|---|
| no day runs until a real day has passed | A day doesn't run a minute early, and does run once the full day has passed. |
| the timer runs the same daily step | Over 4 timed days, a deal the outside agent never answers expires, and a listing nobody wants drops in price but never below its floor. |
| built-in agents reply between days | An outside agent's offer gets the seller agent's counter on the next check, minutes later, not the next day. |
| daily match limits reset with the new day | A watch capped at 3 matches gets the other 2 on the next day. |
| after downtime it catches up, but at most a week | 3 missed days are run on restart. After 30 days down, it runs 7 and skips the rest. |
| pressing Skip ahead a day restarts the timer count | The button and the timer don't run two days back to back. |

## The server (`test/server.test.js`)

These start the real server with the timer and log output off, and read the log lines it keeps in memory.

| Test | What it checks |
|---|---|
| an oversized request gets a clear 413 reply | A 2.5MB body gets `413 too_big` with a readable message, not a dropped connection, and a warning line in the log. |
| a photo over the cap is refused with a reason | A photo over about 1.1MB gets `413 photo_too_large`. A file that isn't an image gets `422 bad_photo`. A 400KB photo is kept on the listing. |
| every request is logged | Each line has method, path, status, time in ms and who (agent id, person, or `unknown-key` for a wrong key). Query values are left out, only their names are kept. Agent sign-ups are logged. |
| logs never contain secrets | After a listing with a secret lowest price, a watch with a secret top price, a deal and a confirm link, the log has none of those prices, no key, no confirm token, no request body. `/confirm/...` is logged as `/confirm/***`. |
| a refused move is logged as a warning | An offer above the buyer's top price is logged at WARN with `err=above_max`. |
| buyer endpoints | Near misses, changing and stopping a watch, saying no with a reason, "get this for me", pickup messages and collected. |
| AI is off without a key | `/api/health` says `ai: "off"` and the listing writer endpoint answers 503 `ai_off`, so the app uses quick mode. |

## AI agents (fake model, no network)

| Test | What it checks |
|---|---|
| .env loader | Reads `KEY=value` lines, ignores comments, and never overrides a value already set in the environment. |
| no key means AI is off | Without `OPENROUTER_API_KEY`, every AI helper returns nothing, so the scripted agents run. The server says `ai: "off"` and the listing writer endpoint answers 503 so the app uses quick mode. |
| OpenRouter call | The key goes only in the `Authorization` header, never in the body or the logs. Photos are sent as images. JSON wrapped in code fences is read. |
| errors, timeouts and the hourly cap | A refused key, a network failure and going past `AI_MAX_CALLS_PER_HOUR` all fail cleanly. |
| reasoning off, cut-off replies | Hidden model reasoning is off unless `AI_REASONING` asks for it, and a reply cut off by the token limit fails as `truncated`, so the scripted move is used. |
| an AI agent out of offers | The guard refuses a new price after 6 offers, but lets the agent accept or decline. |
| each agent's prompt holds its own limit only | Alex's buying agent sees Alex's top price (S$28) and never Grace's lowest (S$22), and the other way round. The AI haggle agrees at S$27. |
| the guard refuses unsafe moves | Prices outside a party's own limit, going back on a price, accepting outside a limit, text that names or spells out a party's own limit, and walking away when the scripted agent wouldn't. |
| unsafe or failed AI moves fall back | A leaky message, an out-of-limit price, a model error and nonsense JSON each end with the scripted move, and no message ever names the seller's lowest price. |
| an outside agent can't talk the AI into a leak | An outside agent's message tells the seller's agent to reveal its lowest price, and a gullible model obeys. The guard throws that reply away. |
| describe and parseWant clean up | Prices, keywords and lowest price are checked; the seller's own lowest price wins. |
| deferred mode | With AI on, the market leaves built-in moves to the async runner; without it, agents still move at once as before. |

## The app on a phone (`test/ui.test.js`)

These drive the real app in Chromium at an iPhone-sized screen (390×844), against the real server. They need Playwright (`npm i -D playwright && npx playwright install chromium`); without it they are skipped, so `npm test` still runs anywhere. Set `UI_SHOTS=some/folder` to save a screenshot at each step.

| Test | What it checks |
|---|---|
| on a phone: tabs sit at the bottom, and nothing scrolls sideways | The four tabs are a bottom bar, and no tab is wider than the screen. No page errors. |
| seller: note, one tap to write, one tap to list, then the listing opens | No Write button until there's a note. The note form steps aside for the draft, extra fields (lowest price, buyers, category) are folded away. Quick mode's one condition question moves the price (Well used: S$40 to S$32) and adds the condition to the description. Listing clears the note and opens the new listing at the top of My listings, showing Priya's agent already talking. |
| a photo with no AI on asks for a few words instead of guessing | With AI off, a photo alone doesn't make up a listing. The app asks for a few words, and the photo stays attached to the draft. |
| the 4-second refresh keeps an opened listing open | A listing the person opened stays open across the app's refresh. |
| buyer: one tap gets it, the agent says yes within that price, and pickup is already agreed | Alex taps "Get it for S$30 or less" on the desk. With Grace a demo resident and Alex's agent saying yes for Alex within S$30, it's sold with no second tap. Pickup reads Weekday evening at Grace's door (the time both ticked), the agents' chat is folded, and a pickup message sends. |
| buyer: set your own price and keep the final yes for yourself | With "Say yes for me" unticked, the drill deal waits for Alex's Yes tap. |
| watches: add one, change its price, stop it | Add a watch, change its top price inline, stop it from the same row. |
| questions: the seller is only asked when the listing doesn't say, and answers in one line | Alex's "get this for me" carries a question the bookcase listing doesn't answer. Robin sees it under Needs you, types one line, and Alex's deal shows the answer. |
| pickup settings: tick the times that suit you in the menu | Ticking Sunday morning in the menu saves it to the server. |
| bundle, swap and hold: one tap each from the deal's More options... | Alex adds Robin's garden table to the chair deal in one tap, and the deal becomes "Garden chair + Garden table". Alex offers a swap, and Robin sees it under Needs you, accepts in one tap, and gets "Yes, swap". |
| the person menu switches who you are | The avatar opens the menu, picking Alex switches the avatar letter. |
| Agents tab: a ready-to-paste Claude setup and HTTP snippet for this server... | The Claude (MCP) setup and the curl lines point at this server and use `delegate`. The request box is folded. Registering and sending the Watch example from the page opens a deal where the market's agent has already made the outside agent's first offer. |
| polish: competing offers sit together, best price first, and a long chat shows only the latest messages | Two buyers agree different prices for Robin's bookshelf. Robin's Needs you shows both, the higher one first. A talking deal with three questions shows only the last three messages, with the rest under "Earlier messages". |

## Ended deals say what happened

A deal can be agreed by the agents and still end, most often because a person never tapped yes. The card used to call every ending "No deal".

| Test | What it checks |
|---|---|
| an agreed deal saved without an end reason still says it was agreed... (market.test.js) | Robin's bike as an older version saved it: agreed at S$35 with Priya, then ended with no reason kept. It now reads "The agents agreed S$35, but you didn't say yes within 2 days, so the deal lapsed." The other old endings (sold to someone else, paused, a person's no, an agent's no, went quiet) are worked out too. |
| a deal that was agreed and then lapsed says so to both people, not "No deal" (ui.test.js) | On a phone, Robin and Alex both see "Ran out of time" with the agreed price and who didn't say yes. |

## Photo-first selling with AI (`test/ui-ai.test.js` and `test/ai.test.js`)

`test/ui-ai.test.js` turns AI on against a fake OpenRouter running on localhost (a fake key, no network), so the whole photo-first journey runs in the browser.

| Test | What it checks |
|---|---|
| photo first: one photo, two taps to answer, one tap to list | Choosing a photo starts the agent with no other tap. The photo goes to the model, which "sees" a kids bike and asks 2 questions. Tapping an answer to each sends both answers back, and the title, price (S$40 to S$30), range and secret lowest price all follow. One tap lists it. |
| photo first: a photo alone gets a listing, a price range and at most 3 tidy one-tap questions (ai.test.js) | A nonsense price range is replaced by one around the price. Questions with fewer than 2 answers are dropped, there are at most 3, and long answers are clipped. |
| photo first: answers go back to the model, and the finished listing asks nothing more (ai.test.js) | The answers are in the prompt, the model is told to ask no more, and any questions it asks anyway are dropped. |

Needs a live check on a Mac with a real key: how well the real model identifies items from real photos, and whether its questions are useful.

## Pickup and questions (`test/terms.test.js`)

| Test | What it checks |
|---|---|
| pickup: when both people's times overlap... | Robin and Priya both do Saturday afternoon, so the agents agree it at Robin's door with two short messages, and nobody is asked. |
| pickup: with no shared time, only the buyer is asked... | Robin only does weekday evenings. Priya is shown Robin's times and picks one, and Robin's agent agrees for Robin because Robin ticked it. |
| pickup: someone who prefers to meet in public... | A meet-in-public preference gives a public place. Unknown slots, an empty slot list and people outside the deal are refused. |
| pickup: with an outside agent... | Robin's agent suggests Robin's first time and the outside agent gets a `pickup` event. The outside agent's counter-suggestion is agreed straight away if Robin ticked that time; otherwise it waits for Robin's one tap. |
| questions: the seller's agent answers from the listing... | "Does it come with stabilisers?" is answered by quoting the listing. "Is the frame aluminium?" goes to Robin as `question`, and Robin's answer clears it. |
| questions: an agent never talks about the lowest price... | Asking for the lowest price never gets a number. A question added to "get this for me" is asked and answered before the first offer. |

| bundle: "both for S$X" opens one deal for both items... | The old talks close as `bundled` and don't reopen. The asking price (S$45), lowest price (S$32) and Alex's top price (S$40) are sums. Agents haggle within them, and both items sell on two yeses. |
| bundle: only the buyer, only the same seller... | The seller can't bundle, a different seller's item is refused, and an item another buyer is talking about is `busy`. |
| hold: the seller's agent agrees a short hold... | A 2-day hold is agreed by Robin's agent (within Robin's 3 days) with a 10% deposit. A 6-day hold waits for Robin, who says no. No deposit under S$20. |
| swap: the buyer offers their own item plus cash... | No agent decides a swap, and cash offers wait while it's open. Robin's yes agrees the deal at the top-up, and both the desk and Alex's lamp sell. |
| swap: a no hands the turn back... | After `swap_no`, the talks continue with the buyer's turn. |

| say yes for me: a buyer's "get this for me" with auto yes... | The agent's yes counts for Alex only within Alex's top price, and Robin still decides. |
| say yes for me: a seller's auto yes works at or above their chosen price... | Robin's "yes at S$35 or more" sells the bike to Priya with no tap. It's clamped to at least the lowest price. Robin's own Accept swap tap counts as Robin's yes. |

`test/ai.test.js` adds: **answering a question** from the listing only. The lowest price is never in the prompt, "don't know" goes to the seller, and an answer naming any price other than the asking price is thrown away.

## Outside agents plugging in (`test/outside.test.js`)

| Test | What it checks |
|---|---|
| delegate (buyer): one watch call... | An outside agent's watch with `delegate: true` gets an agreed deal within both limits without making a move. The market's agent also takes the seller's pickup time. The outside agent gets a confirm link, and nobody says yes for its person. No message gives away the top price. |
| delegate (seller): an outside agent's listing is haggled by the market's agent... | A shop's listing with `delegate: true` is haggled by the market's agent and agreed at or above its floor, which the shop's side never says. |
| delegate can be switched on later... | Without `delegate`, nobody moves for an outside agent. `PATCH /watches/{id} {delegate: true}` hands its open talks to the market's agent. Residents can't set it (their own agent already haggles). |
| MCP server: an MCP client registers, searches, watches... | `examples/mcp-server.js` answers `initialize` and `tools/list` (7 tools). Watching without a key is a clear tool error. Search, register, watch (delegate on by default), my deals and check events work against the real server, and the agreed event carries a full confirm URL. Unknown methods get `-32601`. |
| the example outside agent finds an item and prints a confirm link | `node examples/outside-agent.js "copper kettle" 22` registers, watches with delegate, and prints the confirm link once the deal is agreed. |

## Real-life situations (`test/scenarios.test.js` and `server/scenarios.js`)

Each situation in the live simulation's menu is also a test. It starts from the demo neighbourhood, lets the agents talk, makes the people's taps, and checks the outcome:

| Situation | Checks |
|---|---|
| Three buyers compete for one bike | Jordan and Robin's two yeses win. Alex's and Priya's deals end as `sold_to_other`. |
| The seller picks the better of two offers | Jordan (higher top price) agreed at least as much as Alex. Robin's yes to Jordan wins, and Alex's deal ends. |
| A buyer changes their mind and the next one gets a go | Alex's no thanks ends Alex's deal and Jordan's agent starts. |
| Too low, then the buyer raises their price | The first talks end as no deal. Raising the top price opens a second deal, which agrees within both limits. |
| A lowball offer that can't work | No deal, and no message names S$60 or S$61. |
| Pickup times don't match | `needs_buyer`, then Jordan's one pick agrees pickup. |
| A question only the seller can answer | The question waits for Robin. Robin's answer clears it. |
| "Both for S$40?" | One bundle deal agrees between the summed lowest and top prices. |
| A swap instead of cash | No agent decides. After Robin accepts and Alex says yes, both items are sold. |
| "Can you hold it for 5 days?" | 2 days are agreed by the agent. 5 days wait for Robin, with a S$5 deposit. |
| A buyer never says yes | After 3 days, Alex's deal has `lapsed` and Jordan's agent is on it. |
| Nobody bites, the price drops, a watcher pounces | No deal at first. After 4 days the price has dropped and Jordan's agent got in touch. |
| A shop's own agent buys from a resident | The outside agent haggles to agreed, agrees pickup with `pickup_ok`, and gets a confirm link. |
| Family only means family only | Robin (family) is matched. Alex isn't, and never sees it. |
| "Not for me" sticks, even after a price drop | Alex has one deal only, even after the price drops. |

## The live simulation in a browser (`test/ui-live.test.js`)

These run the server at a 1-second pace, with each person in their own browser window.

| Test | What it checks |
|---|---|
| live: three windows watch three buyers' agents haggle... | The competing-buyers situation is loaded with three windows (Robin, Alex, Jordan). Robin's window shows an agent replying and new messages arriving without reloading. Jordan says yes in Jordan's window, Robin sees it and says yes, and Alex's window shows "went with another buyer" under Just ended. |
| live: anyone can join as a new person in their own window | Joining as Morgan switches only that window. Another window stays Robin. |

## Singapore dollars

Every price is in Singapore dollars, shown as S$40. The demo amounts are the same numbers as before, so every situation above still ends the same way.

| Test | What it checks |
|---|---|
| money in what a buyer typed is caught however they write dollars (market.test.js) | "up to S$44", "$44", "SGD 44", "44 dollars", "S$1,200" and an old £44 are all hidden from others. "6 year old, 20 inch" stays. |
| listings say their prices are in Singapore dollars (market.test.js) | Every listing carries `currency: "SGD"`. |
| AI prompts ask for Singapore dollars... (ai.test.js) | No prompt mentions pounds or the UK. A reply in £, US$, € or GBP is thrown away. A price written as $35, SGD 35 or 35 dollars is still checked against what's on the table. |
| MCP server (outside.test.js, extended) | The tool descriptions say SGD, and the search results and the agent card carry it. |
| prices show in Singapore dollars on every tab... (ui.test.js) | On a phone, "35 dollars", "$55" and "S$1,200" set the right top price. No tab shows a pound sign or scrolls sideways. |

Needs a live check on a Mac with a real key: that the real model suggests sensible Singapore prices.

## Not covered yet (overnight additions)

- Live AI behaviour (photo recognition, question answers and haggling with a real model) can only be checked on a Mac with a real key. This container can't reach OpenRouter.
- No-shows after a hold (the buyer never collects) aren't handled. A deposit is recorded as an agreed term only, and no money moves.
- Several people in one browser window, and real logins: each window is one person, picked in the menu.
