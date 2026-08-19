/**
 * Brings a database created by an older schema version in line with the current
 * models.
 *
 *   npm run migrate            sync indexes only (safe, no data touched)
 *   npm run migrate -- --clean ALSO delete documents from the old schema
 *
 * Why this exists: Mongoose's autoIndex creates missing indexes but never drops
 * obsolete ones. When the data model changed (rounds/bets became owner-scoped
 * with Player seats), the old unique indexes stayed behind and kept enforcing
 * rules that no longer apply — e.g. a global "one OPEN round" constraint that
 * stopped a second host from getting a round at all.
 *
 * `syncIndexes()` reconciles both directions: it drops indexes the schema no
 * longer declares and builds the ones it does. Dropping an index destroys no
 * data and can be rebuilt, so the default mode is safe to run any time.
 */
import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../config/db.js';
import { logger } from '../config/logger.js';
import { Bet } from '../models/bet.model.js';
import { Player } from '../models/player.model.js';
import { Round } from '../models/round.model.js';
import { Transaction } from '../models/transaction.model.js';
import { User } from '../models/user.model.js';

const CLEAN = process.argv.slice(2).includes('--clean');

const MODELS = [
  ['users', User],
  ['players', Player],
  ['rounds', Round],
  ['bets', Bet],
  ['transactions', Transaction],
];

// Documents that predate the owner/player fields. They are invisible to the
// app (every query is owner-scoped) but they cannot be used either.
const LEGACY_FILTERS = [
  ['rounds', Round, { owner: { $exists: false } }],
  ['bets', Bet, { player: { $exists: false } }],
  ['transactions', Transaction, { player: { $exists: false } }],
];

const run = async () => {
  await connectDB();

  logger.info('Syncing indexes with the current schema…');
  let droppedTotal = 0;

  for (const [name, Model] of MODELS) {
    const before = await Model.collection.indexes().catch(() => []);
    // syncIndexes returns the names of indexes it dropped.
    const dropped = await Model.syncIndexes();
    const after = await Model.collection.indexes();

    droppedTotal += dropped.length;
    logger.info(
      `  ${name}: ${before.length} -> ${after.length} indexes` +
        (dropped.length ? ` (dropped ${dropped.join(', ')})` : ''),
    );
  }

  logger.info(
    droppedTotal
      ? `Removed ${droppedTotal} obsolete index(es).`
      : 'No obsolete indexes found.',
  );

  logger.info('');
  logger.info('Legacy documents from the previous schema:');
  let legacyTotal = 0;

  for (const [name, Model, filter] of LEGACY_FILTERS) {
    const count = await Model.countDocuments(filter);
    legacyTotal += count;
    logger.info(`  ${name}: ${count}`);
  }

  if (legacyTotal === 0) {
    logger.info('Nothing to clean.');
  } else if (!CLEAN) {
    logger.info('');
    logger.info(
      `${legacyTotal} legacy document(s) remain. They are harmless — every query ` +
        'is owner-scoped, so the app cannot see them. Re-run with --clean to delete them.',
    );
  } else {
    logger.warn('--clean: deleting legacy documents');
    for (const [name, Model, filter] of LEGACY_FILTERS) {
      const { deletedCount } = await Model.deleteMany(filter);
      logger.info(`  ${name}: deleted ${deletedCount}`);
    }
  }

  logger.info('');
  logger.info('Migration complete.');
  await disconnectDB();
};

run().catch(async (err) => {
  logger.error('Migration failed', err);
  await mongoose.connection.close().catch(() => {});
  process.exit(1);
});
