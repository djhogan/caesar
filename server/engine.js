'use strict';
// Chieftain rules engine. Pure state + functions, no I/O.
//
// Seats 0..3 sit clockwise. Seats 0 & 2 are Team 0, seats 1 & 3 are Team 1.
// Cards are strings like "AH", "10S", "5H", "3S".

const SUITS = ['C', 'D', 'H', 'S'];
const RANK_ORDER = ['A', 'K', 'Q', 'J', '10', '9', '8', '7', '5', '3']; // high -> low
const MIN_BID = 7;
const MAX_BID = 12;
const WIN_SCORE = 52;
const DEFENSE_CAP = 45; // a team at or above this can only score while bidding

function buildDeck() {
  const deck = [];
  for (const s of SUITS) {
    for (const r of ['A', 'K', 'Q', 'J', '10', '9', '8', '7']) {
      // The 7♥ is replaced by the 5♥, and the 7♠ by the 3♠.
      if (s === 'H' && r === '7') deck.push('5H');
      else if (s === 'S' && r === '7') deck.push('3S');
      else deck.push(r + s);
    }
  }
  return deck;
}

const suitOf = (c) => c.slice(-1);
const rankOf = (c) => c.slice(0, -1);
const rankValue = (c) => RANK_ORDER.length - RANK_ORDER.indexOf(rankOf(c));
const teamOf = (seat) => seat % 2;

function shuffle(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function sortHand(hand) {
  const order = ['S', 'H', 'C', 'D'];
  return hand.slice().sort((a, b) =>
    order.indexOf(suitOf(a)) - order.indexOf(suitOf(b)) || rankValue(b) - rankValue(a));
}

// A bid is { amount, noTrump } or null for pass.
function bidRank(bid) {
  return bid ? bid.amount * 2 + (bid.noTrump ? 1 : 0) : 0;
}

function newGame(rng = Math.random) {
  const g = {
    phase: 'bidding', // bidding | trump | playing | handover | gameover
    scores: [0, 0],
    dealer: Math.floor(rng() * 4),
    handNumber: 0,
    history: [], // per-hand summaries
    winner: null,
  };
  startHand(g, rng);
  return g;
}

function startHand(g, rng = Math.random) {
  g.handNumber += 1;
  const deck = shuffle(buildDeck(), rng);
  g.hands = [0, 1, 2, 3].map((i) => sortHand(deck.slice(i * 8, i * 8 + 8)));
  g.phase = 'bidding';
  g.bids = [null, null, null, null]; // null = not yet, 'pass', or { amount, noTrump }
  g.turn = (g.dealer + 1) % 4;
  g.highBid = null; // { seat, amount, noTrump }
  g.trump = null; // suit letter or 'NT'
  g.trick = []; // [{ seat, card }]
  g.lastTrick = null;
  g.tricksWon = [[], []]; // per team, arrays of tricks (card arrays)
  g.handPoints = [0, 0];
  g.lastHand = null;
}

function legalBids(g, seat) {
  if (g.phase !== 'bidding' || g.turn !== seat) return [];
  const isDealer = seat === g.dealer;
  const high = bidRank(g.highBid);
  const out = [];
  for (let a = MIN_BID; a <= MAX_BID; a++) {
    for (const nt of [false, true]) {
      const r = bidRank({ amount: a, noTrump: nt });
      // Dealer's privilege: the dealer may take the contract at the current high bid.
      if (r > high || (isDealer && high > 0 && r === high)) out.push({ amount: a, noTrump: nt });
    }
  }
  return out;
}

function placeBid(g, seat, bid) {
  if (g.phase !== 'bidding') throw new Error('Not bidding now');
  if (g.turn !== seat) throw new Error('Not your turn');
  if (bid) {
    const ok = legalBids(g, seat).some((b) => b.amount === bid.amount && b.noTrump === !!bid.noTrump);
    if (!ok) throw new Error('That bid is too low');
    g.highBid = { seat, amount: bid.amount, noTrump: !!bid.noTrump };
    g.bids[seat] = { amount: bid.amount, noTrump: !!bid.noTrump };
  } else {
    g.bids[seat] = 'pass';
  }
  if (seat === g.dealer) {
    // Bidding is over.
    if (!g.highBid) {
      // Everyone passed: throw the hand in and pass the deal.
      g.history.push({ hand: g.handNumber, thrownIn: true });
      g.dealer = (g.dealer + 1) % 4;
      startHand(g);
      g.lastHand = { thrownIn: true };
      return { thrownIn: true };
    }
    g.turn = g.highBid.seat;
    if (g.highBid.noTrump) {
      g.trump = 'NT';
      g.phase = 'playing';
    } else {
      g.phase = 'trump';
    }
  } else {
    g.turn = (seat + 1) % 4;
  }
  return {};
}

function chooseTrump(g, seat, suit) {
  if (g.phase !== 'trump') throw new Error('Not choosing trump now');
  if (seat !== g.highBid.seat) throw new Error('Only the bidder names trump');
  if (!SUITS.includes(suit)) throw new Error('Bad suit');
  g.trump = suit;
  g.phase = 'playing';
  g.turn = seat; // bidder leads
}

function legalCards(g, seat) {
  if (g.phase !== 'playing' || g.turn !== seat) return [];
  const hand = g.hands[seat];
  if (g.trick.length === 0) return hand.slice();
  const led = suitOf(g.trick[0].card);
  const follow = hand.filter((c) => suitOf(c) === led);
  return follow.length ? follow : hand.slice();
}

function trickWinner(trick, trump) {
  let best = trick[0];
  for (const p of trick.slice(1)) {
    const ps = suitOf(p.card);
    const bs = suitOf(best.card);
    if (trump !== 'NT' && ps === trump && bs !== trump) best = p;
    else if (ps === bs && rankValue(p.card) > rankValue(best.card)) best = p;
  }
  return best.seat;
}

function trickPoints(cards) {
  let pts = 1;
  if (cards.includes('5H')) pts += 5;
  if (cards.includes('3S')) pts -= 3;
  return pts;
}

function playCard(g, seat, card) {
  if (g.phase !== 'playing') throw new Error('Not playing now');
  if (g.turn !== seat) throw new Error('Not your turn');
  if (!legalCards(g, seat).includes(card)) throw new Error('You must follow suit');
  g.hands[seat] = g.hands[seat].filter((c) => c !== card);
  g.trick.push({ seat, card });
  if (g.trick.length < 4) {
    g.turn = (seat + 1) % 4;
    return {};
  }
  const winner = trickWinner(g.trick, g.trump);
  const cards = g.trick.map((p) => p.card);
  g.tricksWon[teamOf(winner)].push(cards);
  g.handPoints[teamOf(winner)] += trickPoints(cards);
  g.lastTrick = { plays: g.trick, winner };
  g.trick = [];
  g.turn = winner;
  if (g.hands.every((h) => h.length === 0)) scoreHand(g);
  return { trickWinner: winner };
}

function scoreHand(g) {
  const bidTeam = teamOf(g.highBid.seat);
  const defTeam = 1 - bidTeam;
  const mult = g.highBid.noTrump ? 2 : 1;
  const made = g.handPoints[bidTeam] >= g.highBid.amount;
  const delta = [0, 0];
  delta[bidTeam] = made ? g.handPoints[bidTeam] * mult : -g.highBid.amount * mult;
  // Defenders score what they took, unless they're already at the cap.
  delta[defTeam] = g.scores[defTeam] >= DEFENSE_CAP ? 0 : g.handPoints[defTeam];
  const defenseCapped = g.scores[defTeam] >= DEFENSE_CAP;
  g.scores[0] += delta[0];
  g.scores[1] += delta[1];
  const summary = {
    hand: g.handNumber,
    bid: g.highBid,
    trump: g.trump,
    points: g.handPoints.slice(),
    made,
    delta,
    defenseCapped,
    scores: g.scores.slice(),
  };
  g.history.push(summary);
  g.lastHand = summary;
  // Game end: bidding team reaching the target goes out first.
  if (g.scores[bidTeam] >= WIN_SCORE) g.winner = bidTeam;
  else if (g.scores[defTeam] >= WIN_SCORE) g.winner = defTeam;
  g.phase = g.winner === null ? 'handover' : 'gameover';
  g.turn = null;
}

function nextHand(g, rng = Math.random) {
  if (g.phase !== 'handover') throw new Error('Hand not finished');
  g.dealer = (g.dealer + 1) % 4;
  startHand(g, rng);
}

// What a given seat is allowed to see.
function viewFor(g, seat) {
  return {
    phase: g.phase,
    scores: g.scores,
    dealer: g.dealer,
    handNumber: g.handNumber,
    turn: g.turn,
    bids: g.bids,
    highBid: g.highBid,
    trump: g.trump,
    trick: g.trick,
    lastTrick: g.lastTrick,
    handPoints: g.handPoints,
    tricksTaken: [g.tricksWon[0].length, g.tricksWon[1].length],
    handCounts: g.hands.map((h) => h.length),
    hand: seat >= 0 ? g.hands[seat] : [],
    legalCards: seat >= 0 ? legalCards(g, seat) : [],
    legalBids: seat >= 0 ? legalBids(g, seat) : [],
    lastHand: g.lastHand,
    history: g.history,
    winner: g.winner,
  };
}

module.exports = {
  SUITS, MIN_BID, MAX_BID, WIN_SCORE, DEFENSE_CAP,
  buildDeck, shuffle, sortHand, suitOf, rankOf, rankValue, teamOf, bidRank,
  newGame, startHand, legalBids, placeBid, chooseTrump, legalCards, playCard,
  trickWinner, trickPoints, scoreHand, nextHand, viewFor,
};
