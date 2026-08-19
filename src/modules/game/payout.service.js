/**
 * Pari-mutuel pot division.
 *
 * The whole pot (every player's stake) goes to whoever picked the winning side,
 * split equally. Losers get nothing. The house takes no cut, so the money in
 * must equal the money out — exactly, to the cent.
 *
 * $50 among 3 winners is 16.666…, which is not representable in cents. Rather
 * than rounding each share (and losing or inventing money), the remainder is
 * handed out one cent at a time to the first winners in a stable order. Three
 * winners of a 5000c pot therefore get 1667c, 1667c, 1666c — summing to 5000c.
 */
export const splitPot = (potCents, winnerIds) => {
  const shares = new Map();
  const count = winnerIds.length;

  if (count === 0 || potCents <= 0) return shares;

  const base = Math.floor(potCents / count);
  let remainder = potCents - base * count;

  for (const id of winnerIds) {
    const extra = remainder > 0 ? 1 : 0;
    remainder -= extra;
    shares.set(String(id), base + extra);
  }

  return shares;
};

/**
 * Decides how a full round pays out.
 *
 * Returns either a refund (nobody picked the winning side, so there is no one
 * to pay) or the pot split among the winners. The all-players-won case needs no
 * special branch: pot / N equals each player's own stake, so the generic split
 * already refunds them exactly.
 */
export const resolvePayouts = ({ bets, result }) => {
  const potCents = bets.reduce((sum, bet) => sum + bet.stakeCents, 0);

  // Stable order so the remainder cents are distributed deterministically and a
  // replayed settlement produces identical amounts.
  const ordered = [...bets].sort((a, b) => String(a._id).localeCompare(String(b._id)));
  const winners = ordered.filter((bet) => bet.choice === result);

  const everyoneLost = winners.length === 0;
  const everyoneWon = winners.length === ordered.length;

  if (everyoneLost) {
    return {
      isRefund: true,
      potCents,
      winnerCount: 0,
      // Nobody picked the winning side — the pot cannot be awarded, so each
      // player takes their own stake back.
      shares: new Map(ordered.map((bet) => [String(bet._id), bet.stakeCents])),
    };
  }

  return {
    // Flagged as a refund for reporting only; the amounts come from the same
    // split, which happens to return each player their stake.
    isRefund: everyoneWon,
    potCents,
    winnerCount: winners.length,
    shares: splitPot(potCents, winners.map((bet) => bet._id)),
  };
};
