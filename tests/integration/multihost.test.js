import {
  bet, clearDatabase, connect, createHost, disconnect, getTable,
} from '../helpers/harness.js';

beforeAll(connect);
afterAll(disconnect);
beforeEach(clearDatabase);

/**
 * Regression tests for a migration bug: an older schema left a global
 * `{status:1}` unique partial index on rounds and a `{round:1,user:1}` unique
 * index on bets. Those made a second host's round impossible ("Duplicate
 * value") and collided on the second seat staked in any round.
 */
describe('multiple hosts (regression: stale unique indexes)', () => {
  it('gives every host their own open round at the same time', async () => {
    const alice = await createHost('alice');
    const bob = await createHost('bob');
    const carol = await createHost('carol');

    for (const host of [alice, bob, carol]) {
      const { round } = await getTable(host);
      expect(round.status).toBe('OPEN');
    }

    // Three distinct rounds coexisting — a global unique index would have made
    // the second and third fail with a duplicate key error.
    const ids = new Set([alice.round.id, bob.round.id, carol.round.id]);
    expect(ids.size).toBe(3);
  });

  it('lets hosts registering concurrently each get a round', async () => {
    const hosts = await Promise.all([
      createHost('c1'), createHost('c2'), createHost('c3'),
    ]);

    const ids = new Set();
    for (const host of hosts) {
      const { round, seats } = await getTable(host);
      ids.add(round.id);
      expect(seats).toHaveLength(5);
    }
    expect(ids.size).toBe(3);
  });

  it('stakes all five seats — the second seat must not collide', async () => {
    const host = await createHost();

    // The dropped {round:1,user:1} unique index would have rejected seat 2,
    // because new bets carry no `user` field at all.
    for (const [i, seat] of host.seats.entries()) {
      const res = await bet(host, seat.id, i % 2 ? 'TAILS' : 'HEADS');
      expect(res.status).toBe(201);
    }

    const { round } = await getTable(host);
    expect(round.betCount).toBe(5);
    expect(round.isFull).toBe(true);
  });

  it('keeps each host’s table and balances separate', async () => {
    const alice = await createHost('alice');
    const bob = await createHost('bob');

    await bet(alice, alice.seats[0].id, 'HEADS');

    const aliceTable = await getTable(alice);
    const bobTable = await getTable(bob);

    expect(aliceTable.seats[0].balance).toBe(90);
    expect(bobTable.seats[0].balance).toBe(100);
    expect(bobTable.round.betCount).toBe(0);

    // Seats belong to exactly one host.
    const aliceIds = aliceTable.seats.map((s) => s.id);
    const bobIds = bobTable.seats.map((s) => s.id);
    expect(aliceIds.filter((id) => bobIds.includes(id))).toHaveLength(0);
  });

  it('lets one host flip without disturbing another', async () => {
    const alice = await createHost('alice');
    const bob = await createHost('bob');

    for (const seat of alice.seats) await bet(alice, seat.id, 'HEADS');
    await bet(bob, bob.seats[0].id, 'TAILS');

    const settled = await alice.agent
      .post(`/api/v1/game/rounds/${alice.round.id}/flip`).send();
    expect(settled.status).toBe(200);

    // Bob's round is untouched and still open with his single stake.
    const bobTable = await getTable(bob);
    expect(bobTable.round.status).toBe('OPEN');
    expect(bobTable.round.betCount).toBe(1);
    expect(bobTable.round.id).toBe(bob.round.id);
  });
});
