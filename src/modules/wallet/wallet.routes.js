import { Router } from 'express';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { paginationSchema } from '../../validations/common.validation.js';
import * as controller from './wallet.controller.js';

export const walletRouter = Router();

walletRouter.use(requireAuth);

walletRouter.get('/balance', controller.getBalance);
walletRouter.get('/transactions', validate(paginationSchema), controller.getTransactions);
