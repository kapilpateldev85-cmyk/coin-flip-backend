import mongoose from 'mongoose';
import { COIN_SIDES, ROUND_OUTCOME, ROUND_STATUS } from '../constants/index.js';

const roundSchema = new mongoose.Schema(
  {
    // Rounds belong to the host running the table, so two hosts never share a
    // round and one can never settle the other's.
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    status: {
      type: String,
      enum: Object.values(ROUND_STATUS),
      default: ROUND_STATUS.OPEN,
    },

    // --- Provably fair commitment ---
    // serverSeed is committed (hashed) when the round opens and revealed only
    // after settlement, so the result cannot be changed after bets are placed
    // and the host can verify it afterwards.
    serverSeed: { type: String, required: true, select: false },
    serverSeedHash: { type: String, required: true },
    revealedServerSeed: { type: String, default: null },
    nonce: { type: Number, required: true },

    result: { type: String, enum: COIN_SIDES, default: null },
    outcome: { type: String, enum: Object.values(ROUND_OUTCOME), default: null },

    stakeCents: { type: Number, required: true }, // fixed stake per player
    capacity: { type: Number, required: true },   // seats; flip once every seat has bet
    betCount: { type: Number, default: 0 },
    headsCount: { type: Number, default: 0 },
    tailsCount: { type: Number, default: 0 },
    winnerCount: { type: Number, default: null }, // set at settlement
    totalStakeCents: { type: Number, default: 0 },
    totalPayoutCents: { type: Number, default: 0 },

    settledAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// One OPEN round per host at a time. Partial unique index is the hard guarantee
// behind ensureOpenRound() under concurrent requests.
roundSchema.index(
  { owner: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: ROUND_STATUS.OPEN } },
);

roundSchema.index({ owner: 1, settledAt: -1 });

export const Round = mongoose.model('Round', roundSchema);
