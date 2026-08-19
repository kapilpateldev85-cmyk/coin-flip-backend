import { resolvePayouts, splitPot } from '../../src/modules/game/payout.service.js';

const bet = (id, choice, stakeCents = 1000) => ({ _id: id, choice, stakeCents });

// Five seats, $10 each, $50 pot — the shape the game actually plays.
const table = (choices) => choices.map((choice, i) => bet(`bet${i + 1}`, choice));

const sum = (shares) => [...shares.values()].reduce((a, b) => a + b, 0);

describe('splitPot', () => {
  it('splits an evenly divisible pot exactly', () => {
    const shares = splitPot(5000, ['a', 'b']);
    expect([...shares.values()]).toEqual([2500, 2500]);
    expect(sum(shares)).toBe(5000);
  });

  it('gives a single winner the whole pot', () => {
    const shares = splitPot(5000, ['a']);
    expect(shares.get('a')).toBe(5000);
  });

  it('distributes indivisible remainders without losing a cent', () => {
    // $50 / 3 = 16.666… → 1667 + 1667 + 1666 = 5000
    const shares = splitPot(5000, ['a', 'b', 'c']);
    expect([...shares.values()]).toEqual([1667, 1667, 1666]);
    expect(sum(shares)).toBe(5000);
  });

  it('never creates or destroys money for any pot/winner combination', () => {
    for (let pot = 0; pot <= 5000; pot += 7) {
      for (let winners = 1; winners <= 5; winners += 1) {
        const ids = Array.from({ length: winners }, (_, i) => `w${i}`);
        const shares = splitPot(pot, ids);
        expect(sum(shares)).toBe(pot > 0 ? pot : 0);
      }
    }
  });

  it('keeps shares within one cent of each other', () => {
    const shares = splitPot(5000, ['a', 'b', 'c']);
    const values = [...shares.values()];
    expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(1);
  });

  it('returns nothing when there are no winners', () => {
    expect(splitPot(5000, []).size).toBe(0);
  });

  it('returns nothing for an empty pot', () => {
    expect(splitPot(0, ['a', 'b']).size).toBe(0);
  });
});

describe('resolvePayouts — the 5-player table', () => {
  it('2 of 5 picked HEADS and HEADS wins: they split the $50 pot', () => {
    const bets = table(['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);
    const out = resolvePayouts({ bets, result: 'HEADS' });

    expect(out.potCents).toBe(5000);
    expect(out.winnerCount).toBe(2);
    expect(out.isRefund).toBe(false);
    expect(out.shares.get('bet1')).toBe(2500);
    expect(out.shares.get('bet2')).toBe(2500);
    // Losers get nothing at all.
    expect(out.shares.has('bet3')).toBe(false);
    expect(sum(out.shares)).toBe(5000);
  });

  it('3 winners split $50 as 16.67 / 16.67 / 16.66', () => {
    const bets = table(['TAILS', 'TAILS', 'TAILS', 'HEADS', 'HEADS']);
    const out = resolvePayouts({ bets, result: 'TAILS' });

    expect(out.winnerCount).toBe(3);
    expect([...out.shares.values()].sort((a, b) => b - a)).toEqual([1667, 1667, 1666]);
    expect(sum(out.shares)).toBe(5000);
  });

  it('a lone winner takes all $50', () => {
    const bets = table(['HEADS', 'TAILS', 'TAILS', 'TAILS', 'TAILS']);
    const out = resolvePayouts({ bets, result: 'HEADS' });

    expect(out.winnerCount).toBe(1);
    expect(out.shares.get('bet1')).toBe(5000);
    expect(sum(out.shares)).toBe(5000);
  });

  it('4 winners get $12.50 each', () => {
    const bets = table(['HEADS', 'HEADS', 'HEADS', 'HEADS', 'TAILS']);
    const out = resolvePayouts({ bets, result: 'HEADS' });

    expect(out.winnerCount).toBe(4);
    expect([...out.shares.values()]).toEqual([1250, 1250, 1250, 1250]);
    expect(sum(out.shares)).toBe(5000);
  });

  it('all 5 win: the split hands each player their own stake back', () => {
    const bets = table(['HEADS', 'HEADS', 'HEADS', 'HEADS', 'HEADS']);
    const out = resolvePayouts({ bets, result: 'HEADS' });

    expect(out.winnerCount).toBe(5);
    expect(out.isRefund).toBe(true);
    expect([...out.shares.values()]).toEqual([1000, 1000, 1000, 1000, 1000]);
    expect(sum(out.shares)).toBe(5000);
  });

  it('all 5 lose: nobody can be paid, so every stake is refunded', () => {
    const bets = table(['HEADS', 'HEADS', 'HEADS', 'HEADS', 'HEADS']);
    const out = resolvePayouts({ bets, result: 'TAILS' });

    expect(out.winnerCount).toBe(0);
    expect(out.isRefund).toBe(true);
    expect([...out.shares.values()]).toEqual([1000, 1000, 1000, 1000, 1000]);
    expect(sum(out.shares)).toBe(5000);
  });

  it('conserves the pot for every possible 5-seat combination', () => {
    // All 32 HEADS/TAILS arrangements × both results.
    for (let mask = 0; mask < 32; mask += 1) {
      const choices = Array.from({ length: 5 }, (_, i) =>
        (mask >> i) & 1 ? 'HEADS' : 'TAILS');

      for (const result of ['HEADS', 'TAILS']) {
        const out = resolvePayouts({ bets: table(choices), result });
        expect(sum(out.shares)).toBe(5000);

        const winners = choices.filter((c) => c === result).length;
        expect(out.winnerCount).toBe(winners);
        // A refund is exactly the unanimous cases.
        expect(out.isRefund).toBe(winners === 0 || winners === 5);
      }
    }
  });

  it('is deterministic — the same table always yields the same shares', () => {
    const bets = table(['TAILS', 'TAILS', 'TAILS', 'HEADS', 'HEADS']);
    const a = resolvePayouts({ bets, result: 'TAILS' });
    const b = resolvePayouts({ bets: [...bets].reverse(), result: 'TAILS' });

    // Input order must not change who receives the extra remainder cent.
    expect([...a.shares.entries()].sort()).toEqual([...b.shares.entries()].sort());
  });

  it('handles a table smaller than 5 (configurable capacity)', () => {
    const bets = table(['HEADS', 'TAILS']);
    const out = resolvePayouts({ bets, result: 'HEADS' });

    expect(out.potCents).toBe(2000);
    expect(out.shares.get('bet1')).toBe(2000);
    expect(out.winnerCount).toBe(1);
  });
});
