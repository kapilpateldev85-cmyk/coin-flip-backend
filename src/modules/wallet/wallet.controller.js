import { catchAsync, ok } from '../../utils/http.js';
import * as tableService from '../game/table.service.js';
import * as walletService from './wallet.service.js';

export const getBalances = catchAsync(async (req, res) => {
  ok(res, { seats: await tableService.listPlayers(req.user.id) });
});

export const getTransactions = catchAsync(async (req, res) => {
  ok(res, await walletService.listTransactions(req.user.id, req.query));
});
