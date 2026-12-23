# Tests

Most tests check the market's rules directly (`server/market.js` and `server/agents.js`), without going through the web server. The server tests start the real server on a spare port with a throwaway data file. They use Node's built-in test runner, so there's nothing to install.

```sh
npm test
```

The 28 tests of talking to your own agent are in [`test/chat.test.js`](test/chat.test.js) and its 6 phone journeys in [`test/ui-chat.test.js`](test/ui-chat.test.js), the 12 tests of the stages (agents show interest, people commit) are in [`test/interest.test.js`](test/interest.test.js), the 38 rules tests are in [`test/market.test.js`](test/market.test.js), the 6 timer tests are in [`test/scheduler.test.js`](test/scheduler.test.js), the 8 server tests are in [`test/server.test.js`](test/server.test.js), the 18 AI agent tests are in [`test/ai.test.js`](test/ai.test.js), the 24 place-and-time, chat, question, bundle, hold, and swap tests are in [`test/terms.test.js`](test/terms.test.js), the 16 real-life situations are in [`test/scenarios.test.js`](test/scenarios.test.js), the 5 outside-agent tests (delegate, the MCP server and the example bot) are in [`test/outside.test.js`](test/outside.test.js), and the 38 phone browser tests are in [`test/ui.test.js`](test/ui.test.js), [`test/ui-ai.test.js`](test/ui-ai.test.js) and [`test/ui-live.test.js`](test/ui-live.test.js). The 20 tests for the problems the real-AI run found are in [`test/e2e-fixes.test.js`](test/e2e-fixes.test.js). The alert tests are 17 for the rules in [`test/alerts.test.js`](test/alerts.test.js), 11 for Telegram in [`test/telegram.test.js`](test/telegram.test.js) and 2 phone browser journeys in [`test/ui-alerts.test.js`](test/ui-alerts.test.js). The 3 item page rules tests are in [`test/items.test.js`](test/items.test.js) and 14 more, 13 of them on a phone, in [`test/ui-items.test.js`](test/ui-items.test.js). The 18 tests of agents looking out for their person are in [`test/protect.test.js`](test/protect.test.js), with 2 phone journeys in [`test/ui-protect.test.js`](test/ui-protect.test.js). The 20 tests for the second real-AI run are in [`test/real-ai.test.js`](test/real-ai.test.js), with 4 phone journeys in [`test/ui-real-ai.test.js`](test/ui-real-ai.test.js). The 8 tests for calling off a deal, missed pickups and counter-offers are in [`test/calloff.test.js`](test/calloff.test.js), with 6 phone journeys in [`test/ui-calloff.test.js`](test/ui-calloff.test.js). The 11 tests for listings from a real phone photo are in [`test/photo.test.js`](test/photo.test.js), with 3 phone journeys in [`test/ui-photo.test.js`](test/ui-photo.test.js). The 6 tests for friends and family and the welcome are in [`test/circle.test.js`](test/circle.test.js), and 4 phone journeys (someone new, an unfinished listing, several buyers on one item) are in [`test/ui-start.test.js`](test/ui-start.test.js). 348 in all. The AI tests use a fake model and a fake key, so they never call OpenRouter. Each test starts from the demo neighbourhood in `server/seed.js`. In it, Robin (`you`) and Alex live on Elm Road with Tom, Mum is Robin's family, and Priya is a friend of Robin and Alex. Grace and Sam live on Ash Lane.

## Item pages (`test/items.test.js` and `test/ui-items.test.js`)

| Test | What it checks |
|---|---|
| the old price is the first one asked... | No `was` at first. A drop shows the first price, a second drop still does, and putting the price up and back down never makes a fake discount. An outside agent sees the same, and never the lowest price. |
| the seller's agent lowering the price shows the old one too | The keep-it-fresh price drop sets `was`. |
| photos: up to 5... | Extra photos come back in order from `/photos` and only their ids are in the list. A sixth, a non-image and someone else's listing are refused. Removing the main photo promotes the next. |
| photos follow the listing's audience | Someone who can't see the listing, an outside agent and a paused listing all get 404. |
| a card says condition and seller... (phone) | A card on Around shows condition, seller and old price, and once you're interested, what your agent is doing instead of the old price. The item page shows name, price, old price, details and the seller. The 4-second refresh keeps the photo you're on. |
| more items below open in place... (phone) | "More from" the seller comes before "More around you", and tapping one opens it from the top. |
| phone space... (phone) | With the screen Safari leaves on an iPhone (390 by 664), four whole items show above the menu. After scrolling, the search box and both buttons can still be tapped. |
| category tabs filter the wall... (phone) | One tap shows one kind of thing, the refresh keeps it, typing searches everything, and All brings it all back. |
| example searches show while the box is in use... (phone) | Hidden at first, shown on focus, and tapping one fills the box. |
| deals: price, condition and the offer button share the first screen... (phone) | The offer button ends above the menu on that same screen. The condition is beside the seller's name, and the picture opens the item with the whole description. |
| few words... (phone) | The deal card a buyer or seller decides on has at most 60 words in view, with what's wrong in full view and what's unknown in one line. Buttons with a drawing have a name for screen readers, and no tab slides sideways. |
| phone space: Sell... (phone) | The camera button, the text box, a whole row of the shelf and what neighbours want all end above the menu. Neighbours share one line that slides sideways. At 320 px wide the headline stays on one line clear of the round buttons, and the shelf still fits. |
| phone space: a new listing... (phone) | The price, the slider, all five conditions and "List it" show together, and at the end of the page nothing is stuck under the button. On your own item, Edit and Pause are on screen. Editing hides the picture, and Save, or the reason it can't save, stays on screen. |
| phone space: what you watch for is one tab... (phone) | With a message from your agent showing, four whole items still fit. "Watching 2" beside the categories opens and closes the row, and the refresh leaves it open. |
| phone space: a whole deal and the start of the next... (phone) | The first deal ends above the menu and the next one shows. Pass, Ask and the main button share a row. "Agents" (what the agents said) opens to the full width. |
| phone space: the item page... (phone) | The price is on the same row as the name, and the condition, seller and handover are on the first screen. |
| seller: add photos to a draft, then change them in Edit (phone) | Three photos chosen in the draft are published. Removing one and adding another in Edit is only saved on Save; Cancel changes nothing. |

## Agents show interest, people commit (`test/interest.test.js`)

| Test | What it checks |
|---|---|
| watching: a match is only told to the buyer | Alex's agent spots Robin's bookcase. Days pass and it still hasn't got in touch. Robin's view, log and API show nothing, and the listing is free for others. |
| watching: "not for me" is quiet and sticks | Robin never hears of it, and a price drop doesn't bring it back, but tapping "I'm interested" on the listing itself still works. A match goes away when the item is paused or the watch stops, and comes back on relisting. |
| interested: the agents ask about condition... | The chat opens with "interested, but nothing is decided yet", asks about condition, and ends with "could work, subject to my person's OK". No message says deal, agreed, sold or "it is". |
| ready: nobody has said yes... | Both yeses are empty. Alex's offer doesn't sell it; Robin's acceptance does. Robin gets a full 2 days to answer an offer made on the last day. |
| either person can pass at any point | Alex can take an offer back, and Robin can stop during the chat. |
| a person can name their own price | S$35, under Robin's secret S$38, reaches Robin, whose earlier yes no longer counts. Robin suggests S$42, and it's agreed at S$42 when Alex says yes. |
| a demo neighbour turns down a price under their lowest | Grace says S$10 doesn't work without naming S$22, and the likely price still stands. |
| ask more | Both can have a question open at once, and an answer restarts the 2 days. |
| nobody waits in line | Five interested buyers all start at once. Robin can accept only the ones who offered. Once Robin picks Jo, Alex is told they're the backup, and the others hear it's sold when the pickup is confirmed. |
| a market saved while buyers waited in line | The waiting buyer's agent starts when the market opens, and the old compete and auto yes settings are dropped. |
| an outside agent can't commit its person | A selling agent hears once there's an offer, with the confirm link. |
| a market saved by the older version opens safely | `agreed` becomes `ready`, and the old auto yes settings are gone. |

## Agents look out for their own person (`test/protect.test.js` and `test/ui-protect.test.js`)

| Test | What it checks |
|---|---|
| what gets asked depends on the item and the price | A helmet is asked about crashes, a phone about accounts and battery. What the listing covers isn't asked, a cheap thing gets one question, and a phone case isn't treated as a phone. |
| faults are found as written | "Bit of rust on the chain" is quoted. "No cracks" and "nothing missing" aren't faults. |
| answers are read carefully | Only the good option or a plain yes counts as good. "Yes, but the lid is cracked" is bad. |
| the buyer's agent asks before it talks price | The questions come before the first offer, and the price talk doesn't wait. Nobody can answer for the other side. |
| a tapped answer is kept | The next buyer's agent doesn't ask again but still warns its person. Typed answers stay in that deal. A new description clears them. |
| bad news after an offer | The buyer's yes is taken back, so the seller accepting can't sell it on old information. The pickup list says what to check. |
| bad news after the price is agreed | The buyer hears it at once, their yes to the place and time is taken back, and nothing sells until they confirm again. |
| an outside buyer coming to the door | The seller is told once a place is suggested, because there is no place before the price. |
| a fault or a missing answer never becomes an offer | An old `auto_yes` request is ignored: only the buyer's tap makes an offer. |
| how a big thing gets home, and another buyer may pay more | Only the seller hears about the other buyer's price. A table lamp isn't big. |
| a price far from the usual | Needs the AI's range or three similar listings, and never uses listings this person can't see. |
| neither secret price shows up | In no question or blind spot. |
| questions add no extra alerts | Robin hears nothing before Alex's offer, and the questions ride along with it. Bad news goes out at once, good news once everything is answered. |
| the seller is asked once, right after listing | Only the seller sees the questions, and only the offered answers or "Not sure" are taken. Answering one never brings up another, and nothing is left to ask in a deal. A "Not sure" is told to the buyer and can be cleared up later. |
| a question with no buttons takes a typed answer | A rug's size is typed in, and buyers see it. |
| a bundle asks about each item by name | And one free-text answer from an outside seller covers all its questions. |
| your own agent tells you the blind spots | Asking about a deal in the chat includes them. |
| with AI, the model writes the questions | Before the price talk, with neither limit in the prompt. Anything about paying or a link is dropped, and unusable replies fall back to the list. |
| buyer and seller journey (phone) | Two windows: Alex sees the fault, says there's no transport and offers; Robin answers one at a time and admits more; Alex looks again; the ticket says what to check. The offer button stays on the first screen, with every warning above it. |
| the seller answers on the item itself (phone) | One tap on the seller's item, and the buyer sees it on theirs. |

Not covered: how good a real model's questions and price ranges are.

## Condition is one of five (`test/market.test.js`, `test/ai.test.js`)

Brand new, Like new, Lightly used, Well used or Heavily used, the same list Carousell uses.

| Test | What it checks |
|---|---|
| condition: anything typed becomes the nearest of the five... | "Used, good" is Lightly used, "Complete, played with" is Well used, a broken handle is Heavily used, and plain "Used" is never made to sound better than Well used. Any detail is handed back. |
| condition: creating, editing and opening an older saved market... | Detail goes to the end of the description. A saved market from before is changed once, with a note to the seller, and opening it again changes nothing. |
| condition: the writer keeps to the five... (ai.test.js) | The model is told the five and not to ask about condition. The seller's own pick wins, and "Like new" is refused unless the seller said something like it. |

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
| full haggle: agents find a likely price, then both people must say yes | Alex and Grace's agents find a price inside both limits. The listing stays unsold until Alex also taps yes. |

## Several buyers

| Test | What it checks |
|---|---|
| a new listing tells everyone watching | Two people watch for a kettle and both are told. When both are interested, both start. |
| two buyers talk at once | Alex passes, and the other buyer's talks carry on. |
| several buyers want it | 3 buyers haggle at once. The first whose price and pickup are both agreed gets it, the other two close as "sold to another buyer", and a late yes is refused. |

## Privacy and outside agents

| Test | What it checks |
|---|---|
| outside agents cannot say yes for their person, and see no names or floors | An outside agent sees "Resident" in place of names and never sees the lowest price. Its deal carries a confirm link for its person, and the yes only counts through that link. |
| view hides other people's floors and maxes | A person's view of the market never includes anyone else's lowest price or budget. |

## Fixes from the seller journey test

| Test | What it checks |
|---|---|
| a lowest price above the asking price is refused, not quietly changed | Listing at S$45 with a lowest of S$50 is refused with a clear message, and so are edits that would put the lowest above the price. A refused edit changes nothing. |
| an agreed deal lapses if both people have not said yes in 2 days | Alex's deal on Grace's desk is ready and shows a decide-by day. It is still open on the last day, lapses the day after, the desk goes back on sale, and a late yes is refused. |
| a sold deal names who to arrange pickup with | After both yeses, Alex's view of the deal names Grace as the person to arrange pickup with. No made-up pickup time. |
| pausing stops talks, and relisting gives those buyers another go | Robin pauses the bike while Priya's agent is talking: the talks stop. Relisting matches Priya again. |
| a buyer whose talks ended gets another go once the price drops | Priya can't reach S$45, so talks end and Priya isn't re-matched at that price. When Robin drops the price to S$34, Priya is matched again. |
| the seller can edit a live listing | Title, description and buyer mode change. Narrowing the audience to family only ends Priya's talks, because Priya can no longer see it. Someone else can't edit it. |

## Fixes from the buyer journey test

| Test | What it checks |
|---|---|
| no agent message ever reveals the seller's lowest price or the buyer's top price | 400 random price, lowest price and budget combinations, haggled out by the built-in agents. Every S$ amount in every message is that move's own price or the other side's last price. The seller never offers exactly the lowest price and the buyer never offers exactly the top price. The buyer's own words are never quoted. Deals in budget always reach a likely price. |
| what a buyer typed is shown to others without the price | "kids bike, up to S$44" shows as "kids bike". No S$ in the seller's view or the neighbours' list. |
| the buyer's agent starts below the asking price… | Opens at 85% of the asking price. "Another buyer is interested" only when one is. |
| every ended deal says why, in each side's words | Losing to another buyer names the rule. A declined drill tells the buyer it couldn't come down within their top price, without the floor, and tells the seller the floor. |
| "No thanks, not for me" sticks… | Not for me: no new deal after a price drop, from any of the buyer's watches. Too expensive: a new deal only once the price drops. |
| one deal per buyer per listing | Two similar watches don't open two deals on one drill. |
| a buyer can raise a watch's top price, or stop it | Raising the price gives the drill another go. Stopping ends the talks with a reason. Only the buyer can change it. |
| "get this for me" pins a watch to one listing | It starts at once, though Priya is already talking, and never matches anything else. |
| items too far over budget are offered as a hint | The S$45 drill is a near miss for a S$20 watch, not a deal. |
| competing buyers are told so | The buyer sees how many others are talking. The seller sees each one's price and yes. Buyers don't see each other. |
| once the price is agreed the two people can message... | Contact name and street, messages both ways, nobody else can post. Collected only after the pickup is confirmed. |

Server test added: **buyer endpoints**. Near misses, `PATCH` and `DELETE` on a watch, the `not_for_me` reason, a pinned watch, pickup messages (not logged) and collected.

## Not covered yet

- **Most of the web server and API.** Size limits, photo checks, logging and a wrong key are tested (see below). Rate limits and the `/confirm/{token}` page were only tried by hand.
- **How the app looks.** Dark mode, wide screens and 320 to 360 px phones were checked by eye and by script, not in `npm test`.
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
| each agent's prompt holds its own limit only | Alex's buying agent sees Alex's top price (S$28) and never Grace's lowest (S$22), and the other way round. The AI chat reaches S$27, and the accept says it's subject to the person's OK. |
| the guard refuses unsafe moves | Prices outside a party's own limit, going back on a price, accepting outside a limit, text that names or spells out a party's own limit, and walking away when the scripted agent wouldn't. |
| an AI agent shows interest but never commits its person | "Deal!", "S$24 it is", "it's yours", "Sold!" and "we'll take it" are thrown away. "Could work, subject to my person's OK" is fine. Both prompts say the agent can't decide. |
| unsafe or failed AI moves fall back | A leaky message, an out-of-limit price, a model error and nonsense JSON each end with the scripted move, and no message ever names the seller's lowest price. |
| an outside agent can't talk the AI into a leak | An outside agent's message tells the seller's agent to reveal its lowest price, and a gullible model obeys. The guard throws that reply away. |
| describe and parseWant clean up | Prices, keywords and lowest price are checked; the seller's own lowest price wins. |
| deferred mode | With AI on, the market leaves built-in moves to the async runner; without it, agents still move at once as before. |

## The app on a phone (`test/ui.test.js`)

These drive the real app in Chromium at an iPhone-sized screen (390×844), against the real server. They need Playwright (`npm i -D playwright && npx playwright install chromium`); without it they are skipped, so `npm test` still runs anywhere. Set `UI_SHOTS=some/folder` to save a screenshot at each step.

| Test | What it checks |
|---|---|
| on a phone: tabs sit at the bottom, and nothing scrolls sideways | The app opens on Around. The three tabs are a bottom bar, and no tab, nor the outside-agents page, is wider than the screen. No page errors. |
| seller: note, one tap to write, one tap to list, then the listing opens | No Write button until there's a note. The note form steps aside for the draft, extra fields (title, description, category) are folded away. Quick mode's one condition question moves the price (Well used: S$40 to S$32) and adds the condition to the description. Listing clears the note and puts the item first on Your shelf with its price tag, showing Priya's agent already interested. |
| a photo with no AI on asks for a few words instead of guessing | With AI off, a photo alone doesn't make up a listing. The app asks for a few words, and the photo stays attached to the draft. |
| the 4-second refresh keeps an opened listing, and a half-typed edit, as they were | On Robin's item page, an opened activity list and a half-typed title survive the refresh. A price under the lowest is refused with the reason, then the edit saves. The close button closes the page. |
| selling: set the min and max with two dots... | On a phone screen, dragging the max dot changes the price buyers see and leaves the min alone, and the min dot does the reverse. Dragged past each other, they stop at the same price, sit side by side, and both can still be grabbed. The arrow keys and the amounts typed in the Min and Max boxes move the dots too. Answering the condition question then updates the words but neither price. Start again brings the camera back. |
| selling: the min and max set with the dots are what gets listed... | The listing sent to the market has the min as its secret lowest price and the max as its price. With only the min set, an answer that lowers the agent's price can't take it under that min. |
| editing a listing: the same two dots and boxes... | Edit has the same min and max dots and typing boxes as a new listing, labelled "secret" with a lock and "buyers see" with an eye. A typed price past the end of the line makes room for itself, and the dot can still be dragged back to the min. Condition is a list of five. The old condition's words are in the description, and saving sends the min, max and condition. |
| one box: typing filters the wall, and an item opens full screen and closes again | "a tent, under S$45" leaves just the tent and offers to keep watching. The item opens and closes. A search with no match says so, and clearing the box brings everything back. |
| buyer: "I'm interested" commits to nothing... | Alex taps "I'm interested" on the desk. Alex's agent says so on Around, and tapping that opens the deal: Price, with the condition and an "Offer S$…" button, and the chat folded. The offer settles it because Grace is a demo resident, and a pickup message sends. |
| watching: the agent only shows a match... | Alex's watch puts a cello under Spotted, marked as over the top price. Robin's Deals tab shows nothing until Alex taps "I'm interested", then shows the Interested stage with nothing to say yes to. |
| ready: ask more, offer another price... | In two windows, Alex asks a question and Robin answers. The minus button and typing both change the price and the offer button, with a warning over the top price. Alex offers S$75 (the refresh doesn't wipe it). Robin sees it's below the lowest price, which Alex never sees, and accepts. |
| one button on an item... | An item has a single "I'm interested" button and nothing to fill in. Alex starts straight away though Grace is already interested, and sets the price on the deal. |
| seller: a question left for later... | With two buyers, a rug's size is asked on one card only. One typed answer reaches both. |
| seller: buyers' questions come once... | After "List it", the questions come one at a time on the Sell tab. Robin taps one answer and one "Not sure", the card goes, and Alex's deal asks nothing again. Robin then clears up the unsure one on the item. |
| the confirm link shows an outside agent's person the summary... | Condition and questions show, and that place and time come after the price. Asking a question keeps the page open, and Make offer waits for the seller. Once accepted, the same page sends a message, suggests a place and time, and confirms the seller's change. |
| watches: add one, change its price, stop it | Add a watch, change its top price inline, stop it from the same row. |
| questions: the seller is only asked when the listing doesn't say, and answers in one line | Alex's "get this for me" carries a question the bookcase listing doesn't answer. Robin sees it under Needs you, types one line, and Alex's deal shows the answer. |
| pickup settings: each day keeps its own times, and pick your door or name a public spot | Alex's saved times show exactly as they were. Switching a day on offers nothing until a time is tapped, two quick taps both count, a day goes off in one tap and the last time can't be removed. Meet in public is already on, a typed spot is saved even when the next tap is on a switch, and it's all there after a reload. |
| two windows: price first, then each confirms the place and time... | Alex and Robin agree a price. Each window then shows the suggested place and time, and each confirms. They write to each other in the chat, with an unread count. A change to the day waits for the other one, who agrees in a tap. |
| call it off after the price is agreed... | It asks once more first. Both sides see it end, and the item is back on sale. |
| without a server, the demo page has the same two steps... | The page opened on its own asks for the price, then the place and time. |
| AI off: a price typed in the note... | "S$50", "asking 80 dollars" and "S$1,200" become the price. What the seller paid doesn't. A typed lowest becomes the secret min and never shows in the listing. With AI on (`test/ui-ai.test.js`) the typed price also wins, and the lowest is never sent to the model. |
| bundle, swap and hold: from "Swap or add" under More... | Alex adds Robin's garden table to the chair deal in one tap, and the deal becomes "Garden chair + Garden table". Alex offers a swap, and Robin sees it under Needs you, accepts in one tap, and then waits for Alex. |
| the person menu switches who you are | The avatar opens the menu, picking Alex switches the avatar letter. |
| Agents tab: (now opened from the person menu) a ready-to-paste Claude setup and HTTP snippet for this server... | The Claude (MCP) setup and the curl lines point at this server and use `delegate`. The request box is folded. Registering and sending the Watch example from the page opens a deal where the market's agent has already made the outside agent's first offer. |
| polish: competing offers share one card, best price first, and a long chat shows only the latest message | Tom has offered and Alex is deciding: one card for the item, led by Tom, with Alex in a row. Tapping Alex shows there is nothing to accept yet. Once Alex offers, both prices are in view, the higher one first. A talking deal with three questions shows only the latest message, and the rest fold away. |

## Ended deals say what happened

The agents can reach a price and the deal can still end, most often because a person never said yes. The card used to call every ending "No deal".

| Test | What it checks |
|---|---|
| an agreed deal saved without an end reason still says it was agreed... (market.test.js) | Robin's bike as an older version saved it: agreed at S$35 with Priya, then ended with no reason kept. It now reads "The agents got to S$35, but you didn't say yes within 2 days, so it lapsed." The other old endings (sold to someone else, paused, a person's no, an agent's no, went quiet) are worked out too. |
| a deal that got to a price and then lapsed says so to both people, not "No deal" (ui.test.js) | On a phone, Robin and Alex both see "Ran out of time" with the price and who didn't say yes. |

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
| place and time: suggested only after both said yes... | No message mentions pickup before the price is agreed, and a pickup move is refused as `price_first`. Then the agents suggest Saturday 2pm. The item isn't sold after one confirms, only after both. |
| place and time: with no shared time the buyer picks... | Robin only does weekday evenings. Priya picks one of Robin's times, and Robin still has to confirm it. |
| place and time: either person can suggest any day, time or place... | A date and time outside anyone's settings is fine. Past days, days over two weeks away and silly hours are refused. You can't confirm your own suggestion for the other person, or one that changed since you looked. |
| a change after it's agreed needs the other person's yes... | The old pickup stands, and still reminds, until the other one agrees. "Keep that" goes back to it. |
| a suggested day that goes by moves on... | The date moves to the next week and nobody's yes to the old day counts. |
| the item is held for the buyer who agreed the price... | Other buyers' offers wait with their time paused, the seller can't say yes to two, and they carry on if the first one falls through. |
| if nobody confirms the place and time... | It lapses after 2 days, says who it was waiting for, and the item is back on sale. |
| the two people's chat... | Closed until the price is agreed, open after collection, unread until opened, times and pickup changes shown. No agent message lands in it, outside agents can't write in it, and its words aren't logged. |
| strangers meet in public unless both chose their door... | Robin chose door and Priya never chose, so it's a public place. Unknown slots, an unknown place, an empty slot list and people outside the deal are refused. |
| pickup spot... | The seller's spot is used first, then the buyer's. One saved by someone who then chose their door isn't used, but is kept. Long or messy text is tidied. |
| pickup hours... | Every slot has hours, and the suggested time is inside them. Times outside are refused. |
| weekday daytime... | Ticked by both, it's used. Someone who never ticked anything isn't assumed to be free on a weekday daytime or a weekend evening. |
| agents never mix one day's times with another's... | Robin does weekday evenings and Saturday mornings, Priya weekday mornings and Saturday evenings. Nothing is agreed; Priya is shown Robin's two times. |
| saved before... | Old ticks and a chosen door stay, and no choice becomes public. A saved deal still on price drops its early pickup, and an agreed one keeps its place. |
| an outside agent can suggest a pickup but not confirm one... | Its suggestion waits for both people. `pickup_ok` from it is `person_only`. Its person confirms with the link. |
| questions: the seller's agent answers from the listing... | "Does it come with stabilisers?" is answered by quoting the listing. "Is the frame aluminium?" goes to Robin as `question`, and Robin's answer clears it. |
| questions: an agent never talks about the lowest price... | Asking for the lowest price never gets a number. A question added to "I'm interested" is asked and answered after condition and before price. |

| bundle: "both for S$X" opens one deal for both items... | The old talks close as `bundled` and don't reopen. The asking price (S$45), lowest price (S$32) and Alex's top price (S$40) are sums. Agents haggle within them, and both items sell on two yeses. |
| bundle: only the buyer, only the same seller... | The seller can't bundle, a different seller's item is refused, and an item another buyer is talking about can still be added. |
| hold: the seller's agent agrees a short hold... | Refused until everything is agreed. Then a 2-day hold is agreed by Robin's agent (within Robin's 3 days) with a 10% deposit. A 6-day hold waits for Robin, who says no. No deposit under S$20. |
| swap: the buyer offers their own item plus cash... | No agent decides a swap, and cash offers wait while it's open. Robin's yes agrees the deal at the top-up, and both the desk and Alex's lamp sell. |
| swap: a no hands the turn back... | After `swap_no`, the talks continue with the buyer's turn. |

| no agent says yes for anyone | Older requests with `auto_yes` or `compete` still work, and are ignored. |
| swap: the seller's own Accept swap tap is their yes | Robin accepting a swap counts as Robin's yes. |

`test/ai.test.js` adds: **answering a question** from the listing only. The lowest price is never in the prompt, "don't know" goes to the seller, and an answer naming any price other than the asking price is thrown away.

## Outside agents plugging in (`test/outside.test.js`)

| Test | What it checks |
|---|---|
| delegate (buyer): one watch call... | An outside agent's watch with `delegate: true` gets a likely price within both limits without making a move. The outside agent gets a confirm link, and nobody says yes for its person, to the price or to the pickup. No message gives away the top price. |
| delegate (seller): an outside agent's listing is haggled by the market's agent... | A shop's listing with `delegate: true` is handled by the market's agent and reaches a price at or above its floor, which the shop's side never says. |
| delegate can be switched on later... | Without `delegate`, nobody moves for an outside agent. `PATCH /watches/{id} {delegate: true}` hands its open talks to the market's agent. Residents can't set it (their own agent already haggles). |
| MCP server: an MCP client registers, searches, watches... | `examples/mcp-server.js` answers `initialize` and `tools/list` (7 tools). Watching without a key is a clear tool error. Search, register, watch (delegate on by default), my deals and check events work against the real server, and the ready event carries a full confirm URL. Unknown methods get `-32601`. |
| the example outside agent finds an item and prints a confirm link | `node examples/outside-agent.js "copper kettle" 22` registers, watches with delegate, and prints the confirm link once there's a likely price. |

## Real-life situations (`test/scenarios.test.js` and `server/scenarios.js`)

Each situation in the live simulation's menu is also a test. It starts from the demo neighbourhood, lets the agents talk, makes the people's taps, and checks the outcome:

| Situation | Checks |
|---|---|
| Interested, not committed | Jordan's match sends nothing to Robin. After Jordan's interest the deal is ready with no yes from either. Jordan's offer alone doesn't sell it, and neither does the agreed price; both confirming the place and time does. |
| Three buyers want one bike | Jordan and Robin's two yeses hold the bike. Once they confirm the pickup, Alex's and Priya's deals end as `sold_to_other`. |
| The seller picks the better of two offers | Jordan (higher top price) got to at least as much as Alex. Robin's yes to Jordan wins, and Alex's deal ends. |
| A buyer changes their mind, another is still there | Alex's no thanks ends Alex's deal, and Jordan's is untouched. |
| Too low, then the buyer raises their price | The first talks end as no deal. Raising the top price starts a second chat by itself, because Alex already showed interest. It reaches a price within both limits. |
| A lowball offer that can't work | No deal, and no message names S$60 or S$61. |
| Pickup times don't match | Price first, then `needs_buyer`. Jordan picks a time and Robin confirms it. |
| A question only the seller can answer | The question waits for Robin. Robin's answer clears it. |
| "Both for S$40?" | One bundle deal reaches a price between the summed lowest and top prices. |
| A swap instead of cash | No agent decides. After Robin accepts and Alex says yes, both items are sold. |
| "Can you hold it for 5 days?" | Price, place and time first. 2 days are agreed by the agent. 5 days wait for Robin, with a S$5 deposit. |
| A buyer never makes an offer | After 3 days, Alex's deal has `lapsed`. Robin couldn't accept it before an offer, and Jordan's offer still stands. |
| Nobody bites, the price drops, a watcher pounces | No deal at first. After 4 days the price has dropped and Jordan is told, and decides whether to show interest. |
| A shop's own agent buys from a resident | The outside agent gets to a likely price, and its person confirms the price, then the place and time, with the link. |
| Family only means family only | Robin (family) is told about it. Alex isn't, and never sees it. |
| "Not for me" sticks, even after a price drop | Alex has one deal only, even after the price drops. |

## The live simulation in a browser (`test/ui-live.test.js`)

These run the server at a 1-second pace, with each person in their own browser window.

| Test | What it checks |
|---|---|
| live: three windows watch three buyers' agents haggle... | The three-buyers situation is loaded with three windows (Robin, Alex, Jordan). Robin's window shows an agent replying and new messages arriving without reloading. Jordan makes an offer, Robin accepts, each confirms the place and time in their own window, and Alex's window shows "went with another buyer" under Just ended. |
| live: anyone can join as a new person in their own window | Joining as Morgan switches only that window. Another window stays Robin, and the item Alex has open stays open. |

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

## Fixes from the real-AI end-to-end run (`test/e2e-fixes.test.js`)

On 22 December 2026 the whole app was run with the real model, from both the buyer's and the seller's side. It found seven problems. Each has tests here, using messages the real model sent. No network or real key is needed.

| Problem | What the tests check |
|---|---|
| 1. Swaps with no cash couldn't be finished | Two yeses agree a S$0 swap and sell both items, and no log says "S$0". On a phone, "Offer swap" agrees it in one tap (ui.test.js). |
| 2. Bundle chats talked about one item | Both agents' prompts name every item and the price for all of them. "S$37 for the chair on its own" is never sent. Questions are answered from every item, and the buyer sees each one's condition. |
| 3. Price cuts didn't reach open deals | An accept never settles above the asking price now, whichever side accepts. A cut once ready lowers the likely price, keeps the buyer's yes and asks the seller again. It works for one item of a bundle too. An AI agent can't quote the old, higher price. |
| 4. Agents hinted at secret limits | "S$59 is the most Kim could consider" and a dozen more like it are refused. "That's our best offer" and "floor lamp" are fine. A refused AI message gets one more try, then the scripted agent steps in. |
| 5. Close deals got lost | Scripted agents always meet when the top price is S$2 above the lowest. An AI agent must take a final offer that's within its limit, and an offer with nowhere left to go is marked final. A lowball still never learns how low the seller goes. |
| 6. Agents invented details | Praise that isn't in the listing or the seller's answers is refused. The listing writer can't say something works unless the seller did, and a bike with broken brakes must say to fix them first, with no suggested rider. |
| 7. Cut-off condition text, and a question that wasn't answered | A long condition is cut at a natural break. "Which leg is cracked?" goes to the seller when the listing only says one is. |

The wording checks (4 and 6) are lists of phrases, so a new way of hinting or praising could still get through. Rerun with a real key after changing a prompt.

## Fixes from the second real-AI run (`test/real-ai.test.js` and `test/ui-real-ai.test.js`)

On 23 December 2026 the seller and buyer sides were tried again with the real model: photos, short notes, price talks, awkward answers. Each problem found has tests here, using what the real sellers' notes and the real model said. The failed cases were then repeated with the real model.

| Problem | What the tests check |
|---|---|
| 1. A seller admitted a problem and the buyer wasn't warned | "It was in a small bump last year but looks fine" counts as bad, whatever comes after the "but". A yes to "Has it ever been in a crash?" is bad too. When the word lists find nothing, the AI reads the answer again and must quote the seller's own words, so "all good, we used it every weekend" isn't a false alarm. The buyer is warned and their offer is taken back. On a phone, the warning is the first thing on the deal. |
| 2. Agents made things up | The listing writer can't say something works, is complete or has a readable label unless the seller said so, and gives no reason for selling or history of its own. It can't mention a photo that isn't there. Only the sentence at fault is dropped, not the whole listing. |
| 3. Things that can't be sold | Vapes, tobacco, alcohol, medicine, drugs, weapons, copies, swollen batteries and car seats or helmets that were in a crash are refused with the reason, with AI on or off, on a new listing and on an edit. A medicine cabinet, a nerf gun, a "good copy" of a book and a never-crashed car seat go through. On a phone, the seller reads why, and an answer that rules the item out switches "List it" off. |
| 4. Electronics priced too high | Common phones and consoles have a used price range in `server/prices.js`, given to the AI, and the asking price is capped a little above it. |
| 5. Wrong answers and matches | "Is the rear brake ok?" isn't answered with the line about the front brake. "Office chair" doesn't match a baby car seat. "ps5" stays in a search. "Meet at Bishan MRT, weekday evenings" sets the place and the times. Answer buttons aren't cut mid-phrase. |
| 6. "Couldn't reach the AI" on some photos | Broken JSON or a missing price gets one more try. If the AI answered but couldn't make a listing, the seller is asked for a few words instead. The connection is only blamed when it failed. |

The app gives sellers buttons for these questions, so answers in a seller's own words come from outside agents. The phone journeys send them that way. The price ranges were looked up in December 2026 and will go out of date.

## Listings from a phone photo (`test/photo.test.js` and `test/ui-photo.test.js`)

On 23 December 2026 a real phone photo of a mug was listed. The agent took its wide rim for a lid, and the good questions it asked (a lid? any chips?) were swapped for a general "Is it sturdy?" once it was listed.

| Test | What it checks |
|---|---|
| no guessed parts | If the agent asks whether there is a lid, the title and description can't say there is one. It writes again, and if it still does, only that part is taken out. The question stays. A lid the seller mentioned is left alone. |
| one answer at a time | Answering one question, or picking a condition, doesn't let the rewritten listing guess the others. |
| no "please check the photos" | A guess dressed up as advice to buyers is written again. The app adds "Not sure", so the agent can't offer its own. |
| the agent's own questions are kept | Listing without answering keeps them, with all their answers (up to four). The general list only fills in what they don't cover, and safety questions (a crash, brakes) are always asked first. |
| answers reach buyers | The buyer's agent asks the same questions, not others like them. "No lid" is shown as a fact. "Small chip" is a warning and takes back an offer made before it. |
| nothing is lost | An answer tapped just before "List it", or beside the seller's own words, goes with the listing. |
| edits and junk | "No lid" added to the description settles that question. Questions about money, with links or with one answer are dropped. |
| on a phone | A seller lists from a photo without answering, gets the same two questions, and a buyer then reads the answers on the item. |

With the real model, the mug photo was written up 8 times in a row, plus 8 rewrites after picking a condition: no lid was claimed, and the lid was asked about every time.

## Alerts (`test/alerts.test.js`, `test/telegram.test.js`, `test/ui-alerts.test.js`)

The Telegram tests talk to a stand-in on this computer (`test/fake-telegram.js`) with a made-up token. They never reach Telegram.

| Test | What it checks |
|---|---|
| ready / their move / losing to another buyer | Spotting and haggling send nothing. At a likely price only the buyer hears; the seller hears once there's an offer. Offers, yeses and passes reach only the other person. A buyer hears an item went elsewhere only if they had made an offer. |
| questions, swaps, holds and messages | Nothing is sent when the agent knew the answer, or when it was answered first. The words typed are never in the alert. |
| about to lapse | One nudge a day before, only to whoever still has to decide. A server that slept for five days nudges, then waits a full day before lapsing the deal. |
| pickup | "Saturday morning" gets the right date, including when agreed that same day, after skipped days, and when a hold moves it. Both are reminded once, from 8am Singapore time, and not after it's collected. |
| pickup, weekday daytime | A weekday morning agreed on Friday evening is Monday, and the reminder names 10am and the spot. |
| changing the time | The other person is asked, even in a slot they ticked, and the one who asked hears the answer. The old pickup stands until then. |
| bundling | Alerts wait two minutes and go out together, with one line per decision. |
| every situation: the only money an alert names is the price on the table | All 16 situations are played, and every alert is read for a stray price. |
| titles and names | A title can't put a link or extra lines in an alert. |
| Telegram: connect, send, bundle, retry, stop | The link works once, for one person. Groups are ignored. Failed sends are retried, and Telegram's own wait is respected. A blocked bot disconnects. Reset keeps the connection. |
| Telegram: links open where you use the app | Each person's alerts link to the address of this computer they last opened the app on. A forged `Host`, `X-Forwarded-Host` or `Origin`, or an address in the body, never gets into an alert. Opening it on the computer itself changes nothing. An address the computer no longer has falls back to Wi-Fi, and `MARKET_URL` wins over everything. |
| Telegram: secrets | The token, chat ids and connect codes aren't in the log, the app's data or the health page, even when Telegram can't be reached. Another project's `TELEGRAM_BOT_TOKEN` is ignored; only `CORNER_MARKET_TELEGRAM_BOT_TOKEN` counts. |
| on a phone: buyer and seller | Both connect, follow alert links to the right deal, offer, accept on the last day, message and collect. The tab count and page title match and return to nothing. A second journey covers a question and a pass. |

Not covered: the real Telegram. Sending through a real bot, the Start button opening from Safari, and whether Telegram makes a home Wi-Fi address tappable all need a real token and an iPhone.

## The empty Deals screen (`test/ui.test.js`)

| Test | What it checks |
|---|---|
| on a phone: a quiet Deals screen is compact... | With nothing to decide, the heading, small agent, button and latest past deal sit together above the tab bar, with no big gap. The old "Nothing to decide" line is gone. "Watching 3 things for you" counts only watches still running. Find something opens Around. Older deals are one tap away. Checked at 390 and 320 px wide. |
| on a phone: the menu is the page's own colour... | On Around, Sell, Deals and the outside-agents page, light and dark, the bottom menu has the page's colour, no dividing line, and a fade above it. Around, Sell and Deals keep their colour all the way down. Only the current tab has a rounded pill, and it stands out from the menu. Checking a listing is a plain page with a plain menu. The last row on Around scrolls clear of the fade. |
| on a phone: the top edge is one fixed strip in the page's colour... | iPhone Safari colours the area behind the clock and address bar from the fixed element at the top. Switching between every tab, scrolled or not, light and dark, that is always the same strip in the current page's colour. While checking a listing it takes the picture's colour. It doesn't cover the buttons. Safari itself still needs a look on a real iPhone. |
| on a phone: the Sell box grows with the words... | One line, two lines and a tapped example all show in full with equal space above and below. The box shrinks back when emptied, and stops growing at 160 px. |

`test/ui-tap.js` taps something the way a person does: it opens "Other options" or a one-line fold first when that's where it is.

## When a deal doesn't go to plan (`test/calloff.test.js`, `test/ui-calloff.test.js`)

| Test | What it checks |
|---|---|
| the seller or the buyer calls it off | The item goes back on sale, the other person is told, and that buyer isn't offered it again. Calling off twice is refused. |
| a buyer who lost out | Hears about the item again once the sale is called off. |
| a swap, and a collected deal | Both swapped items go back on sale. After it's collected, nothing can be called off. |
| two hours after the pickup time | Both people are asked once. A new time stops the question, and it's asked again if that passes too. |
| a server that slept past the pickup | Asks what happened instead of sending "Pickup today". |
| a counter-offer | Both numbers are known to both people, and nothing is agreed until the other accepts. |
| "cancel the bookcase deal" to your agent | It says only you can, with a link. It doesn't stop a search instead. |
| confirm page (`test/server.test.js`) | An outside agent's person sees "Accept" on a counter-offer and can call off an agreed deal. |
| phone: a counter-offer | One line says who wants what ("Robin wants S$45", "You offered S$40"), with no stage bar and no price control until you tap "Other options", then "Another price", which starts halfway. "Accept" only when that's what the tap does. "Offer sent." goes once the answer is in. |
| phone: only what's needed | A price to answer shows the price, a caution line and Accept. "Other options" opens another price, Ask and Pass, and "3 unanswered by Robin, no photo" opens to the details. |
| phone: warnings | A fault in the listing and a price over your limit are never folded away. |
| phone: one thing first | Every deal card shows what's happening and the one thing to do. The rest is behind "Other options" or "More", which start closed at each stage. A question for you and the chat with the other person stay in view. Your own item sums up what only you see in one line, and buyers never see it. |
| phone: call it off | Two taps, with the second clear of the bottom menu. The item is back on Sell. |
| phone: after the pickup time | "Collected" days early asks first. Later both see "Did the pickup happen?", and a new time or "Yes, all done" settles it. |
| phone: going back | Closes the item, menu or chat with the other person and stays on the same tab. From your agent's page it returns to the tab you came from. With nothing open, it leaves as before. |

Needs a check on a real iPhone: the swipe from the edge.

## Starting out, unfinished listings and several buyers (`test/circle.test.js`, `test/ui-start.test.js`)

| Test | What it checks |
|---|---|
| adding someone opens your things to them... | One way only. Calling Mum family shows her your family-only things, never hers to you, and she isn't told. |
| a friend sees friends' things but not family-only ones | Changing Friend to Family replaces the first choice. |
| taking someone off ends their talks... | Only on things they can no longer see. |
| changing someone you both know... | In the demo, Robin and Mum are each other's family. Robin taking Mum off leaves Mum's side as it was. |
| only residents, never yourself... | Outside agents can't be added or add anyone. Unknown people and levels are refused. |
| the welcome is for someone new... | It goes once they've met their agent, or after a first listing or watch. Demo people never get it. |
| someone new adds family... (phone) | "Family only" warns that nobody will see it yet. After adding Mum it says "Only Mum will see it", and that's true for Mum, Tom and Alex. A second tap takes her off again. |
| an unfinished listing survives a refresh... (phone) | A half-typed note does. So do two photos, the typed title, min, condition and who sees it, and all of it is what gets listed. Once listed it isn't offered again. |
| "Start again" clears it... (phone) | Two people sharing a phone each get their own draft back, and never see the other's. |
| four buyers on one item are one card... (phone) | The best offer leads, another offer is always in view, and the ones still deciding fold into one line. The buyer you tapped stays through the refresh, and accepting takes that one. The badge counts cards. An alert opens the right buyer. |

## Talking to your own agent (`test/chat.test.js`, `test/ui-chat.test.js`)

No network or real key is needed: the AI tests use a fake model.

| Test | What it checks |
|---|---|
| top price, looking for something, selling, pickup times | Plain sentences change the right thing through the same market rules as the buttons. "S$5 less" and "10%" work. Each change says from what to what. |
| undo | Puts a change back once, only for the person who made it, and not if it has changed again since. |
| which one? | Two possible items get a question with a button for each. An item it doesn't know changes nothing. |
| questions and "don't" | "Should I go up to S$40?" and "don't go up to 40" change nothing. |
| "what's happening with the bookcase?" | Both sides get an answer, with no secret price from the other side. |
| never commits its person | "Accept it", "buy it", "offer 41" and "pass" only open the deal. Both yeses stay empty. |
| pausing with a price on the table | Asks first, because it would end the deal. |
| asking the other side | The question is sent, unless it gives away your own limit. It never goes to a different deal. |
| private | Not in anyone else's view, closed to outside agents, and no words or amounts in the log. |
| someone new gets a question, not a menu | The agent says hello and asks what they're after, once. No buttons. Demo people don't get it. |
| the other questions come one at a time | Pickup times, then family and friends, each only after something is done. "Nobody" is fine, and what they've said already isn't asked. |
| selling | "I want to sell my kids bike, S$60" hands over just those words to be written up. Nothing is listed by the chat. Banned things are refused, and something that's up already is never listed twice without asking. |
| selling from a photo | With AI off it asks what it is. Once the person lists it, the chat says so. |
| friends and family | "Mum is family and Tom's a friend" adds both, with Undo. An unknown name, or two people called Tom, changes nothing. Taking someone off never ends a deal. |
| how-to questions, unknown questions | A short answer, or "I don't know that one", instead of the whole status. "Remove the bookcase" pauses it. |
| two buyers on one item | Each button names the buyer. |
| AI: a price and a name must be typed | A price or a neighbour the person never mentioned is dropped. |
| AI guards | An amount nobody typed is never used. Another person's item can't be changed. A reply claiming an action is dropped. Text in listings only reaches the step that can't change anything. If the AI fails, the rules take over. |
| on a phone: buyer and seller | Alex finds, raises, undoes, asks and fills in an offer by chat, then taps to send it. Robin asks, sets Saturdays, is warned before pausing, and accepts on the deal. |
| on a phone: someone new | Lands on the agent's page. By talking, Mei finds a desk, sets evenings, adds Mum, and sells a bench from a photo. The draft survives a refresh, and only "List it" lists it. |
| on a phone: the page | The welcome shows once, and everyone else starts on Around. Every page has the way in. With the keyboard up the menu makes way and the box sits just above it. |
| on a phone: a photo in the chat, AI on (`test/ui-ai.test.js`) | Written up at once. If the AI can't tell what it is, the agent asks, and the words go along with the same photo. |
| on a phone: a listing already started | The chat asks before replacing it. |
| on a phone: kept, private, small | The chat survives a reload, belongs to one person, means the deal it was opened from, and fits 320 px. An unsent message goes back in the box. |

Needs a live check on a Mac with a real key: how well the real model reads messages. On a real iPhone: that the box stays above the keyboard.

## Not covered yet (overnight additions)

- Live AI behaviour (photo recognition, question answers and haggling with a real model) can only be checked on a Mac with a real key. This container can't reach OpenRouter.
- A missed pickup is asked about once, and nobody is marked as unreliable. A deposit is recorded as an agreed term only, and no money moves.
- Several people in one browser window, and real logins: each window is one person, picked in the menu.
