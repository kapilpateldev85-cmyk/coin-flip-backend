import { Router } from 'express';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { actionLimiter } from '../../middlewares/rateLimit.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { paginationSchema } from '../../validations/common.validation.js';
import * as controller from './game.controller.js';
import { placeBetSchema, playerIdSchema, roundIdSchema, topUpSchema } from './game.validation.js';

export const gameRouter = Router();

gameRouter.use(requireAuth);

gameRouter.get('/table', controller.getTable);
gameRouter.get('/players', controller.getPlayers);
gameRouter.get('/rounds/history', validate(paginationSchema), controller.getHistory);
gameRouter.get('/rounds/:roundId', validate(roundIdSchema), controller.getRound);
gameRouter.get('/rounds/:roundId/verify', validate(roundIdSchema), controller.verifyRound);

gameRouter.post('/bets', actionLimiter, validate(placeBetSchema), controller.placeBet);
gameRouter.post('/rounds/:roundId/flip', actionLimiter, validate(roundIdSchema), controller.flipRound);
gameRouter.post('/rounds/:roundId/cancel', actionLimiter, validate(roundIdSchema), controller.cancelRound);
gameRouter.post('/table/reset', actionLimiter, controller.resetTable);
gameRouter.post(
  '/players/:playerId/top-up',
  actionLimiter,
  validate({ ...playerIdSchema, ...topUpSchema }),
  controller.topUpPlayer,
);
