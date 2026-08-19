import { z } from 'zod';
import { COIN_SIDES } from '../../constants/index.js';
import { objectIdParam } from '../../validations/common.validation.js';

/**
 * A bet names a seat and a side — nothing else. There is deliberately no field
 * through which a client could suggest a result, a stake, or a payout, and
 * `.strict()` turns any attempt to add one into a 400.
 */
export const placeBetSchema = {
  body: z.object({
    playerId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid playerId'),
    choice: z.enum(COIN_SIDES, {
      errorMap: () => ({ message: 'choice must be HEADS or TAILS' }),
    }),
  }).strict(),
};

export const roundIdSchema = objectIdParam('roundId');
export const playerIdSchema = objectIdParam('playerId');

export const topUpSchema = {
  body: z.object({
    amount: z.coerce.number().positive().max(10_000),
  }).strict(),
};
