import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { connectDB, disconnectDB } from '../../src/config/db.js';
import { Bet } from '../../src/models/bet.model.js';
import { Round } from '../../src/models/round.model.js';
import { Transaction } from '../../src/models/transaction.model.js';
import { User } from '../../src/models/user.model.js';

export const app = createApp();

/** supertest agent — persists cookies, so one agent behaves like one browser. */
export const agent = () => request.agent(app);

/** Stateless client for anonymous requests. */
export const client = () => request(app);

let counter = 0;
export const uniqueEmail = (label = 'user') =>
  `${label}-${Date.now().toString(36)}-${(counter += 1)}@test.local`;

export const connect = async () => {
  await connectDB();
  // Build indexes explicitly. Without this the unique constraints (one bet per
  // user per round, one OPEN round) would not exist yet and the tests that rely
  // on them would pass for the wrong reason.
  await Promise.all([User.init(), Round.init(), Bet.init(), Transaction.init()]);
};

export const disconnect = () => disconnectDB();

export const clearDatabase = async () => {
  await Promise.all([
    User.deleteMany({}),
    Round.deleteMany({}),
    Bet.deleteMany({}),
    Transaction.deleteMany({}),
  ]);
};

/** Registers a player and returns a cookie-carrying agent for them. */
export const createPlayer = async (label = 'player') => {
  const a = agent();
  const email = uniqueEmail(label);
  const res = await a
    .post('/api/v1/auth/register')
    .send({ name: label, email, password: 'Password1!' });

  if (res.status !== 201) {
    throw new Error(`register(${label}) failed: ${res.status} ${JSON.stringify(res.body)}`);
  }

  return { agent: a, email, user: res.body.data.user };
};

export const balanceOf = async (player) => {
  const res = await player.agent.get('/api/v1/wallet/balance');
  return res.body.data.balance;
};

export const placeBet = (player, choice) =>
  player.agent.post('/api/v1/game/bets').send({ choice });

export const flip = (player, roundId) =>
  player.agent.post(`/api/v1/game/rounds/${roundId}/flip`).send();

export const currentRound = async (player) => {
  const res = await player.agent.get('/api/v1/game/rounds/current');
  return res.body.data.round;
};

/**
 * Drives one full round to settlement with two players on opposite sides, so a
 * test that needs a settled round does not have to repeat the choreography.
 */
export const playSplitRound = async () => {
  const a = await createPlayer('split-a');
  const b = await createPlayer('split-b');
  const first = await placeBet(a, 'HEADS');
  const roundId = first.body.data.round.id;
  await placeBet(b, 'TAILS');
  const settled = await flip(a, roundId);
  return { a, b, roundId, result: settled.body.data.round.result, settled };
};

export const objectId = () => new mongoose.Types.ObjectId().toString();
