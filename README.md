# Chieftain

A real-time, four-player partnership trick-taking card game from the Canadian prairies, played in the browser.

Create a table, share its six-character **table ID** (or the invite link `/t/<ID>`), and up to four friends sit down. Empty seats can be filled with computer players.

## Run it

```bash
npm install
npm start          # http://localhost:3000
npm test           # rules engine tests + 200 simulated full games
```

Environment variables: `PORT` (default 3000), `BOT_DELAY` ms between computer moves (default 700), `TRICK_PAUSE` ms a finished trick stays on the table (default 1400).

It's one Node process (plain `http` + [`ws`](https://github.com/websockets/ws)) serving the static client in `public/` and a WebSocket at `/ws`. Tables live in memory, so a restart clears them. Any host that runs a long-lived Node process and supports WebSockets works.

## Deploy on Render

`render.yaml` is a Render Blueprint for a free web service.

1. Sign in at [render.com](https://render.com) with GitHub.
2. **New → Blueprint**, pick this repository, and apply. Render runs `npm ci`, starts `npm start`, and checks `/healthz`.
3. Open the `onrender.com` URL it gives you. Pushes to the default branch redeploy automatically.

On the free plan the service sleeps after about 15 minutes with no traffic and takes up to a minute to wake on the next visit. Tables live in memory, so a sleep or redeploy clears any game in progress.

## Rules

- **Deck:** 32 cards. A K Q J 10 9 8 7 in clubs and diamonds; hearts swap the 7 for the **5♥ (+5)**; spades swap the 7 for the **3♠ (−3)**.
- **Teams:** partners sit opposite. Eight cards each.
- **Bidding:** one round, starting left of the dealer. Bids are 7 to 12; No Trump outranks a trump bid of the same number. The dealer bids last and may take the contract by matching the high bid.
- **Play:** the high bidder names trump (unless No Trump) and leads. Follow suit if you can. Highest trump wins, otherwise highest card of the suit led.
- **Points:** 1 per trick, +5 for the trick with the 5♥, −3 for the trick with the 3♠ (10 per hand).
- **Scoring:** bidders who make it score what they took; otherwise they lose the bid. No Trump doubles the bidding team's result either way. Defenders score what they took.
- **Game:** first team to 52. A team at 45 or more only scores while it holds the bid. If both teams cross 52 on the same hand, the bidding team wins.

### House-rule choices

Regional play varies, so these were picked and are easy to change in `server/engine.js`:

| Choice | Setting |
|---|---|
| Minimum bid | 7 (`MIN_BID`) |
| All four pass | Hand is thrown in, deal moves left |
| Dealer privilege | Dealer may match the high bid |
| No Trump | Doubles the bidding team's score, made or set |
| Defensive cap | 45 (`DEFENSE_CAP`) |
| Target | 52 (`WIN_SCORE`) |

## Layout

```
server/engine.js   rules: deal, bidding, trick play, scoring (pure functions)
server/bot.js      heuristic computer player
server/index.js    HTTP + WebSocket server, tables, seats, reconnects
public/            browser client (no build step)
test/              node:test suite
```
