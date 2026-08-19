import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import * as controller from './wallet.controller.js';

export const walletRouter = Router();

walletRouter.use(requireAuth);

walletRouter.get('/balances', controller.getBalances);
walletRouter.get(
  '/transactions',
  validate({
    query: z.object({
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(50).default(20),
      playerId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    }),
  }),
  controller.getTransactions,
);
