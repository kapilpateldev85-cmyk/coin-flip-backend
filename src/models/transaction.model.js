import mongoose from 'mongoose';
import { TXN_TYPE } from '../constants/index.js';

/**
 * Append-only ledger, one entry per movement of a player's money.
 * balanceCents on Player is a cached projection of this; the ledger is the
 * audit trail you can replay and reconcile against.
 */
const transactionSchema = new mongoose.Schema(
  {
    player: { type: mongoose.Schema.Types.ObjectId, ref: 'Player', required: true, index: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: Object.values(TXN_TYPE), required: true },
    amountCents: { type: Number, required: true }, // signed: negative = debit
    balanceAfterCents: { type: Number, required: true },
    round: { type: mongoose.Schema.Types.ObjectId, ref: 'Round', default: null },
    bet: { type: mongoose.Schema.Types.ObjectId, ref: 'Bet', default: null },

    // Guarantees exactly-once accounting: a retried settlement cannot pay twice.
    idempotencyKey: { type: String, required: true, unique: true },
    note: { type: String, default: null },
  },
  { timestamps: true },
);

transactionSchema.index({ player: 1, createdAt: -1 });
transactionSchema.index({ owner: 1, createdAt: -1 });

export const Transaction = mongoose.model('Transaction', transactionSchema);
