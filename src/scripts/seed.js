/**
 * Seeds the host account from .env, plus its 5-seat table.
 *
 *   npm run seed                 create (or update) the SEED_* host + table
 *   npm run seed -- --reset      ALSO wipe all hosts, players, rounds, bets, ledger
 *   npm run seed -- --reset --force   allow --reset when NODE_ENV=production
 *
 * Safe by default: nothing is deleted unless you pass --reset. That matters
 * because MONGODB_URI may point at a live Atlas cluster.
 */
import { connectDB, disconnectDB } from '../config/db.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { Bet } from '../models/bet.model.js';
import { Player } from '../models/player.model.js';
import { Round } from '../models/round.model.js';
import { Transaction } from '../models/transaction.model.js';
import { User } from '../models/user.model.js';
import { ensureOpenRound } from '../modules/game/round.service.js';
import { ensurePlayers } from '../modules/game/table.service.js';
import { toDollars } from '../utils/money.js';

const args = process.argv.slice(2);
const RESET = args.includes('--reset');
const FORCE = args.includes('--force');

const run = async () => {
  if (!env.SEED_EMAIL || !env.SEED_PASSWORD) {
    logger.error(
      'SEED_EMAIL and SEED_PASSWORD are not set. Add them to .env:\n' +
        '  SEED_NAME=Table Host\n' +
        '  SEED_EMAIL=you@example.com\n' +
        '  SEED_PASSWORD=YourPassword123\n',
    );
    process.exit(1);
  }

  await connectDB();

  if (RESET) {
    if (env.isProd && !FORCE) {
      logger.error(
        'Refusing to --reset with NODE_ENV=production. This deletes every host, ' +
          'player, round, bet and ledger entry. Re-run with --force if you mean it.',
      );
      await disconnectDB();
      process.exit(1);
    }

    logger.warn('--reset: deleting all hosts, players, rounds, bets and ledger entries');
    const [users, players, rounds, bets, txns] = await Promise.all([
      User.deleteMany({}),
      Player.deleteMany({}),
      Round.deleteMany({}),
      Bet.deleteMany({}),
      Transaction.deleteMany({}),
    ]);
    logger.info(
      `Deleted ${users.deletedCount} hosts, ${players.deletedCount} players, ` +
        `${rounds.deletedCount} rounds, ${bets.deletedCount} bets, ${txns.deletedCount} ledger entries`,
    );
  }

  let user = await User.findOne({ email: env.SEED_EMAIL });

  if (user) {
    user.name = env.SEED_NAME;
    await user.setPassword(env.SEED_PASSWORD);
    await user.save();
    logger.info(`Updated existing host ${env.SEED_EMAIL} (password reset)`);
  } else {
    user = new User({ name: env.SEED_NAME, email: env.SEED_EMAIL });
    await user.setPassword(env.SEED_PASSWORD);
    await user.save();
    logger.info(`Created host ${env.SEED_EMAIL}`);
  }

  const players = await ensurePlayers(user._id);
  const round = await ensureOpenRound(user._id);

  logger.info('Seed complete');
  logger.info(`  login      : ${env.SEED_EMAIL}`);
  logger.info(`  password   : (the SEED_PASSWORD value in .env)`);
  logger.info(`  table      : ${players.length} seats`);
  for (const p of players) {
    logger.info(`    seat ${p.seat}: ${p.name} — $${toDollars(p.balanceCents)}`);
  }
  logger.info(`  stake      : $${env.BET_AMOUNT} per player`);
  logger.info(`  full pot   : $${env.BET_AMOUNT * env.PLAYERS_PER_ROUND}`);
  logger.info(`  open round : ${round._id}`);

  await disconnectDB();
};

run().catch(async (err) => {
  logger.error('Seed failed', err);
  await disconnectDB().catch(() => {});
  process.exit(1);
});
