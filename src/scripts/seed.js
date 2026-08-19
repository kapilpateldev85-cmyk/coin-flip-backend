/**
 * Seeds the login user defined in .env so you have an account to sign in with.
 *
 *   npm run seed                 create (or update) the SEED_* user
 *   npm run seed -- --reset      ALSO wipe all users, rounds, bets and ledger
 *   npm run seed -- --reset --force   allow --reset when NODE_ENV=production
 *
 * Safe by default: it never deletes anything unless you pass --reset. That
 * matters because MONGODB_URI may well point at a live Atlas cluster.
 *
 * Re-running is idempotent — an existing user has their name, password and
 * balance reset to the .env values rather than erroring, so this doubles as a
 * "reset my password" command.
 */
import { connectDB, disconnectDB } from '../config/db.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { TXN_TYPE } from '../constants/index.js';
import { Bet } from '../models/bet.model.js';
import { Round } from '../models/round.model.js';
import { Transaction } from '../models/transaction.model.js';
import { User } from '../models/user.model.js';
import { ensureOpenRound } from '../modules/game/round.service.js';
import { toCents, toDollars } from '../utils/money.js';

const args = process.argv.slice(2);
const RESET = args.includes('--reset');
const FORCE = args.includes('--force');

const run = async () => {
  if (!env.SEED_EMAIL || !env.SEED_PASSWORD) {
    logger.error(
      'SEED_EMAIL and SEED_PASSWORD are not set. Add them to .env:\n' +
        '  SEED_NAME=Demo Player\n' +
        '  SEED_EMAIL=you@example.com\n' +
        '  SEED_PASSWORD=YourPassword123\n',
    );
    process.exit(1);
  }

  await connectDB();

  if (RESET) {
    if (env.isProd && !FORCE) {
      logger.error(
        'Refusing to --reset with NODE_ENV=production. This deletes every user, ' +
          'round, bet and ledger entry. Re-run with --force if you really mean it.',
      );
      await disconnectDB();
      process.exit(1);
    }

    logger.warn('--reset: deleting all users, rounds, bets and ledger entries');
    const [users, rounds, bets, txns] = await Promise.all([
      User.deleteMany({}),
      Round.deleteMany({}),
      Bet.deleteMany({}),
      Transaction.deleteMany({}),
    ]);
    logger.info(
      `Deleted ${users.deletedCount} users, ${rounds.deletedCount} rounds, ` +
        `${bets.deletedCount} bets, ${txns.deletedCount} ledger entries`,
    );
  }

  const balanceCents = toCents(env.SEED_BALANCE ?? env.SIGNUP_BONUS);
  const existing = await User.findOne({ email: env.SEED_EMAIL });

  if (existing) {
    existing.name = env.SEED_NAME;
    existing.balanceCents = balanceCents;
    await existing.setPassword(env.SEED_PASSWORD);
    await existing.save();
    logger.info(`Updated existing user ${env.SEED_EMAIL} (password and balance reset)`);
  } else {
    const user = new User({
      name: env.SEED_NAME,
      email: env.SEED_EMAIL,
      balanceCents,
    });
    await user.setPassword(env.SEED_PASSWORD);
    await user.save();

    // Mirror the credit in the ledger so the balance is explainable, matching
    // what registration through the API would have recorded.
    if (balanceCents > 0) {
      await Transaction.create({
        user: user._id,
        type: TXN_TYPE.SIGNUP_BONUS,
        amountCents: balanceCents,
        balanceAfterCents: balanceCents,
        idempotencyKey: `signup:${user._id}`,
        note: 'Seeded starting balance',
      });
    }
    logger.info(`Created user ${env.SEED_EMAIL}`);
  }

  const round = await ensureOpenRound();

  logger.info('Seed complete');
  logger.info(`  login    : ${env.SEED_EMAIL}`);
  logger.info(`  password : (the SEED_PASSWORD value in .env)`);
  logger.info(`  balance  : $${toDollars(balanceCents)}`);
  logger.info(`  open round: ${round._id}`);
  logger.info('');
  logger.info(
    'Note: the tie rule (all players on the same side) needs 2+ players in one ' +
      'round — register a second account in the app to try it.',
  );

  await disconnectDB();
};

run().catch(async (err) => {
  logger.error('Seed failed', err);
  await disconnectDB().catch(() => {});
  process.exit(1);
});
