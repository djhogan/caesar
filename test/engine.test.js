'use strict';
const test = require('node:test');
const assert = require('node:assert');
const E = require('../server/engine');
const Bot = require('../server/bot');

test('deck has 32 unique cards with the 5H and 3S', () => {
  const d = E.buildDeck();
  assert.strictEqual(d.length, 32);
  assert.strictEqual(new Set(d).size, 32);
  assert.ok(d.includes('5H') && d.includes('3S'));
  assert.ok(!d.includes('7H') && !d.includes('7S'));
});

test('trick winner: trump beats led suit, off-suit loses', () => {
  const t = [{ seat: 0, card: 'KH' }, { seat: 1, card: '7C' }, { seat: 2, card: 'AH' }, { seat: 3, card: 'AD' }];
  assert.strictEqual(E.trickWinner(t, 'S'), 2);
  assert.strictEqual(E.trickWinner(t, 'C'), 1);
  assert.strictEqual(E.trickWinner(t, 'NT'), 2);
  assert.strictEqual(E.trickWinner([{ seat: 0, card: '5H' }, { seat: 1, card: '8H' }, { seat: 2, card: 'AS' }, { seat: 3, card: '3S' }], 'NT'), 1);
});

test('trick points', () => {
  assert.strictEqual(E.trickPoints(['5H', 'AH', 'KH', 'QH']), 6);
  assert.strictEqual(E.trickPoints(['3S', 'AS', 'KS', 'QS']), -2);
  assert.strictEqual(E.trickPoints(['3S', '5H', 'KS', 'QS']), 3);
});

test('bidding: must raise, NT beats same number, dealer may take', () => {
  const g = E.newGame(() => 0); // dealer 0
  assert.strictEqual(g.dealer, 0);
  assert.strictEqual(g.turn, 1);
  E.placeBid(g, 1, { amount: 8, noTrump: false });
  assert.throws(() => E.placeBid(g, 2, { amount: 8, noTrump: false }));
  E.placeBid(g, 2, { amount: 8, noTrump: true });
  E.placeBid(g, 3, null);
  // Dealer matches 8 NT
  assert.ok(E.legalBids(g, 0).some((b) => b.amount === 8 && b.noTrump));
  E.placeBid(g, 0, { amount: 8, noTrump: true });
  assert.strictEqual(g.highBid.seat, 0);
  assert.strictEqual(g.phase, 'playing');
  assert.strictEqual(g.trump, 'NT');
  assert.strictEqual(g.turn, 0);
});

test('all pass throws the hand in and moves the deal', () => {
  const g = E.newGame(() => 0);
  for (const s of [1, 2, 3, 0]) E.placeBid(g, s, null);
  assert.strictEqual(g.dealer, 1);
  assert.strictEqual(g.phase, 'bidding');
  assert.strictEqual(g.handNumber, 2);
  assert.strictEqual(g.turn, 2);
});

test('must follow suit', () => {
  const g = E.newGame();
  g.hands = [['AH', 'KS'], ['QH', 'JC'], ['7C', '8C'], ['9D', '10D']];
  g.phase = 'playing'; g.trump = 'S'; g.turn = 0; g.highBid = { seat: 0, amount: 7, noTrump: false };
  E.playCard(g, 0, 'AH');
  assert.throws(() => E.playCard(g, 1, 'JC'), /follow suit/);
  assert.deepStrictEqual(E.legalCards(g, 1), ['QH']);
});

function scoreWith(points, bid, scores = [0, 0]) {
  const g = E.newGame();
  g.highBid = bid; g.trump = bid.noTrump ? 'NT' : 'H'; g.handPoints = points; g.scores = scores.slice();
  E.scoreHand(g);
  return g;
}

test('scoring: made, set, no trump doubled, 45 cap, win', () => {
  assert.deepStrictEqual(scoreWith([8, 2], { seat: 0, amount: 7 }).scores, [8, 2]);
  assert.deepStrictEqual(scoreWith([6, 4], { seat: 0, amount: 7 }).scores, [-7, 4]);
  assert.deepStrictEqual(scoreWith([8, 2], { seat: 1, amount: 7, noTrump: true }).scores, [8, -14]);
  assert.deepStrictEqual(scoreWith([2, 8], { seat: 1, amount: 9, noTrump: true }).scores, [2, -18]);
  assert.deepStrictEqual(scoreWith([3, 7], { seat: 1, amount: 7 }, [46, 10]).scores, [46, 17]);
  const g = scoreWith([4, 6], { seat: 0, amount: 7 }, [50, 47]);
  assert.strictEqual(g.winner, null); // team 1 is defending at 47 -> 0
  const w = scoreWith([7, 3], { seat: 0, amount: 7 }, [45, 50]);
  assert.strictEqual(w.winner, 0);
  assert.strictEqual(w.phase, 'gameover');
});

test('bots can play many full games to completion', () => {
  for (let n = 0; n < 200; n++) {
    const g = E.newGame();
    let guard = 0;
    while (g.phase !== 'gameover' && guard++ < 5000) {
      const s = g.turn;
      if (g.phase === 'bidding') E.placeBid(g, s, Bot.chooseBid(g, s));
      else if (g.phase === 'trump') E.chooseTrump(g, s, Bot.chooseTrump(g, s));
      else if (g.phase === 'playing') E.playCard(g, s, Bot.chooseCard(g, s));
      else if (g.phase === 'handover') {
        const h = g.lastHand;
        assert.strictEqual(h.points[0] + h.points[1], 10);
        E.nextHand(g);
      }
    }
    assert.strictEqual(g.phase, 'gameover', 'game finished');
    assert.ok(g.scores[g.winner] >= 52);
  }
});
