import { agent, clearDatabase, connect, createHost, disconnect, uniqueEmail } from '../helpers/harness.js';

beforeAll(connect);
afterAll(disconnect);
beforeEach(clearDatabase);

const cookieFrom = (res) => (res.headers['set-cookie'] ?? []).join(';');

/**
 * The session cookie's flags decide whether a cross-site frontend can stay
 * signed in at all. A Lax cookie is simply never sent from vercel.app to an API
 * on onrender.com, which surfaces as "Authentication required" on every request
 * with no other clue.
 */
describe('session cookie flags', () => {
  it('is httpOnly and scoped to the whole API', async () => {
    const res = await agent().post('/api/v1/auth/register')
      .send({ name: 'Host', email: uniqueEmail(), password: 'Password1!' });

    const cookie = cookieFrom(res);
    expect(cookie).toMatch(/cf_session=/);
    // Unreadable from JS, so XSS cannot exfiltrate the session.
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\//i);
    expect(cookie).toMatch(/SameSite/i);
  });

  it('uses the configured SameSite policy', async () => {
    const { env } = await import('../../src/config/env.js');
    const res = await agent().post('/api/v1/auth/register')
      .send({ name: 'Host', email: uniqueEmail(), password: 'Password1!' });

    const cookie = cookieFrom(res);
    expect(cookie.toLowerCase()).toContain(`samesite=${env.cookieSameSite}`);
    // Secure must track the flag; a Secure cookie over plain http is dropped.
    expect(/secure/i.test(cookie)).toBe(env.cookieSecure);
  });

  it('never pairs SameSite=None with a non-Secure cookie', async () => {
    const { env } = await import('../../src/config/env.js');
    // Boot refuses this combination outright; assert the invariant holds here too.
    if (env.cookieSameSite === 'none') expect(env.cookieSecure).toBe(true);
  });

  it('clears the cookie with the same flags on logout', async () => {
    const host = await createHost();
    const res = await host.agent.post('/api/v1/auth/logout').send();

    const cookie = cookieFrom(res);
    expect(cookie).toMatch(/cf_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    // Mismatched flags would leave the original cookie in place.
    expect(cookie).toMatch(/SameSite/i);
  });

  it('rejects a request that arrives with no cookie', async () => {
    // Exactly the failure mode a Lax cookie produces cross-site.
    const res = await agent().get('/api/v1/game/table');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
    expect(res.body.message).toMatch(/authentication required/i);
  });
});
