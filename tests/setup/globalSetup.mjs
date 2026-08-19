import { writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

export const URI_FILE = path.join(os.tmpdir(), 'coinflip-jest-mongo-uri');

/**
 * A single-node in-memory replica set. It must be a replica set, not a plain
 * mongod, because settlement runs in multi-document transactions.
 *
 * Set MONGOMS_SYSTEM_BINARY to an existing mongod to skip the ~100MB download,
 * e.g. MONGOMS_SYSTEM_BINARY=$(which mongod).
 */
export default async () => {
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });

  const uri = replSet.getUri('coinflip_test');

  // globalTeardown gets a fresh module registry, so stash the instance globally.
  globalThis.__MONGO_REPLSET__ = replSet;

  // Workers are forked after this runs, so they inherit the variable. The file
  // is a fallback for runners that do not propagate env.
  process.env.MONGODB_URI = uri;
  writeFileSync(URI_FILE, uri);
};
