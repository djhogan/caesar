'use strict';
// A simple heuristic computer player, used to fill empty seats.
const E = require('./engine');

function estimate(hand, suit) {
  let est = 0;
  for (const c of hand) {
    const s = E.suitOf(c);
    const r = E.rankOf(c);
    if (suit !== 'NT' && s === suit) est += r === 'A' || r === 'K' ? 1.2 : 0.8;
    else if (r === 'A') est += 1;
    else if (r === 'K') est += suit === 'NT' ? 0.4 : 0.5;
  }
  if (hand.includes('5H')) est += suit === 'H' ? 3 : 1.5;
  if (hand.includes('3S')) est -= 1;
  return est + 1.5; // partner usually helps a little
}

function bestContract(hand) {
  let best = { suit: 'S', est: -1 };
  for (const s of [...E.SUITS, 'NT']) {
    let est = estimate(hand, s);
    if (s === 'NT') est -= 1.5; // be cautious: NT doubles the risk
    if (est > best.est) best = { suit: s, est };
  }
  return best;
}

function chooseBid(g, seat) {
  const legal = E.legalBids(g, seat);
  if (!legal.length) return null;
  const { suit, est } = bestContract(g.hands[seat]);
  const target = Math.min(E.MAX_BID, Math.floor(est));
  const partnerHigh = g.highBid && E.teamOf(g.highBid.seat) === E.teamOf(seat);
  if (partnerHigh && target < g.highBid.amount + 2) return null; // don't overbid partner lightly
  const nt = suit === 'NT';
  const pick = legal.find((b) => b.noTrump === nt && b.amount <= target);
  return pick || null;
}

function chooseTrump(g, seat) {
  const hand = g.hands[seat];
  let best = 'S';
  let bestEst = -Infinity;
  for (const s of E.SUITS) {
    const e = estimate(hand, s);
    if (e > bestEst) { bestEst = e; best = s; }
  }
  return best;
}

const low = (cards) => cards.slice().sort((a, b) => E.rankValue(a) - E.rankValue(b))[0];
const high = (cards) => cards.slice().sort((a, b) => E.rankValue(b) - E.rankValue(a))[0];

function chooseCard(g, seat) {
  const legal = E.legalCards(g, seat);
  if (legal.length === 1) return legal[0];
  const trump = g.trump;
  const team = E.teamOf(seat);

  if (g.trick.length === 0) {
    // Lead an ace if we have one, otherwise a low card (never the 3♠ if avoidable).
    const aces = legal.filter((c) => E.rankOf(c) === 'A' && c !== '3S');
    if (aces.length) return aces[0];
    const safe = legal.filter((c) => c !== '3S' && c !== '5H');
    return low(safe.length ? safe : legal);
  }

  const current = E.trickWinner(g.trick, trump);
  const partnerWinning = E.teamOf(current) === team;
  const winners = legal.filter((c) =>
    E.teamOf(E.trickWinner([...g.trick, { seat, card: c }], trump)) === team &&
    E.trickWinner([...g.trick, { seat, card: c }], trump) === seat);
  const lastToPlay = g.trick.length === 3;

  if (partnerWinning && (lastToPlay || g.trick.length === 2)) {
    if (legal.includes('5H')) return '5H';
    const safe = legal.filter((c) => c !== '3S');
    return low(safe.length ? safe : legal);
  }
  if (winners.length) {
    // Win cheaply. Grab the 5♥ when it's on the table.
    const w = winners.filter((c) => c !== '3S' && c !== '5H');
    return low(w.length ? w : winners);
  }
  // Can't win: dump the 3♠ on the opponents, otherwise shed a low card.
  if (!partnerWinning && legal.includes('3S')) return '3S';
  const safe = legal.filter((c) => c !== '5H' && c !== '3S');
  return low(safe.length ? safe : legal);
}

module.exports = { chooseBid, chooseTrump, chooseCard, high };
