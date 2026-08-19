/**
 * Jest against native ESM — `transform: {}` disables Babel entirely, so the
 * source runs exactly as Node runs it in production. The `--experimental-vm-modules`
 * flag that this requires is set in the npm scripts.
 */
export default {
  testEnvironment: 'node',
  transform: {},

  // Spins up one in-memory replica set for the whole run (transactions need a
  // replica set) and tears it down after. Your real database is never touched.
  globalSetup: '<rootDir>/tests/setup/globalSetup.mjs',
  globalTeardown: '<rootDir>/tests/setup/globalTeardown.mjs',

  // Runs before each test file imports anything, so config/env.js sees test
  // values. dotenv does not override already-set vars, which is what keeps the
  // real .env (and its Atlas URI) out of the test run.
  setupFiles: ['<rootDir>/tests/setup/testEnv.mjs'],

  testMatch: ['<rootDir>/tests/**/*.test.js'],
  testTimeout: 30_000,

  // Integration tests share one database; parallel workers would fight over the
  // single OPEN round.
  maxWorkers: 1,

  collectCoverageFrom: [
    'src/**/*.js',
    '!src/server.js',
    '!src/scripts/**',
  ],
  coverageReporters: ['text-summary', 'text'],

  clearMocks: true,
  restoreMocks: true,
  verbose: true,
};
