import { catchAsync, ok } from '../../utils/http.js';
import * as walletService from './wallet.service.js';

export const getBalance = catchAsync(async (req, res) => {
  ok(res, await walletService.getBalance(req.user.id));
});

export const getTransactions = catchAsync(async (req, res) => {
  ok(res, await walletService.listTransactions(req.user.id, req.query));
});
