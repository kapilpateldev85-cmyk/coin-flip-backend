import { ALLOWED_ORIGINS, isOriginAllowed } from '../../src/app.js';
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
 * The allowlist is hardcoded in src/app.js, so these assert the list itself and
 * the normalisation that makes a pasted URL (with its trailing slash) match.
 */
describe('ALLOWED_ORIGINS (hardcoded in src/app.js)', () => {
  it('includes the local dev origins and the deployed frontend', () => {
    expect(ALLOWED_ORIGINS).toEqual(expect.arrayContaining([
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'https://coin-flip-client.onrender.com',
    ]));
  });

  it('accepts a listed origin', () => {
    expect(isOriginAllowed('https://coin-flip-client.onrender.com')).toBe(true);
    expect(isOriginAllowed('http://localhost:3000')).toBe(true);
  });

  it('accepts a listed origin pasted with a trailing slash', () => {
    expect(isOriginAllowed('https://coin-flip-client.onrender.com/')).toBe(true);
  });

  it('accepts a missing origin (curl, health checks, server-to-server)', () => {
    expect(isOriginAllowed(undefined)).toBe(true);
    expect(isOriginAllowed('')).toBe(true);
  });

  it('rejects anything not on the list', () => {
    expect(isOriginAllowed('https://evil.example.com')).toBe(false);
    // A lookalike host must not pass.
    expect(isOriginAllowed('https://coin-flip-client.onrender.com.evil.com')).toBe(false);
    // Scheme is part of the origin.
    expect(isOriginAllowed('http://coin-flip-client.onrender.com')).toBe(false);
    // So is the port.
    expect(isOriginAllowed('http://localhost:3001')).toBe(false);
  });
});
