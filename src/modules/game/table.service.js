import { env } from '../../config/env.js';
import { TXN_TYPE } from '../../constants/index.js';
import { Player } from '../../models/player.model.js';
import { Transaction } from '../../models/transaction.model.js';
import { toCents } from '../../utils/money.js';

const STARTING_BALANCE_CENTS = toCents(env.PLAYER_STARTING_BALANCE);
const DUPLICATE_KEY = 11000;

/**
 * Every host gets exactly PLAYERS_PER_ROUND seats, created on first use and
 * reused thereafter. Idempotent: the unique (owner, seat) index makes a
 * concurrent double-create collapse into one row rather than doubling the table.
 */
export const ensurePlayers = async (ownerId) => {
  const existing = await Player.find({ owner: ownerId }).sort({ seat: 1 });
  if (existing.length >= env.PLAYERS_PER_ROUND) return existing;

  const missing = [];
  for (let seat = 1; seat <= env.PLAYERS_PER_ROUND; seat += 1) {
    if (!existing.some((p) => p.seat === seat)) missing.push(seat);
  }

  for (const seat of missing) {
    try {
      const player = await Player.create({
        owner: ownerId,
        name: `Player ${seat}`,
        seat,
        balanceCents: STARTING_BALANCE_CENTS,
      });

      if (STARTING_BALANCE_CENTS > 0) {
        await Transaction.create({
          player: player._id,
          owner: ownerId,
          type: TXN_TYPE.SIGNUP_BONUS,
          amountCents: STARTING_BALANCE_CENTS,
          balanceAfterCents: STARTING_BALANCE_CENTS,
          idempotencyKey: `open:${player._id}`,
          note: 'Opening balance',
        });
      }
    } catch (err) {
      // Another request created this seat first — that is fine.
      if (err?.code !== DUPLICATE_KEY) throw err;
    }
  }

  return Player.find({ owner: ownerId }).sort({ seat: 1 });
};

export const listPlayers = async (ownerId) => {
  const players = await ensurePlayers(ownerId);
  return players.map((p) => p.toPublicJSON());
};

/** Top up a seat that has run dry, so a table can keep playing. */
export const topUpPlayer = async (ownerId, playerId, amountCents) => {
  const { credit } = await import('../wallet/wallet.service.js');
  const player = await credit({
    playerId,
    ownerId,
    amountCents,
    type: TXN_TYPE.SIGNUP_BONUS,
    idempotencyKey: `topup:${playerId}:${Date.now()}`,
    note: 'Manual top-up',
  });
  return player.toPublicJSON();
};
