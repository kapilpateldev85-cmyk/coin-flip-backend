import mongoose from 'mongoose';
import { BET_STATUS, COIN_SIDES } from '../constants/index.js';

const betSchema = new mongoose.Schema(
  {
    round: { type: mongoose.Schema.Types.ObjectId, ref: 'Round', required: true, index: true },
    player: { type: mongoose.Schema.Types.ObjectId, ref: 'Player', required: true, index: true },
    // The host who placed it — every query is scoped by owner so one host can
    // never read or touch another host's table.
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    choice: { type: String, enum: COIN_SIDES, required: true },
    stakeCents: { type: Number, required: true, min: 1 },
    payoutCents: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: Object.values(BET_STATUS), default: BET_STATUS.PENDING },
  },
  { timestamps: true },
);

// One bet per player per round — enforced by the DB, not application logic, so a
// double-clicked button can never stake the same seat twice.
betSchema.index({ round: 1, player: 1 }, { unique: true });
betSchema.index({ player: 1, createdAt: -1 });

export const Bet = mongoose.model('Bet', betSchema);
