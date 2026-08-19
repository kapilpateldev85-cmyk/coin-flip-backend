import {
  balances, bet, clearDatabase, connect, createHost, disconnect, flip, getTable, playRound,
  totalBalance,
} from '../helpers/harness.js';

const START = 100;
const STAKE = 10;
const SEATS = 5;

beforeAll(connect);
afterAll(disconnect);
beforeEach(clearDatabase);

const cancel = (host, roundId) =>
  host.agent.post(`/api/v1/game/rounds/${roundId}/cancel`).send();

const reset = (host) => host.agent.post('/api/v1/game/table/reset').send();

describe('cancel the current round', () => {
  it('returns every stake placed so far', async () => {
    const host = await createHost();
    await bet(host, host.seats[0].id, 'HEADS');
    await bet(host, host.seats[1].id, 'TAILS');
    expect((await balances(host))['Player 1']).toBe(START - STAKE);

    const res = await cancel(host, host.round.id);
    expect(res.status).toBe(200);

    // Both staked players are whole again, untouched players unaffected.
    const after = await balances(host);
    expect(after['Player 1']).toBe(START);
    expect(after['Player 2']).toBe(START);
    expect(after['Player 3']).toBe(START);
  });

  it('opens a fresh empty round to play again', async () => {
    const host = await createHost();
    await bet(host, host.seats[0].id, 'HEADS');

    const res = await cancel(host, host.round.id);
    const { round, seats } = res.body.data;

    expect(round.id).not.toBe(host.round.id);
    expect(round.status).toBe('OPEN');
    expect(round.betCount).toBe(0);
    expect(round.pot).toBe(0);
    for (const seat of seats) expect(seat.hasBet).toBe(false);
  });

  it('works on an untouched round with no stakes', async () => {
    const host = await createHost();
    const res = await cancel(host, host.round.id);

    expect(res.status).toBe(200);
    expect(await totalBalance(host)).toBe(START * SEATS);
  });

  it('lets the host stake and cancel repeatedly without losing money', async () => {
    const host = await createHost();

    for (let i = 0; i < 3; i += 1) {
      const { round, seats } = await getTable(host);
      await bet(host, seats[0].id, 'HEADS');
      await bet(host, seats[1].id, 'TAILS');
      await cancel(host, round.id);
      expect(await totalBalance(host)).toBe(START * SEATS);
    }
  });

  it('refuses to cancel a round that was already flipped', async () => {
    const host = await createHost();
    const played = await playRound(host, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);
    const balancesAfterFlip = await balances(host);

    const res = await cancel(host, played.round.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ROUND_ALREADY_SETTLED');

    // The settled payouts must not be reversed.
    expect(await balances(host)).toEqual(balancesAfterFlip);
  });

  it('refuses a second cancel of the same round', async () => {
    const host = await createHost();
    await bet(host, host.seats[0].id, 'HEADS');
    await cancel(host, host.round.id);

    const again = await cancel(host, host.round.id);
    expect(again.status).toBe(409);
    expect(await totalBalance(host)).toBe(START * SEATS);
  });

  it('refunds exactly once under concurrent cancels', async () => {
    const host = await createHost();
    for (const seat of host.seats) await bet(host, seat.id, 'HEADS');

    const attempts = await Promise.all([
      cancel(host, host.round.id),
      cancel(host, host.round.id),
      cancel(host, host.round.id),
    ]);

    expect(attempts.filter((r) => r.status === 200).length).toBeGreaterThanOrEqual(1);
    // Double-refunding would put the table above its starting total.
    expect(await totalBalance(host)).toBe(START * SEATS);
  });

  it('cannot be flipped after being cancelled', async () => {
    const host = await createHost();
    for (const seat of host.seats) await bet(host, seat.id, 'HEADS');
    await cancel(host, host.round.id);

    const res = await flip(host, host.round.id);
    expect(res.status).toBe(409);
  });

  it('records the refund in the ledger', async () => {
    const host = await createHost();
    await bet(host, host.seats[0].id, 'HEADS');
    await cancel(host, host.round.id);

    const res = await host.agent.get('/api/v1/wallet/transactions?limit=50');
    const types = res.body.data.items.map((t) => t.type);
    expect(types).toContain('BET_CANCELLED');
  });

  it('cannot cancel another host’s round', async () => {
    const alice = await createHost('alice');
    const bob = await createHost('bob');
    await bet(alice, alice.seats[0].id, 'HEADS');

    const res = await cancel(bob, alice.round.id);
    expect(res.status).toBe(404);
    expect((await balances(alice))['Player 1']).toBe(START - STAKE);
  });

  it('keeps cancelled rounds out of the results history', async () => {
    const host = await createHost();
    await bet(host, host.seats[0].id, 'HEADS');
    await cancel(host, host.round.id);

    const res = await host.agent.get('/api/v1/game/rounds/history');
    expect(res.body.data.items).toHaveLength(0);
  });
});

describe('reset the table', () => {
  it('restores every player to the opening balance after wins and losses', async () => {
    const host = await createHost();
    await playRound(host, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);

    // Balances have diverged by now.
    const spread = Object.values(await balances(host));
    expect(new Set(spread).size).toBeGreaterThan(1);

    const res = await reset(host);
    expect(res.status).toBe(200);

    for (const balance of Object.values(await balances(host))) {
      expect(balance).toBe(START);
    }
  });

  it('cancels a round in progress and refunds it', async () => {
    const host = await createHost();
    await bet(host, host.seats[0].id, 'HEADS');
    await bet(host, host.seats[1].id, 'TAILS');

    const res = await reset(host);
    const { round, seats } = res.body.data;

    expect(round.betCount).toBe(0);
    expect(round.status).toBe('OPEN');
    for (const seat of seats) {
      expect(seat.balance).toBe(START);
      expect(seat.hasBet).toBe(false);
    }
  });

  it('leaves a fresh table ready to play immediately', async () => {
    const host = await createHost();
    await playRound(host, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);
    const { round } = (await reset(host)).body.data;

    // The new round is immediately playable.
    const { seats } = await getTable(host);
    for (const seat of seats) {
      const res = await bet(host, seat.id, 'HEADS');
      expect(res.status).toBe(201);
    }
    const settled = await flip(host, round.id);
    expect(settled.status).toBe(200);
  });

  it('is idempotent — resetting twice changes nothing further', async () => {
    const host = await createHost();
    await playRound(host, ['HEADS', 'TAILS', 'TAILS', 'TAILS', 'TAILS']);

    await reset(host);
    const first = await balances(host);
    await reset(host);

    expect(await balances(host)).toEqual(first);
  });

  it('explains the adjustment in the ledger rather than silently rewriting balances', async () => {
    const host = await createHost();
    await playRound(host, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);
    await reset(host);

    const res = await host.agent.get('/api/v1/wallet/transactions?limit=50');
    const adjustments = res.body.data.items.filter((t) => t.type === 'ADJUSTMENT');
    expect(adjustments.length).toBeGreaterThan(0);
    for (const a of adjustments) {
      expect(a.note).toMatch(/reset/i);
      expect(a.balanceAfter).toBe(START);
    }
  });

  it('keeps past rounds in history', async () => {
    const host = await createHost();
    await playRound(host, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);
    await reset(host);

    const res = await host.agent.get('/api/v1/game/rounds/history');
    expect(res.body.data.items).toHaveLength(1);
  });

  it('only resets the caller’s own table', async () => {
    const alice = await createHost('alice');
    const bob = await createHost('bob');
    await bet(bob, bob.seats[0].id, 'HEADS');

    await reset(alice);

    // Bob's stake is untouched.
    expect((await balances(bob))['Player 1']).toBe(START - STAKE);
    expect((await getTable(bob)).round.betCount).toBe(1);
  });

  it('requires authentication', async () => {
    const { client } = await import('../helpers/harness.js');
    const res = await client().post('/api/v1/game/table/reset').send();
    expect(res.status).toBe(401);
  });

  it('lets a broke table keep playing after a reset', async () => {
    const host = await createHost();

    // Drain seat 1 down near zero by repeatedly staking and losing/winning.
    for (let i = 0; i < 4; i += 1) {
      await playRound(host, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);
    }

    await reset(host);
    for (const balance of Object.values(await balances(host))) expect(balance).toBe(START);
    expect(await totalBalance(host)).toBe(START * SEATS);
  });
});
