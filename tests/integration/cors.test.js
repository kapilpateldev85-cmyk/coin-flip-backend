import { isOriginAllowed } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { clearDatabase, client, connect, disconnect } from '../helpers/harness.js';

beforeAll(connect);
afterAll(disconnect);
beforeEach(clearDatabase);

/**
 * CORS is what lets the deployed frontend talk to this API at all, and a
 * misconfigured origin looks exactly like "login silently does nothing".
 * The allowlist under test is set in tests/setup/testEnv.mjs.
 */
describe('CORS allowlist', () => {
  it('allows a configured origin and echoes it back', async () => {
    const res = await client()
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:3000');

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    // Required for cookie auth: a wildcard origin cannot be used with credentials.
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('treats 127.0.0.1 and localhost as the distinct origins they are', async () => {
    const res = await client()
      .get('/api/v1/health')
      .set('Origin', 'http://127.0.0.1:3000');

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://127.0.0.1:3000');
  });

  it('rejects an unknown origin with 403, not 500', async () => {
    const res = await client()
      .get('/api/v1/health')
      .set('Origin', 'https://evil.example.com');

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CORS_REJECTED');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers the preflight for an allowed origin', async () => {
    const res = await client()
      .options('/api/v1/game/bets')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type');

    expect([200, 204]).toContain(res.status);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
  });

  it('allows same-origin / non-browser callers that send no Origin header', async () => {
    // curl, health checks and server-to-server calls have no Origin.
    const res = await client().get('/api/v1/health');
    expect(res.status).toBe(200);
  });
});

/**
 * The allowlist comes from CORS_ORIGIN in .env, so these assert the parsing of
 * that variable and the matching rules applied to it.
 */
describe('CORS_ORIGIN allowlist (from .env)', () => {
  it('parses the configured list, trimming whitespace', () => {
    expect(env.corsOrigins).toEqual([
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'https://app.example.com',
      'https://preview-*.example.dev',
    ]);
  });

  it('matches a wildcard entry, so rotating preview URLs keep working', () => {
    // Vercel mints a new hostname per deployment; the wildcard covers them
    // without re-editing .env every time.
    expect(isOriginAllowed('https://preview-abc123.example.dev')).toBe(true);
    expect(isOriginAllowed('https://preview-git-main-someone.example.dev')).toBe(true);
  });

  it('keeps a wildcard scoped to its own host pattern', () => {
    // Must not become a blanket "any subdomain" or "any host" rule.
    expect(isOriginAllowed('https://other.example.dev')).toBe(false);
    expect(isOriginAllowed('https://preview-abc.example.dev.evil.com')).toBe(false);
    expect(isOriginAllowed('http://preview-abc.example.dev')).toBe(false);
    // A wildcard must never cross a path separator.
    expect(isOriginAllowed('https://preview-a/b.example.dev')).toBe(false);
  });

  it('accepts every configured origin', () => {
    for (const origin of env.corsOrigins) {
      expect(isOriginAllowed(origin)).toBe(true);
    }
  });

  it('accepts an origin pasted with a trailing slash', () => {
    expect(isOriginAllowed('https://app.example.com/')).toBe(true);
  });

  it('accepts a missing origin (curl, health checks, server-to-server)', () => {
    expect(isOriginAllowed(undefined)).toBe(true);
    expect(isOriginAllowed('')).toBe(true);
  });

  it('rejects anything not configured', () => {
    expect(isOriginAllowed('https://evil.example.com')).toBe(false);
    // A lookalike host must not pass.
    expect(isOriginAllowed('https://app.example.com.evil.com')).toBe(false);
    // Scheme is part of the origin.
    expect(isOriginAllowed('http://app.example.com')).toBe(false);
    // So is the port.
    expect(isOriginAllowed('http://localhost:3001')).toBe(false);
  });
});
