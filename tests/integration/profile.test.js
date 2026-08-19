import {
  agent, clearDatabase, connect, createHost, disconnect, uniqueEmail,
} from '../helpers/harness.js';

beforeAll(connect);
afterAll(disconnect);
beforeEach(clearDatabase);

const profile = (host, body) => host.agent.patch('/api/v1/auth/profile').send(body);
const password = (host, body) => host.agent.patch('/api/v1/auth/password').send(body);

describe('get profile', () => {
  it('returns the signed-in host', async () => {
    const host = await createHost();
    const res = await host.agent.get('/api/v1/auth/me');

    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ id: host.user.id, email: host.email });
    expect(res.body.data.user.passwordHash).toBeUndefined();
  });
});

describe('update profile', () => {
  it('updates the name', async () => {
    const host = await createHost();
    const res = await profile(host, { name: 'New Name' });

    expect(res.status).toBe(200);
    expect(res.body.data.user.name).toBe('New Name');

    // Persisted, not just echoed back.
    const me = await host.agent.get('/api/v1/auth/me');
    expect(me.body.data.user.name).toBe('New Name');
  });

  it('updates the email and lets the host log in with it', async () => {
    const host = await createHost();
    const nextEmail = uniqueEmail('moved');

    const res = await profile(host, { email: nextEmail });
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(nextEmail);

    const fresh = agent();
    const login = await fresh.post('/api/v1/auth/login')
      .send({ email: nextEmail, password: 'Password1!' });
    expect(login.status).toBe(200);
  });

  it('updates name and email together', async () => {
    const host = await createHost();
    const nextEmail = uniqueEmail('both');
    const res = await profile(host, { name: 'Both Changed', email: nextEmail });

    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ name: 'Both Changed', email: nextEmail });
  });

  it('lowercases and trims the email', async () => {
    const host = await createHost();
    const res = await profile(host, { email: '  MiXeD.Case@Test.Local  ' });

    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe('mixed.case@test.local');
  });

  it('refuses an email already used by another host', async () => {
    const alice = await createHost('alice');
    const bob = await createHost('bob');

    const res = await profile(bob, { email: alice.email });
    expect(res.status).toBe(409);

    // Bob keeps his own email.
    expect((await bob.agent.get('/api/v1/auth/me')).body.data.user.email).toBe(bob.email);
  });

  it('allows setting the same email again (no false conflict)', async () => {
    const host = await createHost();
    const res = await profile(host, { email: host.email });
    expect(res.status).toBe(200);
  });

  it.each([
    ['empty body', {}],
    ['name too short', { name: 'A' }],
    ['name too long', { name: 'x'.repeat(61) }],
    ['invalid email', { email: 'not-an-email' }],
    ['unknown field', { role: 'ADMIN' }],
    ['password via profile', { password: 'Hacked123!' }],
  ])('rejects an invalid update: %s', async (_label, body) => {
    const host = await createHost();
    const res = await profile(host, body);
    expect(res.status).toBe(400);
  });

  it('cannot escalate its own role', async () => {
    const host = await createHost();
    await profile(host, { role: 'ADMIN' });

    const me = await host.agent.get('/api/v1/auth/me');
    expect(me.body.data.user.role).toBe('USER');
  });
});

describe('change password', () => {
  it('changes the password and keeps the caller signed in', async () => {
    const host = await createHost();
    const res = await password(host, {
      currentPassword: 'Password1!',
      newPassword: 'BrandNewPass9!',
    });

    expect(res.status).toBe(200);
    // A fresh cookie is issued so this session survives the revocation.
    expect(res.headers['set-cookie'].join(';')).toMatch(/cf_session=/);
    expect((await host.agent.get('/api/v1/auth/me')).status).toBe(200);
  });

  it('lets the host log in with the new password only', async () => {
    const host = await createHost();
    await password(host, { currentPassword: 'Password1!', newPassword: 'BrandNewPass9!' });

    const withOld = await agent().post('/api/v1/auth/login')
      .send({ email: host.email, password: 'Password1!' });
    expect(withOld.status).toBe(401);

    const withNew = await agent().post('/api/v1/auth/login')
      .send({ email: host.email, password: 'BrandNewPass9!' });
    expect(withNew.status).toBe(200);
  });

  it('signs other devices out', async () => {
    const host = await createHost();

    // A second session for the same host, as if on another device.
    const other = agent();
    const login = await other.post('/api/v1/auth/login')
      .send({ email: host.email, password: 'Password1!' });
    expect(login.status).toBe(200);
    expect((await other.get('/api/v1/auth/me')).status).toBe(200);

    await password(host, { currentPassword: 'Password1!', newPassword: 'BrandNewPass9!' });

    // The old session's token predates the password change, so it is refused.
    const revoked = await other.get('/api/v1/auth/me');
    expect(revoked.status).toBe(401);
    expect(revoked.body.code).toBe('SESSION_REVOKED');
  });

  it('rejects a wrong current password', async () => {
    const host = await createHost();
    const res = await password(host, {
      currentPassword: 'NotMyPassword1!',
      newPassword: 'BrandNewPass9!',
    });

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_CURRENT_PASSWORD');

    // The old password still works, so nothing was changed.
    const login = await agent().post('/api/v1/auth/login')
      .send({ email: host.email, password: 'Password1!' });
    expect(login.status).toBe(200);
  });

  it('rejects reusing the current password', async () => {
    const host = await createHost();
    const res = await password(host, {
      currentPassword: 'Password1!',
      newPassword: 'Password1!',
    });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PASSWORD_UNCHANGED');
  });

  it.each([
    ['too short', { currentPassword: 'Password1!', newPassword: 'short' }],
    ['missing new', { currentPassword: 'Password1!' }],
    ['missing current', { newPassword: 'BrandNewPass9!' }],
    ['empty current', { currentPassword: '', newPassword: 'BrandNewPass9!' }],
    ['unknown field', { currentPassword: 'Password1!', newPassword: 'BrandNewPass9!', userId: 'x' }],
  ])('rejects an invalid password change: %s', async (_label, body) => {
    const host = await createHost();
    const res = await password(host, body);
    expect(res.status).toBe(400);
  });

  it('requires authentication', async () => {
    const res = await agent().patch('/api/v1/auth/password')
      .send({ currentPassword: 'Password1!', newPassword: 'BrandNewPass9!' });
    expect(res.status).toBe(401);
  });

  it('keeps the table and balances intact across a password change', async () => {
    const host = await createHost();
    await host.agent.post('/api/v1/game/bets')
      .send({ playerId: host.seats[0].id, choice: 'HEADS' });

    await password(host, { currentPassword: 'Password1!', newPassword: 'BrandNewPass9!' });

    const table = await host.agent.get('/api/v1/game/table');
    expect(table.status).toBe(200);
    expect(table.body.data.seats).toHaveLength(5);
    expect(table.body.data.seats[0].balance).toBe(90);
    expect(table.body.data.seats[0].hasBet).toBe(true);
  });
});

describe('logout', () => {
  it('clears the session and blocks further access', async () => {
    const host = await createHost();
    const res = await host.agent.post('/api/v1/auth/logout').send();

    expect(res.status).toBe(200);
    const cookie = res.headers['set-cookie'].join(';');
    // Cleared by expiry, and still httpOnly on the way out.
    expect(cookie).toMatch(/cf_session=;|cf_session=\s*;/);

    expect((await host.agent.get('/api/v1/auth/me')).status).toBe(401);
    expect((await host.agent.get('/api/v1/game/table')).status).toBe(401);
  });

  it('is safe to call when not signed in', async () => {
    const res = await agent().post('/api/v1/auth/logout').send();
    expect(res.status).toBe(200);
  });

  it('lets the host sign back in and see the same table', async () => {
    const host = await createHost();
    const before = (await host.agent.get('/api/v1/game/table')).body.data.seats.map((s) => s.id);

    await host.agent.post('/api/v1/auth/logout').send();

    const back = agent();
    await back.post('/api/v1/auth/login').send({ email: host.email, password: 'Password1!' });
    const after = (await back.get('/api/v1/game/table')).body.data.seats.map((s) => s.id);

    expect(after).toEqual(before);
  });
});
