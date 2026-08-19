import { toCents } from '../../utils/money.js';
import { catchAsync, ok } from '../../utils/http.js';
import * as roundService from './round.service.js';
import * as tableService from './table.service.js';

export const getTable = catchAsync(async (req, res) => {
  ok(res, await roundService.getTable(req.user.id));
});

export const placeBet = catchAsync(async (req, res) => {
  // The host is taken from the verified session cookie, never from the body.
  const data = await roundService.placeBet(req.user.id, req.body.playerId, req.body.choice);
  ok(res, data, { status: 201, message: 'Bet placed' });
});

export const flipRound = catchAsync(async (req, res) => {
  const data = await roundService.flipRound(req.user.id, req.params.roundId);
  ok(res, data, { message: data.alreadySettled ? 'Round already settled' : 'Coin flipped' });
});

export const getRound = catchAsync(async (req, res) => {
  ok(res, await roundService.getRound(req.user.id, req.params.roundId));
});

export const getHistory = catchAsync(async (req, res) => {
  ok(res, await roundService.getHistory(req.user.id, req.query));
});

export const verifyRound = catchAsync(async (req, res) => {
  ok(res, await roundService.verifyRound(req.user.id, req.params.roundId));
});

export const getPlayers = catchAsync(async (req, res) => {
  ok(res, { seats: await tableService.listPlayers(req.user.id) });
});

export const topUpPlayer = catchAsync(async (req, res) => {
  const player = await tableService.topUpPlayer(
    req.user.id,
    req.params.playerId,
    toCents(req.body.amount),
  );
  ok(res, { player }, { message: 'Balance topped up' });
});

export const cancelRound = catchAsync(async (req, res) => {
  const data = await roundService.cancelRound(req.user.id, req.params.roundId);
  ok(res, data, { message: 'Round cancelled — every stake was returned' });
});

export const resetTable = catchAsync(async (req, res) => {
  const data = await roundService.resetTable(req.user.id);
  ok(res, data, { message: 'Table reset — balances restored and a new round is open' });
});
