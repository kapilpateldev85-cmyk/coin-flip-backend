import mongoose from 'mongoose';
import { toDollars } from '../utils/money.js';

/**
 * A seat at the table. Players are not login accounts — the host (a User) plays
 * on their behalf. Each player owns its own balance, so the pot really does move
 * between them.
 */
const playerSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 40 },
    seat: { type: Number, required: true, min: 1 },
    balanceCents: { type: Number, required: true, default: 0, min: 0 },
  },
  { timestamps: true },
);

// One player per seat per host — makes seeding the table idempotent.
playerSchema.index({ owner: 1, seat: 1 }, { unique: true });

playerSchema.methods.toPublicJSON = function toPublicJSON() {
  return {
    id: String(this._id),
    name: this.name,
    seat: this.seat,
    balance: toDollars(this.balanceCents),
  };
};

export const Player = mongoose.model('Player', playerSchema);
