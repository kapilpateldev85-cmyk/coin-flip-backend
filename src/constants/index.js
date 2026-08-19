export const COIN_SIDE = Object.freeze({
  HEADS: 'HEADS',
  TAILS: 'TAILS',
});

export const COIN_SIDES = Object.freeze(Object.values(COIN_SIDE));

export const ROUND_STATUS = Object.freeze({
  OPEN: 'OPEN',         // accepting bets
  SETTLING: 'SETTLING', // flip claimed, payouts in flight (lock state)
  SETTLED: 'SETTLED',   // result revealed, wallets updated
});

export const ROUND_OUTCOME = Object.freeze({
  NORMAL: 'NORMAL',           // winners paid, losers lost
  TIE_REFUND: 'TIE_REFUND',   // everyone picked the same side -> refund all
});

export const BET_STATUS = Object.freeze({
  PENDING: 'PENDING',
  WON: 'WON',
  LOST: 'LOST',
  REFUNDED: 'REFUNDED',
});

export const TXN_TYPE = Object.freeze({
  SIGNUP_BONUS: 'SIGNUP_BONUS',
  BET_DEBIT: 'BET_DEBIT',
  BET_PAYOUT: 'BET_PAYOUT',
  BET_REFUND: 'BET_REFUND',
});
