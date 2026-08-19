import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Pins the environment for tests BEFORE any source module (and therefore
 * dotenv) is imported. dotenv does not overwrite variables that are already
 * set, so setting MONGODB_URI here is what guarantees the real .env — and the
 * live Atlas cluster in it — is never used by the test suite.
 */
if (!process.env.MONGODB_URI) {
  try {
    process.env.MONGODB_URI = readFileSync(
      path.join(os.tmpdir(), 'coinflip-jest-mongo-uri'),
      'utf8',
    ).trim();
  } catch {
    throw new Error('In-memory Mongo URI missing — globalSetup did not run');
  }
}

if (!/127\.0\.0\.1|localhost/.test(process.env.MONGODB_URI)) {
  throw new Error(
    'Refusing to run tests against a non-local database. ' +
      'MONGODB_URI must point at the in-memory replica set.',
  );
}

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-value-that-is-long-enough-to-pass-validation-000000';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = 'http://localhost:3000,http://127.0.0.1:3000';

// Fixed game economics so assertions can use literal numbers.
process.env.BET_AMOUNT = '10';
process.env.PAYOUT_MULTIPLIER = '2';
process.env.SIGNUP_BONUS = '100';
process.env.TIE_MIN_PARTICIPANTS = '2';

// The suite intentionally hammers endpoints; limits are exercised in a
// dedicated test that overrides these.
process.env.RATE_LIMIT_AUTH_MAX = '100000';
process.env.RATE_LIMIT_ACTION_MAX = '100000';
process.env.RATE_LIMIT_GLOBAL_MAX = '100000';

// Keep the reporter readable.
process.env.LOG_SILENT = 'true';
