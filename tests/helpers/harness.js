import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { connectDB, disconnectDB } from '../../src/config/db.js';
import { Bet } from '../../src/models/bet.model.js';
import { Player } from '../../src/models/player.model.js';
import { Round } from '../../src/models/round.model.js';
import { Transaction } from '../../src/models/transaction.model.js';
import { User } from '../../src/models/user.model.js';

export const app = createApp();

/** supertest agent — persists cookies, so one agent behaves like one browser. */
export const agent = () => request.agent(app);
export const client = () => request(app);

let counter = 0;
export const uniqueEmail = (label = 'host') =>
  `${label}-${Date.now().toString(36)}-${(counter += 1)}@test.local`;

export const connect = async () => {
  await connectDB();
  // Build indexes explicitly. Without this the unique constraints (one bet per
  // player per round, one OPEN round per host) would not exist yet and the
  // tests relying on them would pass for the wrong reason.
  await Promise.all([User.init(), Player.init(), Round.init(), Bet.init(), Transaction.init()]);
};

export const disconnect = () => disconnectDB();

export const clearDatabase = () =>
  Promise.all([
    User.deleteMany({}),
    Player.deleteMany({}),
    Round.deleteMany({}),
    Bet.deleteMany({}),
    Transaction.deleteMany({}),
  ]);

/**
 * Registers a host and returns everything a test needs to drive their table:
 * a cookie-carrying agent, the 5 seats, and the open round.
 */
export const createHost = async (label = 'host') => {
  const a = agent();
  const email = uniqueEmail(label);

  const registered = await a
    .post('/api/v1/auth/register')
    // Prefixed so a short test label (e.g. 'a') still satisfies the 2-char
    // minimum on name — the label identifies the test, it is not the subject.
    .send({ name: `Host ${label}`, email, password: 'Password1!' });

  if (registered.status !== 201) {
    throw new Error(`register failed: ${registered.status} ${JSON.stringify(registered.body)}`);
  }

  const table = await a.get('/api/v1/game/table');
  if (table.status !== 200) {
    throw new Error(`table failed: ${table.status} ${JSON.stringify(table.body)}`);
  }

  return {
    agent: a,
    email,
    user: registered.body.data.user,
    seats: table.body.data.seats,
    round: table.body.data.round,
    config: table.body.data.config,
  };
};

export const getTable = async (host) => {
  const res = await host.agent.get('/api/v1/game/table');
  return res.body.data;
};

export const bet = (host, playerId, choice) =>
  host.agent.post('/api/v1/game/bets').send({ playerId, choice });

export const flip = (host, roundId) =>
  host.agent.post(`/api/v1/game/rounds/${roundId}/flip`).send();

export const balances = async (host) => {
  const { seats } = await getTable(host);
  return seats.reduce((acc, seat) => ({ ...acc, [seat.name]: seat.balance }), {});
};

export const totalBalance = async (host) => {
  const { seats } = await getTable(host);
  return Number(seats.reduce((sum, s) => sum + s.balance, 0).toFixed(2));
};

/**
 * Stakes every seat with the given sides and flips.
 * `choices` must have one entry per seat, e.g. ['HEADS','HEADS','TAILS','TAILS','TAILS'].
 */
export const playRound = async (host, choices) => {
  const { seats, round } = await getTable(host);
  if (choices.length !== seats.length) {
    throw new Error(`expected ${seats.length} choices, got ${choices.length}`);
  }

  for (const [i, choice] of choices.entries()) {
    const res = await bet(host, seats[i].id, choice);
    if (res.status !== 201) {
      throw new Error(`bet ${i} failed: ${res.status} ${JSON.stringify(res.body)}`);
    }
  }

  const settled = await flip(host, round.id);
  if (settled.status !== 200) {
    throw new Error(`flip failed: ${settled.status} ${JSON.stringify(settled.body)}`);
  }

  return settled.body.data;
};

export const objectId = () => new mongoose.Types.ObjectId().toString();
