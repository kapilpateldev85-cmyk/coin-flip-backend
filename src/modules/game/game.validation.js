import { z } from 'zod';
import { COIN_SIDES } from '../../constants/index.js';
import { objectIdParam } from '../../validations/common.validation.js';

/**
 * The client may only send *which side* it picked. There is deliberately no
 * field through which a client could suggest a result, a stake, or a user id —
 * and `.strict()` turns any attempt to add one into a 400.
 */
export const placeBetSchema = {
  body: z.object({
    choice: z.enum(COIN_SIDES, {
      errorMap: () => ({ message: 'choice must be HEADS or TAILS' }),
    }),
  }).strict(),
};

export const roundIdSchema = objectIdParam('roundId');
