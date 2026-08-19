import {
  agent, clearDatabase, client, connect, createHost, disconnect, uniqueEmail,
} from '../helpers/harness.js';

beforeAll(connect);
afterAll(disconnect);
beforeEach(clearDatabase);

const register = (a, body) => a.post('/api/v1/auth/register').send(body);
const login = (a, body) => a.post('/api/v1/auth/login').send(body);

describe('registration', () => {
  it('creates a host, sets a session cookie and provisions the table', async () => {
    const a = agent();
    const res = await register(a, {
      name: 'Host', email: uniqueEmail(), password: 'Password1!',
    });

    expect(res.status).toBe(201);
    expect(res.body.data.user.email).toMatch(/@test\.local$/);

    const cookies = res.headers['set-cookie'].join(';');
    expect(cookies).toMatch(/cf_session=/);
    expect(cookies).toMatch(/HttpOnly/i);
    expect(cookies).toMatch(/SameSite/i);

    // The 5 seats exist straight after registering.
    const table = await a.get('/api/v1/game/table');
    expect(table.body.data.seats).toHaveLength(5);
  });

  it('never returns the password hash', async () => {
    const a = agent();
    const res = await register(a, { name: 'Host', email: uniqueEmail(), password: 'Password1!' });
    const raw = JSON.stringify(res.body);

    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(raw).not.toMatch(/\$2[aby]\$/);
  });

  it('rejects a duplicate email', async () => {
    const email = uniqueEmail();
    await register(agent(), { name: 'Alice', email, password: 'Password1!' });
    const second = await register(agent(), { name: 'Bob', email, password: 'Password1!' });

    expect(second.status).toBe(409);
  });

  it('treats email as case-insensitive', async () => {
    const email = uniqueEmail('Case');
    await register(agent(), { name: 'Alice', email: email.toLowerCase(), password: 'Password1!' });
    const dupe = await register(agent(), {
      name: 'Bob', email: email.toUpperCase(), password: 'Password1!',
    });
    expect(dupe.status).toBe(409);
  });

  it.each([
    ['password too short', { name: 'Alice', email: 'a@b.co', password: 'short' }],
    ['not an email', { name: 'Alice', email: 'not-an-email', password: 'Password1!' }],
    ['name too short', { name: 'A', email: 'a@b.co', password: 'Password1!' }],
    ['missing password', { name: 'Alice', email: 'a@b.co' }],
    ['missing email', { name: 'Alice', password: 'Password1!' }],
    ['extra field', { name: 'Alice', email: 'a@b.co', password: 'Password1!', role: 'ADMIN' }],
  ])('rejects invalid registration: %s', async (_label, body) => {
    const res = await register(agent(), body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('cannot self-assign the ADMIN role', async () => {
    const res = await register(agent(), {
      name: 'Sneaky', email: uniqueEmail(), password: 'Password1!', role: 'ADMIN',
    });
    // Strict schema rejects the field outright rather than ignoring it.
    expect(res.status).toBe(400);
  });
});

describe('login', () => {
  it('accepts correct credentials and issues a session', async () => {
    const email = uniqueEmail();
    await register(agent(), { name: 'Host', email, password: 'Password1!' });

    const a = agent();
    const res = await login(a, { email, password: 'Password1!' });
    expect(res.status).toBe(200);

    const me = await a.get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe(email);
  });

  it('rejects a wrong password', async () => {
    const email = uniqueEmail();
    await register(agent(), { name: 'Host', email, password: 'Password1!' });

    const res = await login(agent(), { email, password: 'WrongPassword1!' });
    expect(res.status).toBe(401);
  });

  it('gives an identical error for unknown email and wrong password', async () => {
    const email = uniqueEmail();
    await register(agent(), { name: 'Host', email, password: 'Password1!' });

    const wrongPassword = await login(agent(), { email, password: 'WrongPassword1!' });
    const unknownEmail = await login(agent(), {
      email: 'nobody@test.local', password: 'WrongPassword1!',
    });

    // Differing messages would let an attacker enumerate registered accounts.
    expect(wrongPassword.status).toBe(unknownEmail.status);
    expect(wrongPassword.body.message).toBe(unknownEmail.body.message);
  });

  it('is case-insensitive on the email', async () => {
    const email = uniqueEmail('Mixed');
    await register(agent(), { name: 'Host', email, password: 'Password1!' });

    const res = await login(agent(), { email: email.toUpperCase(), password: 'Password1!' });
    expect(res.status).toBe(200);
  });
});

describe('session', () => {
  it('rejects an anonymous /auth/me', async () => {
    const res = await client().get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
  });

  it('rejects a forged session cookie', async () => {
    const res = await client()
      .get('/api/v1/auth/me')
      .set('Cookie', 'cf_session=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.bad-signature');

    expect(res.status).toBe(401);
  });

  it('rejects a token signed with the wrong secret', async () => {
    const jwt = (await import('jsonwebtoken')).default;
    const forged = jwt.sign({ sub: '507f1f77bcf86cd799439011' }, 'not-the-real-secret', {
      issuer: 'coin-flip-api',
    });

    const res = await client().get('/api/v1/auth/me').set('Cookie', `cf_session=${forged}`);
    expect(res.status).toBe(401);
  });

  it('rejects a validly signed token for a deleted user', async () => {
    const host = await createHost();
    const { User } = await import('../../src/models/user.model.js');
    await User.deleteMany({});

    const res = await host.agent.get('/api/v1/auth/me');
    expect(res.status).toBe(401);
  });

  it('clears the session on logout', async () => {
    const host = await createHost();
    expect((await host.agent.get('/api/v1/auth/me')).status).toBe(200);

    const out = await host.agent.post('/api/v1/auth/logout').send();
    expect(out.status).toBe(200);

    expect((await host.agent.get('/api/v1/auth/me')).status).toBe(401);
  });
});
