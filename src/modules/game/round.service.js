import mongoose from 'mongoose';
import { withTransaction } from '../../config/db.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import {
  BET_STATUS,
  COIN_SIDE,
  ROUND_OUTCOME,
  ROUND_STATUS,
  TXN_TYPE,
} from '../../constants/index.js';
import { Bet } from '../../models/bet.model.js';
import { Player } from '../../models/player.model.js';
import { Round } from '../../models/round.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { toCents, toDollars } from '../../utils/money.js';
import { credit, debit } from '../wallet/wallet.service.js';
import { resolvePayouts } from './payout.service.js';
import { deriveFlip, generateServerSeed, hashServerSeed, verifyFlip } from './rng.service.js';
import { ensurePlayers } from './table.service.js';

const STAKE_CENTS = toCents(env.BET_AMOUNT);
const CAPACITY = env.PLAYERS_PER_ROUND;
const DUPLICATE_KEY = 11000;

/* ------------------------------------------------------------------ *
 * Serializers
 * ------------------------------------------------------------------ */

const serializeRound = (round) => ({
  id: String(round._id),
  status: round.status,
  stake: toDollars(round.stakeCents),
  capacity: round.capacity,
  betCount: round.betCount,
  seatsLeft: Math.max(0, round.capacity - round.betCount),
  isFull: round.betCount >= round.capacity,
  pot: toDollars(round.betCount * round.stakeCents),
  headsCount: round.headsCount,
  tailsCount: round.tailsCount,
  result: round.result,
  outcome: round.outcome,
  winnerCount: round.winnerCount,
  totalStake: toDollars(round.totalStakeCents),
  totalPayout: toDollars(round.totalPayoutCents),
  // Commitment is published while the round is open; the seed only after
  // settlement, so the host can check the flip was not chosen after the bets.
  serverSeedHash: round.serverSeedHash,
  serverSeed: round.revealedServerSeed,
  nonce: round.nonce,
  settledAt: round.settledAt,
  createdAt: round.createdAt,
});

const serializeBet = (bet, player) => ({
  id: String(bet._id),
  roundId: String(bet.round?._id ?? bet.round),
  playerId: String(bet.player?._id ?? bet.player),
  playerName: player?.name ?? bet.player?.name ?? null,
  seat: player?.seat ?? bet.player?.seat ?? null,
  choice: bet.choice,
  stake: toDollars(bet.stakeCents),
  payout: toDollars(bet.payoutCents),
  net: toDollars(bet.payoutCents - bet.stakeCents),
  status: bet.status,
});

/* ------------------------------------------------------------------ *
 * Round lifecycle
 * ------------------------------------------------------------------ */

/** One OPEN round per host; the partial unique index is the real guarantee. */
export const ensureOpenRound = async (ownerId) => {
  const existing = await Round.findOne({ owner: ownerId, status: ROUND_STATUS.OPEN });
  if (existing) return existing;

  const serverSeed = generateServerSeed();

  try {
    return await Round.create({
      owner: ownerId,
      status: ROUND_STATUS.OPEN,
      serverSeed,
      serverSeedHash: hashServerSeed(serverSeed),
      nonce: await Round.countDocuments({ owner: ownerId }),
      stakeCents: STAKE_CENTS,
      capacity: CAPACITY,
    });
  } catch (err) {
    if (err?.code === DUPLICATE_KEY) {
      const round = await Round.findOne({ owner: ownerId, status: ROUND_STATUS.OPEN });
      if (round) return round;
    }
    throw err;
  }
};

/**
 * The whole screen in one call: the table's seats, the open round, and which
 * seats have already been staked.
 */
export const getTable = async (ownerId) => {
  const [players, round] = await Promise.all([
    ensurePlayers(ownerId),
    ensureOpenRound(ownerId),
  ]);

  const bets = await Bet.find({ round: round._id, owner: ownerId }).lean();
  const betByPlayer = new Map(bets.map((b) => [String(b.player), b]));

  return {
    round: serializeRound(round),
    seats: players.map((player) => {
      const bet = betByPlayer.get(String(player._id));
      return {
        ...player.toPublicJSON(),
        choice: bet?.choice ?? null,
        hasBet: Boolean(bet),
        betId: bet ? String(bet._id) : null,
      };
    }),
    config: {
      stake: env.BET_AMOUNT,
      playersPerRound: CAPACITY,
      fullPot: toDollars(STAKE_CENTS * CAPACITY),
    },
  };
};

/**
 * Stake one seat. The host calls this once per player, in any order.
 * The stake leaves that player's balance immediately, so the pot is real money
 * already collected before the coin is flipped.
 */
export const placeBet = async (ownerId, playerId, choice) => {
  if (!mongoose.isValidObjectId(playerId)) throw ApiError.badRequest('Invalid player id');

  const round = await ensureOpenRound(ownerId);

  const player = await Player.findOne({ _id: playerId, owner: ownerId });
  if (!player) throw ApiError.notFound('Player not found at your table');

  return withTransaction(async (session) => {
    // Reserve a seat and count the side in one atomic write, so concurrent
    // requests cannot overfill the round.
    const claimed = await Round.findOneAndUpdate(
      {
        _id: round._id,
        status: ROUND_STATUS.OPEN,
        $expr: { $lt: ['$betCount', '$capacity'] },
      },
      {
        $inc: {
          betCount: 1,
          totalStakeCents: STAKE_CENTS,
          ...(choice === COIN_SIDE.HEADS ? { headsCount: 1 } : { tailsCount: 1 }),
        },
      },
      { new: true, session },
    );

    if (!claimed) {
      const current = await Round.findById(round._id).select('status capacity').session(session);
      if (current?.status === ROUND_STATUS.OPEN) {
        throw ApiError.conflict(
          `All ${current.capacity} seats are staked — flip the coin to settle this round.`,
          { code: 'ROUND_FULL' },
        );
      }
      throw ApiError.conflict('This round has already been settled.', { code: 'ROUND_CLOSED' });
    }

    let bet;
    try {
      [bet] = await Bet.create(
        [{
          round: claimed._id,
          player: player._id,
          owner: ownerId,
          choice,
          stakeCents: STAKE_CENTS,
          status: BET_STATUS.PENDING,
        }],
        { session },
      );
    } catch (err) {
      if (err?.code === DUPLICATE_KEY) {
        throw ApiError.conflict(`${player.name} has already bet in this round.`, {
          code: 'BET_ALREADY_PLACED',
        });
      }
      throw err;
    }

    const updated = await debit(
      {
        playerId: player._id,
        ownerId,
        amountCents: STAKE_CENTS,
        type: TXN_TYPE.BET_DEBIT,
        roundId: claimed._id,
        betId: bet._id,
        idempotencyKey: `bet:${bet._id}`,
        note: `Stake on ${choice}`,
      },
      session,
    );

    return {
      round: serializeRound(claimed),
      bet: serializeBet(bet, player),
      player: updated.toPublicJSON(),
    };
  });
};

/**
 * Flip and settle. The only place a result is ever produced.
 *
 *  - every seat must be staked before the coin can be flipped
 *  - the result comes from the committed server seed; no client input reaches it
 *  - the entire pot goes to the players who picked the winning side, split equally
 *  - if nobody picked the winning side there is no one to pay, so every stake is
 *    refunded; if everybody picked it, an equal split returns each stake exactly
 */
export const flipRound = async (ownerId, roundId) => {
  if (!mongoose.isValidObjectId(roundId)) throw ApiError.badRequest('Invalid round id');

  const settled = await withTransaction(async (session) => {
    const round = await Round.findOne({ _id: roundId, owner: ownerId })
      .select('+serverSeed')
      .session(session);

    if (!round) throw ApiError.notFound('Round not found');

    // Idempotent: a retry or a double-click reads back the settled result.
    if (round.status === ROUND_STATUS.SETTLED) return { round, alreadySettled: true };
    if (round.status === ROUND_STATUS.SETTLING) {
      throw ApiError.conflict('This round is being settled. Try again in a moment.', {
        code: 'ROUND_SETTLING',
      });
    }

    if (round.betCount < round.capacity) {
      throw ApiError.conflict(
        `Place a bet for every player first — ${round.betCount} of ${round.capacity} seats staked.`,
        {
          code: 'ROUND_NOT_FULL',
          details: { betCount: round.betCount, capacity: round.capacity },
        },
      );
    }

    const claimed = await Round.findOneAndUpdate(
      { _id: round._id, owner: ownerId, status: ROUND_STATUS.OPEN },
      { $set: { status: ROUND_STATUS.SETTLING } },
      { new: true, session },
    );
    if (!claimed) {
      throw ApiError.conflict('This round was just settled.', { code: 'ROUND_CLOSED' });
    }

    const result = deriveFlip({
      serverSeed: round.serverSeed,
      roundId: String(round._id),
      nonce: round.nonce,
    });

    const bets = await Bet.find({ round: round._id }).session(session);
    const headsCount = bets.filter((b) => b.choice === COIN_SIDE.HEADS).length;
    const tailsCount = bets.length - headsCount;

    const { isRefund, potCents, winnerCount, shares } = resolvePayouts({ bets, result });

    let totalPayoutCents = 0;
    const betWrites = [];

    for (const bet of bets) {
      const payoutCents = shares.get(String(bet._id)) ?? 0;
      const won = bet.choice === result;

      if (payoutCents > 0) {
        await credit(
          {
            playerId: bet.player,
            ownerId,
            amountCents: payoutCents,
            type: isRefund ? TXN_TYPE.BET_REFUND : TXN_TYPE.BET_PAYOUT,
            roundId: round._id,
            betId: bet._id,
            idempotencyKey: `${isRefund ? 'refund' : 'payout'}:${bet._id}`,
            note: isRefund
              ? 'Refund — the pot could not be awarded'
              : `Share of a $${toDollars(potCents)} pot split ${winnerCount} way(s)`,
          },
          session,
        );
      }

      totalPayoutCents += payoutCents;
      betWrites.push({
        updateOne: {
          filter: { _id: bet._id },
          update: {
            $set: {
              status: isRefund ? BET_STATUS.REFUNDED : won ? BET_STATUS.WON : BET_STATUS.LOST,
              payoutCents,
            },
          },
        },
      });
    }

    if (betWrites.length) await Bet.bulkWrite(betWrites, { session });

    // Invariant: no house cut, so what came in must go out — exactly. Tripping
    // this aborts the transaction, leaving every balance untouched.
    if (totalPayoutCents !== potCents) {
      throw new Error(
        `Payout mismatch: pot ${potCents}c but distributed ${totalPayoutCents}c — settlement aborted`,
      );
    }

    round.status = ROUND_STATUS.SETTLED;
    round.result = result;
    round.outcome = isRefund ? ROUND_OUTCOME.TIE_REFUND : ROUND_OUTCOME.NORMAL;
    round.revealedServerSeed = round.serverSeed;
    round.headsCount = headsCount;
    round.tailsCount = tailsCount;
    round.winnerCount = winnerCount;
    round.totalPayoutCents = totalPayoutCents;
    round.settledAt = new Date();
    await round.save({ session });

    return { round, alreadySettled: false };
  });

  // Best effort, outside the transaction: a failure here must not undo payouts.
  ensureOpenRound(ownerId).catch((err) => logger.error('Failed to open next round', err));

  return buildResult(ownerId, settled.round, settled.alreadySettled);
};

const buildResult = async (ownerId, round, alreadySettled) => {
  const [bets, players] = await Promise.all([
    Bet.find({ round: round._id }).lean(),
    Player.find({ owner: ownerId }).sort({ seat: 1 }),
  ]);

  const playerById = new Map(players.map((p) => [String(p._id), p]));

  return {
    round: serializeRound(round),
    results: bets
      .map((bet) => serializeBet(bet, playerById.get(String(bet.player))))
      .sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0)),
    seats: players.map((p) => p.toPublicJSON()),
    alreadySettled,
  };
};

/* ------------------------------------------------------------------ *
 * Reads
 * ------------------------------------------------------------------ */

export const getRound = async (ownerId, roundId) => {
  if (!mongoose.isValidObjectId(roundId)) throw ApiError.badRequest('Invalid round id');

  const round = await Round.findOne({ _id: roundId, owner: ownerId });
  if (!round) throw ApiError.notFound('Round not found');

  return buildResult(ownerId, round, round.status === ROUND_STATUS.SETTLED);
};

export const getHistory = async (ownerId, { limit = 20, page = 1 } = {}) => {
  const filter = { owner: ownerId, status: ROUND_STATUS.SETTLED };
  const skip = (page - 1) * limit;

  const [rounds, total] = await Promise.all([
    Round.find(filter).sort({ settledAt: -1 }).skip(skip).limit(limit).lean(),
    Round.countDocuments(filter),
  ]);

  const roundIds = rounds.map((r) => r._id);
  const bets = await Bet.find({ round: { $in: roundIds } })
    .populate('player', 'name seat')
    .lean();

  const betsByRound = new Map();
  for (const bet of bets) {
    const key = String(bet.round);
    if (!betsByRound.has(key)) betsByRound.set(key, []);
    betsByRound.get(key).push(bet);
  }

  return {
    items: rounds.map((round) => ({
      ...serializeRound(round),
      results: (betsByRound.get(String(round._id)) ?? [])
        .map((bet) => serializeBet(bet, bet.player))
        .sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0)),
    })),
    page,
    limit,
    total,
    hasMore: skip + rounds.length < total,
  };
};

/** Lets the host independently confirm a settled round was not rigged. */
export const verifyRound = async (ownerId, roundId) => {
  if (!mongoose.isValidObjectId(roundId)) throw ApiError.badRequest('Invalid round id');

  const round = await Round.findOne({ _id: roundId, owner: ownerId });
  if (!round) throw ApiError.notFound('Round not found');
  if (round.status !== ROUND_STATUS.SETTLED) {
    throw ApiError.badRequest('Round is not settled yet — the seed stays sealed until it is.');
  }

  return {
    roundId: String(round._id),
    nonce: round.nonce,
    serverSeed: round.revealedServerSeed,
    serverSeedHash: round.serverSeedHash,
    result: round.result,
    valid: verifyFlip({
      serverSeed: round.revealedServerSeed,
      serverSeedHash: round.serverSeedHash,
      roundId: String(round._id),
      nonce: round.nonce,
      result: round.result,
    }),
    algorithm: 'result = (HMAC_SHA256(serverSeed, `${roundId}:${nonce}`)[0] & 1) === 0 ? HEADS : TAILS',
  };
};

/* ------------------------------------------------------------------ *
 * Session control — cancel, reset
 * ------------------------------------------------------------------ */

/**
 * Abandons the open round and hands every staked player their money back.
 *
 * Only an un-flipped round can be cancelled: once the coin is flipped the
 * result exists and the pot has been distributed, so there is nothing to undo.
 * A fresh round opens immediately afterwards.
 */
export const cancelRound = async (ownerId, roundId) => {
  if (!mongoose.isValidObjectId(roundId)) throw ApiError.badRequest('Invalid round id');

  await withTransaction(async (session) => {
    const round = await Round.findOne({ _id: roundId, owner: ownerId }).session(session);
    if (!round) throw ApiError.notFound('Round not found');

    if (round.status === ROUND_STATUS.SETTLED) {
      throw ApiError.conflict('This round has already been flipped and cannot be cancelled.', {
        code: 'ROUND_ALREADY_SETTLED',
      });
    }
    if (round.status === ROUND_STATUS.CANCELLED) {
      throw ApiError.conflict('This round was already cancelled.', { code: 'ROUND_CANCELLED' });
    }
    if (round.status === ROUND_STATUS.SETTLING) {
      throw ApiError.conflict('This round is being settled. Try again in a moment.', {
        code: 'ROUND_SETTLING',
      });
    }

    // Claim the transition first, so a concurrent cancel or flip loses the race.
    const claimed = await Round.findOneAndUpdate(
      { _id: round._id, owner: ownerId, status: ROUND_STATUS.OPEN },
      { $set: { status: ROUND_STATUS.CANCELLED, cancelledAt: new Date() } },
      { new: true, session },
    );
    if (!claimed) {
      throw ApiError.conflict('This round is no longer open.', { code: 'ROUND_CLOSED' });
    }

    const bets = await Bet.find({ round: round._id }).session(session);

    for (const bet of bets) {
      await credit(
        {
          playerId: bet.player,
          ownerId,
          amountCents: bet.stakeCents,
          type: TXN_TYPE.BET_CANCELLED,
          roundId: round._id,
          betId: bet._id,
          idempotencyKey: `cancel:${bet._id}`,
          note: 'Round cancelled — stake returned',
        },
        session,
      );
    }

    if (bets.length) {
      await Bet.bulkWrite(
        bets.map((bet) => ({
          updateOne: {
            filter: { _id: bet._id },
            update: { $set: { status: BET_STATUS.CANCELLED, payoutCents: bet.stakeCents } },
          },
        })),
        { session },
      );
    }

    return claimed;
  });

  // A cancelled round no longer holds the OPEN slot, so this can create the next.
  await ensureOpenRound(ownerId);

  return getTable(ownerId);
};

/**
 * Starts the table over: cancels any open round (refunding stakes) and puts
 * every player back on the opening balance.
 *
 * Balances are corrected with a ledger entry rather than by overwriting the
 * number, so the audit trail still explains how each balance got where it is.
 * Past rounds are kept for the same reason — use the history page to review
 * them.
 */
export const resetTable = async (ownerId) => {
  const openRound = await Round.findOne({ owner: ownerId, status: ROUND_STATUS.OPEN });

  // Refund anything staked in the open round before touching balances, so the
  // adjustment below is computed against settled numbers.
  if (openRound && openRound.betCount > 0) {
    await cancelRound(ownerId, String(openRound._id));
  } else if (openRound) {
    await Round.updateOne(
      { _id: openRound._id, status: ROUND_STATUS.OPEN },
      { $set: { status: ROUND_STATUS.CANCELLED, cancelledAt: new Date() } },
    );
  }

  const openingCents = toCents(env.PLAYER_STARTING_BALANCE);

  await withTransaction(async (session) => {
    const players = await Player.find({ owner: ownerId }).session(session);

    for (const player of players) {
      const deltaCents = openingCents - player.balanceCents;
      if (deltaCents === 0) continue;

      // A unique key per reset keeps the ledger append-only without blocking
      // repeat resets.
      const key = `reset:${player._id}:${Date.now()}:${player.balanceCents}`;

      if (deltaCents > 0) {
        await credit(
          {
            playerId: player._id,
            ownerId,
            amountCents: deltaCents,
            type: TXN_TYPE.ADJUSTMENT,
            idempotencyKey: key,
            note: 'Table reset to opening balance',
          },
          session,
        );
      } else {
        await debit(
          {
            playerId: player._id,
            ownerId,
            amountCents: -deltaCents,
            type: TXN_TYPE.ADJUSTMENT,
            idempotencyKey: key,
            note: 'Table reset to opening balance',
          },
          session,
        );
      }
    }
  });

  await ensureOpenRound(ownerId);

  return getTable(ownerId);
};
