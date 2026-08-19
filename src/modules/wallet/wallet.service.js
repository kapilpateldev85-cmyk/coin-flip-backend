import { Player } from '../../models/player.model.js';
import { Transaction } from '../../models/transaction.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { toDollars } from '../../utils/money.js';

/**
 * Conditional atomic debit of a player's balance. The `balanceCents: { $gte }`
 * guard is what stops the same balance being spent twice by two parallel
 * requests — the check and the decrement are one operation, not read-then-write.
 */
export const debit = async (
  { playerId, ownerId, amountCents, type, roundId, betId, idempotencyKey, note },
  session,
) => {
  const player = await Player.findOneAndUpdate(
    { _id: playerId, owner: ownerId, balanceCents: { $gte: amountCents } },
    { $inc: { balanceCents: -amountCents } },
    { new: true, session },
  );

  if (!player) {
    // Either the player is not this host's, or the balance is short. Checking
    // existence separately keeps the error message honest.
    const exists = await Player.exists({ _id: playerId, owner: ownerId }).session(session);
    if (!exists) throw ApiError.notFound('Player not found at your table');
    throw ApiError.unprocessable('This player does not have enough balance', {
      code: 'INSUFFICIENT_BALANCE',
    });
  }

  await Transaction.create(
    [{
      player: playerId,
      owner: ownerId,
      type,
      amountCents: -amountCents,
      balanceAfterCents: player.balanceCents,
      round: roundId ?? null,
      bet: betId ?? null,
      idempotencyKey,
      note: note ?? null,
    }],
    { session },
  );

  return player;
};

export const credit = async (
  { playerId, ownerId, amountCents, type, roundId, betId, idempotencyKey, note },
  session,
) => {
  const player = await Player.findOneAndUpdate(
    { _id: playerId, owner: ownerId },
    { $inc: { balanceCents: amountCents } },
    { new: true, session },
  );

  if (!player) throw ApiError.notFound('Player not found at your table');

  await Transaction.create(
    [{
      player: playerId,
      owner: ownerId,
      type,
      amountCents,
      balanceAfterCents: player.balanceCents,
      round: roundId ?? null,
      bet: betId ?? null,
      idempotencyKey,
      note: note ?? null,
    }],
    { session },
  );

  return player;
};

export const listTransactions = async (ownerId, { playerId, limit = 20, page = 1 } = {}) => {
  const filter = { owner: ownerId, ...(playerId ? { player: playerId } : {}) };
  const skip = (page - 1) * limit;

  const [items, total] = await Promise.all([
    Transaction.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('player', 'name seat')
      .lean(),
    Transaction.countDocuments(filter),
  ]);

  return {
    items: items.map((t) => ({
      id: String(t._id),
      playerId: String(t.player?._id ?? t.player),
      playerName: t.player?.name ?? null,
      type: t.type,
      amount: toDollars(t.amountCents),
      balanceAfter: toDollars(t.balanceAfterCents),
      roundId: t.round ? String(t.round) : null,
      note: t.note,
      createdAt: t.createdAt,
    })),
    page,
    limit,
    total,
    hasMore: skip + items.length < total,
  };
};
