import { catchAsync, ok } from '../../utils/http.js';
import * as roundService from './round.service.js';

export const getCurrentRound = catchAsync(async (req, res) => {
  const data = await roundService.getCurrentRound(req.user.id);
  ok(res, data);
});

export const placeBet = catchAsync(async (req, res) => {
  // req.user.id comes from the verified session cookie — never from the body.
  const data = await roundService.placeBet(req.user.id, req.body.choice);
  ok(res, data, { status: 201, message: 'Bet placed' });
});

export const flipRound = catchAsync(async (req, res) => {
  const data = await roundService.flipRound(req.user.id, req.params.roundId);
  ok(res, data, { message: data.alreadySettled ? 'Round already settled' : 'Coin flipped' });
});

export const getRound = catchAsync(async (req, res) => {
  const data = await roundService.getRound(req.params.roundId, req.user.id);
  ok(res, data);
});

export const getMyHistory = catchAsync(async (req, res) => {
  const data = await roundService.getMyHistory(req.user.id, req.query);
  ok(res, data);
});

export const verifyRound = catchAsync(async (req, res) => {
  const data = await roundService.verifyRound(req.params.roundId);
  ok(res, data);
});
