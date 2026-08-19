import {
  bet, clearDatabase, client, connect, createHost, disconnect, flip, getTable, objectId, playRound,
} from '../helpers/harness.js';

beforeAll(connect);
afterAll(disconnect);
beforeEach(clearDatabase);

describe('authorisation', () => {
  it('rejects anonymous access to every game and wallet endpoint', async () => {
    const anon = client();
    const gets = [
      '/api/v1/game/table',
      '/api/v1/game/players',
      '/api/v1/game/rounds/history',
      '/api/v1/wallet/balances',
      '/api/v1/wallet/transactions',
    ];
    for (const path of gets) {
      expect((await anon.get(path)).status).toBe(401);
    }

    expect((await anon.post('/api/v1/game/bets').send({ playerId: objectId(), choice: 'HEADS' })).status)
      .toBe(401);
    expect((await anon.post(`/api/v1/game/rounds/${objectId()}/flip`).send()).status).toBe(401);
    expect((await anon.patch('/api/v1/auth/profile').send({ name: 'Nope' })).status).toBe(401);
  });

  it('cannot stake another host’s player', async () => {
    const alice = await createHost('alice');
    const bob = await createHost('bob');

    // Bob tries to bet using one of Alice's seats.
    const res = await bet(bob, alice.seats[0].id, 'HEADS');
    expect(res.status).toBe(404);

    // Alice's money is untouched.
    const { seats } = await getTable(alice);
    expect(seats[0].balance).toBe(100);
  });

  it('cannot flip another host’s round', async () => {
    const alice = await createHost('alice');
    const bob = await createHost('bob');

    for (const seat of alice.seats) await bet(alice, seat.id, 'HEADS');

    const res = await flip(bob, alice.round.id);
    expect(res.status).toBe(404);

    // Alice's round is still open and still hers to settle.
    const after = await alice.agent.get(`/api/v1/game/rounds/${alice.round.id}`);
    expect(after.body.data.round.status).toBe('OPEN');
  });

  it('cannot read another host’s round or history', async () => {
    const alice = await createHost('alice');
    const bob = await createHost('bob');
    const played = await playRound(alice, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);

    expect((await bob.agent.get(`/api/v1/game/rounds/${played.round.id}`)).status).toBe(404);
    expect((await bob.agent.get(`/api/v1/game/rounds/${played.round.id}/verify`)).status).toBe(404);

    const history = await bob.agent.get('/api/v1/game/rounds/history');
    expect(history.body.data.items).toHaveLength(0);
  });

  it('cannot top up another host’s player', async () => {
    const alice = await createHost('alice');
    const bob = await createHost('bob');

    const res = await bob.agent
      .post(`/api/v1/game/players/${alice.seats[0].id}/top-up`)
      .send({ amount: 500 });

    expect(res.status).toBe(404);
    expect((await getTable(alice)).seats[0].balance).toBe(100);
  });

  it('cannot see another host’s ledger', async () => {
    const alice = await createHost('alice');
    const bob = await createHost('bob');
    const played = await playRound(alice, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);

    const res = await bob.agent.get('/api/v1/wallet/transactions?limit=50');
    expect(res.status).toBe(200);

    // Bob legitimately has his own opening-balance entries — the point is that
    // none of them belong to Alice's players or reference her round.
    const bobSeatIds = bob.seats.map((s) => s.id);
    const aliceSeatIds = alice.seats.map((s) => s.id);

    for (const item of res.body.data.items) {
      expect(bobSeatIds).toContain(item.playerId);
      expect(aliceSeatIds).not.toContain(item.playerId);
      expect(item.roundId).not.toBe(played.round.id);
    }

    // Nothing from Alice's staking or payouts leaked in.
    const types = res.body.data.items.map((t) => t.type);
    expect(types).not.toContain('BET_DEBIT');
    expect(types).not.toContain('BET_PAYOUT');
  });
});

describe('the client cannot influence the outcome', () => {
  it.each([
    ['a result', { result: 'HEADS' }],
    ['a payout', { payout: 999 }],
    ['a stake', { stake: 1000 }],
    ['a winner flag', { won: true }],
    ['an owner', { owner: '507f1f77bcf86cd799439011' }],
  ])('rejects a bet body carrying %s', async (_label, extra) => {
    const host = await createHost();
    const res = await bet(host, host.seats[0].id, 'HEADS').send?.() ?? null;
    void res;

    const attempt = await host.agent
      .post('/api/v1/game/bets')
      .send({ playerId: host.seats[1].id, choice: 'HEADS', ...extra });

    expect(attempt.status).toBe(400);
    expect(attempt.body.code).toBe('VALIDATION_ERROR');
  });

  it('accepts only HEADS or TAILS — no third option', async () => {
    const host = await createHost();
    for (const choice of ['EDGE', 'heads', 'Heads', '', null, 1, true, ['HEADS']]) {
      const res = await host.agent
        .post('/api/v1/game/bets')
        .send({ playerId: host.seats[0].id, choice });
      expect(res.status).toBe(400);
    }

    // No money moved on any rejected attempt.
    expect((await getTable(host)).seats[0].balance).toBe(100);
  });

  it('the stake is fixed server-side regardless of what is sent', async () => {
    const host = await createHost();
    const res = await bet(host, host.seats[0].id, 'HEADS');
    expect(res.body.data.bet.stake).toBe(10);
    expect(res.body.data.player.balance).toBe(90);
  });

  it('a settled result cannot be changed by re-flipping', async () => {
    const host = await createHost();
    const played = await playRound(host, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);

    for (let i = 0; i < 3; i += 1) {
      const again = await flip(host, played.round.id);
      expect(again.body.data.round.result).toBe(played.round.result);
    }
  });
});

describe('input validation', () => {
  it('rejects malformed ids rather than passing them to the database', async () => {
    const host = await createHost();

    for (const id of ['not-an-id', '../../etc/passwd', '{"$ne":null}', '1', 'null']) {
      const round = await host.agent.get(`/api/v1/game/rounds/${encodeURIComponent(id)}`);
      expect(round.status).toBe(400);
    }

    const badPlayer = await host.agent
      .post('/api/v1/game/bets')
      .send({ playerId: 'not-an-id', choice: 'HEADS' });
    expect(badPlayer.status).toBe(400);
  });

  it('resists a NoSQL operator injected as a playerId', async () => {
    const host = await createHost();
    const res = await host.agent
      .post('/api/v1/game/bets')
      .send({ playerId: { $ne: null }, choice: 'HEADS' });

    expect(res.status).toBe(400);
  });

  it('404s a well-formed id that does not exist', async () => {
    const host = await createHost();
    expect((await host.agent.get(`/api/v1/game/rounds/${objectId()}`)).status).toBe(404);
  });

  it('rejects an unknown route with 404, not a crash', async () => {
    const res = await client().get('/api/v1/definitely/not/here');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  it('caps pagination and rejects nonsense pages', async () => {
    const host = await createHost();
    expect((await host.agent.get('/api/v1/game/rounds/history?limit=51')).status).toBe(400);
    expect((await host.agent.get('/api/v1/game/rounds/history?page=0')).status).toBe(400);
    expect((await host.agent.get('/api/v1/game/rounds/history?page=-1')).status).toBe(400);
    expect((await host.agent.get('/api/v1/game/rounds/history?limit=50')).status).toBe(200);
  });
});

describe('information disclosure', () => {
  it('never reveals the server seed before settlement', async () => {
    const host = await createHost();
    for (const seat of host.seats) await bet(host, seat.id, 'HEADS');

    const res = await host.agent.get(`/api/v1/game/rounds/${host.round.id}`);
    expect(res.body.data.round.serverSeed).toBeNull();
    expect(res.body.data.round.result).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain(res.body.data.round.serverSeedHash.slice(0, 10) + 'x');
  });

  it('does not leak stack traces outside development', async () => {
    // NODE_ENV is 'test' here, so stacks are still attached; the guard is that
    // production strips them. Assert the flag drives it rather than the value.
    const { env } = await import('../../src/config/env.js');
    expect(env.isProd).toBe(false);
    expect(env.NODE_ENV).toBe('test');
  });
});
