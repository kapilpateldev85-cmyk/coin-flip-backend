import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from './logger.js';

mongoose.set('strictQuery', true);

/**
 * Strips credentials out of a connection string so it is safe to log.
 * A Mongo URI carries the database password, and driver errors happily quote
 * the whole URI — this keeps it out of log files and crash reports.
 */
export const redactUri = (uri) =>
  String(uri).replace(/^(mongodb(?:\+srv)?:\/\/)[^@/]*@/i, '$1***:***@');

const describeTarget = (uri) => {
  const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/i.exec(String(uri));
  return match ? match[1] : 'unknown host';
};

export const connectDB = async () => {
  // Lifecycle logging: these fire on later reconnects too, not just at boot.
  mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected'));
  mongoose.connection.on('reconnected', () => logger.info('MongoDB reconnected'));
  mongoose.connection.on('error', (err) =>
    logger.error(`MongoDB connection error: ${redactUri(err?.message ?? err)}`),
  );

  const host = describeTarget(env.MONGODB_URI);
  logger.info(`Connecting to MongoDB at ${host} ...`);

  try {
    await mongoose.connect(env.MONGODB_URI, {
      serverSelectionTimeoutMS: 15_000,
      maxPoolSize: 20,
      retryWrites: true,
    });
  } catch (err) {
    // Re-thrown with the URI scrubbed, and with the two causes that account for
    // nearly every Atlas connection failure.
    throw new Error(
      `Could not connect to MongoDB at ${host}: ${redactUri(err.message)}\n` +
        '  • Atlas: add this server\'s IP under Network Access (0.0.0.0/0 for a PaaS host)\n' +
        '  • Check the database user, and URL-encode special characters in the password',
    );
  }

  const { name: database } = mongoose.connection;
  logger.info(`MongoDB connected successfully — host: ${host}, database: ${database}`);

  await assertTransactionsSupported(database);

  return mongoose.connection;
};

/**
 * Settlement moves money across several documents atomically, which Mongo only
 * allows on a replica set (or sharded cluster). Fail here with a readable
 * message instead of at a player's first bet with a driver-level error.
 *
 * Atlas always satisfies this; a bare local `mongod` does not.
 */
const assertTransactionsSupported = async (database) => {
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });

  const isReplicaSet = Boolean(hello.setName);
  const isSharded = hello.msg === 'isdbgrid';

  if (!isReplicaSet && !isSharded) {
    throw new Error(
      'MongoDB is running as a standalone server, which cannot perform transactions. ' +
        'Use MongoDB Atlas, or start a local replica set: ' +
        'mongod --replSet rs0 --dbpath <path>  then  npm run init:rs',
    );
  }

  logger.info(
    isSharded
      ? 'Topology: sharded cluster — transactions available'
      : `Topology: replica set "${hello.setName}" — transactions available`,
  );

  // Easy to miss: with no database in the URI path, everything lands in "test".
  if (database === 'test') {
    logger.warn(
      'Using the default "test" database — add a database name to MONGODB_URI, ' +
        'e.g. mongodb+srv://.../coinflip?retryWrites=true',
    );
  }
};

export const disconnectDB = async () => {
  await mongoose.connection.close(false);
  logger.info('MongoDB connection closed');
};

/**
 * Wraps work in a multi-document transaction. Mongo retries transient
 * conflicts (write conflicts under concurrency) automatically here.
 */
export const withTransaction = async (fn) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
};
