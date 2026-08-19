/**
 * Initiates a single-node replica set on a SELF-HOSTED local mongod.
 *
 * Not needed for MongoDB Atlas — Atlas clusters are already replica sets. This
 * exists only so a local `mongod` can run the multi-document transactions the
 * wallet/settlement logic depends on.
 *
 * Idempotent: re-running on an initialised set is a no-op.
 *
 *   node src/scripts/init-replica-set.js [host:port] [replicaSetName]
 *
 * The set name must match the one mongod was started with (--replSet) and the
 * `replicaSet=` value in MONGODB_URI, or mongod rejects the initiate.
 */
import { MongoClient } from 'mongodb';

const hostPort = process.argv[2] ?? '127.0.0.1:27017';
const REPL_SET = process.argv[3] ?? process.env.REPL_SET ?? 'rs0';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const run = async () => {
  // directConnection is required: the driver must not try to discover a
  // topology that does not exist yet.
  const client = new MongoClient(`mongodb://${hostPort}/?directConnection=true`, {
    serverSelectionTimeoutMS: 15_000,
  });

  await client.connect();
  const admin = client.db('admin');

  try {
    await admin.command({
      replSetInitiate: {
        _id: REPL_SET,
        members: [{ _id: 0, host: hostPort }],
      },
    });
    console.log(`Replica set ${REPL_SET} initiated`);
  } catch (err) {
    if (err.codeName === 'AlreadyInitialized') {
      console.log(`Replica set ${REPL_SET} already initialised`);
    } else {
      throw err;
    }
  }

  // Wait for this member to actually become PRIMARY; writes fail until it is.
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const status = await admin.command({ hello: 1 });
    if (status.isWritablePrimary) {
      console.log('Replica set is PRIMARY and accepting writes');
      await client.close();
      return;
    }
    await sleep(500);
  }

  await client.close();
  throw new Error('Replica set did not reach PRIMARY in time');
};

run().catch((err) => {
  console.error('Replica set init failed:', err.message);
  process.exit(1);
});
