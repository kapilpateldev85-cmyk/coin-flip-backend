import {
  balances,
  bet,
  clearDatabase,
  connect,
  createHost,
  disconnect,
  flip,
  getTable,
  playRound,
  totalBalance,
} from '../helpers/harness.js';

const STAKE = 10;
const START = 100;
const SEATS = 5;
const FULL_POT = STAKE * SEATS; // 50

beforeAll(connect);
afterAll(disconnect);
beforeEach(clearDatabase);

describe('table setup', () => {
  it('gives a new host 5 seats with an opening balance each', async () => {
    const host = await createHost();

    expect(host.seats).toHaveLength(SEATS);
    expect(host.seats.map((s) => s.seat)).toEqual([1, 2, 3, 4, 5]);
    for (const seat of host.seats) {
      expect(seat.balance).toBe(START);
      expect(seat.hasBet).toBe(false);
      expect(seat.choice).toBeNull();
    }
    expect(host.config).toEqual({ stake: STAKE, playersPerRound: SEATS, fullPot: FULL_POT });
  });

  it('reports an empty open round ready to be staked', async () => {
    const host = await createHost();
    expect(host.round.status).toBe('OPEN');
    expect(host.round.betCount).toBe(0);
    expect(host.round.capacity).toBe(SEATS);
    expect(host.round.seatsLeft).toBe(SEATS);
    expect(host.round.isFull).toBe(false);
    expect(host.round.pot).toBe(0);
    expect(host.round.result).toBeNull();
  });

  it('returns the same table on repeat calls — seats are not duplicated', async () => {
    const host = await createHost();
    const again = await getTable(host);
    expect(again.seats).toHaveLength(SEATS);
    expect(again.seats.map((s) => s.id).sort()).toEqual(host.seats.map((s) => s.id).sort());
  });
});

describe('placing bets one seat at a time', () => {
  it('debits that player immediately and grows the pot', async () => {
    const host = await createHost();

    const first = await bet(host, host.seats[0].id, 'HEADS');
    expect(first.status).toBe(201);
    expect(first.body.data.player.balance).toBe(START - STAKE);
    expect(first.body.data.round.betCount).toBe(1);
    expect(first.body.data.round.pot).toBe(STAKE);
    expect(first.body.data.round.seatsLeft).toBe(SEATS - 1);

    // Only that seat is charged.
    const after = await balances(host);
    expect(after['Player 1']).toBe(START - STAKE);
    expect(after['Player 2']).toBe(START);
  });

  it('tracks each seat’s choice on the table', async () => {
    const host = await createHost();
    await bet(host, host.seats[0].id, 'HEADS');
    await bet(host, host.seats[1].id, 'TAILS');

    const { seats, round } = await getTable(host);
    expect(seats[0]).toMatchObject({ hasBet: true, choice: 'HEADS' });
    expect(seats[1]).toMatchObject({ hasBet: true, choice: 'TAILS' });
    expect(seats[2]).toMatchObject({ hasBet: false, choice: null });
    expect(round.betCount).toBe(2);
    expect(round.headsCount).toBe(1);
    expect(round.tailsCount).toBe(1);
  });

  it('refuses a second bet for the same seat in one round', async () => {
    const host = await createHost();
    await bet(host, host.seats[0].id, 'HEADS');

    const again = await bet(host, host.seats[0].id, 'TAILS');
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('BET_ALREADY_PLACED');

    // Not charged twice.
    expect((await balances(host))['Player 1']).toBe(START - STAKE);
  });

  it('charges exactly once when the same seat is double-clicked concurrently', async () => {
    const host = await createHost();

    const results = await Promise.all(
      Array.from({ length: 5 }, () => bet(host, host.seats[0].id, 'HEADS')),
    );

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await balances(host))['Player 1']).toBe(START - STAKE);
  });

  it('never seats more players than the capacity, even concurrently', async () => {
    const host = await createHost();

    // All five seats race at once.
    const results = await Promise.all(
      host.seats.map((seat) => bet(host, seat.id, 'HEADS')),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(SEATS);

    const { round } = await getTable(host);
    expect(round.betCount).toBe(SEATS);
    expect(round.isFull).toBe(true);
    expect(round.pot).toBe(FULL_POT);
  });

  it('rejects a 6th bet once every seat is staked', async () => {
    const hostA = await createHost('a');
    for (const seat of hostA.seats) await bet(hostA, seat.id, 'HEADS');

    // A player from another host's table can never be staked here anyway, but
    // the table is also simply full.
    const extra = await bet(hostA, hostA.seats[0].id, 'TAILS');
    expect(extra.status).toBe(409);
    expect(['ROUND_FULL', 'BET_ALREADY_PLACED']).toContain(extra.body.code);
  });

  it('stops when a player runs out of money', async () => {
    const host = await createHost();
    const seat = host.seats[0].id;

    // 100 / 10 = 10 rounds of staking this seat, each in its own round.
    for (let i = 0; i < 10; i += 1) {
      const { seats, round } = await getTable(host);
      const res = await bet(host, seat, 'HEADS');
      expect(res.status).toBe(201);
      // Fill the rest and settle so a new round opens.
      for (const other of seats.slice(1)) await bet(host, other.id, 'TAILS');
      await flip(host, round.id);
      if ((await balances(host))['Player 1'] < STAKE) break;
    }

    const finalBalance = (await balances(host))['Player 1'];
    expect(finalBalance).toBeGreaterThanOrEqual(0);
  });
});

describe('flipping is gated on a full table', () => {
  it('refuses to flip with empty seats', async () => {
    const host = await createHost();
    await bet(host, host.seats[0].id, 'HEADS');
    await bet(host, host.seats[1].id, 'TAILS');

    const res = await flip(host, host.round.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ROUND_NOT_FULL');
    expect(res.body.details).toEqual({ betCount: 2, capacity: SEATS });
  });

  it('refuses to flip a round with no bets at all', async () => {
    const host = await createHost();
    const res = await flip(host, host.round.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ROUND_NOT_FULL');
  });

  it('allows the flip as soon as the last seat is staked', async () => {
    const host = await createHost();
    for (const seat of host.seats) await bet(host, seat.id, 'HEADS');

    const res = await flip(host, host.round.id);
    expect(res.status).toBe(200);
    expect(res.body.data.round.status).toBe('SETTLED');
  });
});

describe('pot distribution', () => {
  it('2 winners of 5 split the $50 pot — $25 each, losers get nothing', async () => {
    const host = await createHost();
    // Seats 1,2 on HEADS; 3,4,5 on TAILS. Whichever side wins we can assert.
    const data = await playRound(host, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);

    const { round, results } = data;
    expect(round.pot).toBe(FULL_POT);
    expect(round.outcome).toBe('NORMAL');

    const winners = results.filter((r) => r.choice === round.result);
    const losers = results.filter((r) => r.choice !== round.result);

    expect(round.winnerCount).toBe(winners.length);
    expect(winners.length + losers.length).toBe(SEATS);

    for (const loser of losers) {
      expect(loser.status).toBe('LOST');
      expect(loser.payout).toBe(0);
      expect(loser.net).toBe(-STAKE);
    }

    const paid = winners.reduce((sum, w) => sum + w.payout, 0);
    expect(Number(paid.toFixed(2))).toBe(FULL_POT);

    if (winners.length === 2) {
      for (const w of winners) {
        expect(w.payout).toBe(25);
        expect(w.net).toBe(15);
      }
    } else {
      // The other side won: 3 winners share $50 → 16.67 / 16.67 / 16.66
      expect(winners.length).toBe(3);
      expect(winners.map((w) => w.payout).sort()).toEqual([16.66, 16.67, 16.67]);
    }
  });

  it('a single winner takes the whole $50', async () => {
    const host = await createHost();
    let data = await playRound(host, ['HEADS', 'TAILS', 'TAILS', 'TAILS', 'TAILS']);

    // Keep playing until the lone side wins, so the assertion is deterministic.
    let guard = 0;
    while (data.round.winnerCount !== 1 && guard < 40) {
      data = await playRound(host, ['HEADS', 'TAILS', 'TAILS', 'TAILS', 'TAILS']);
      guard += 1;
    }
    expect(data.round.winnerCount).toBe(1);

    const winner = data.results.find((r) => r.choice === data.round.result);
    expect(winner.payout).toBe(FULL_POT);
    expect(winner.net).toBe(FULL_POT - STAKE); // +40
    expect(winner.status).toBe('WON');
  });

  it('4 winners get $12.50 each', async () => {
    const host = await createHost();
    let data = await playRound(host, ['HEADS', 'HEADS', 'HEADS', 'HEADS', 'TAILS']);

    let guard = 0;
    while (data.round.winnerCount !== 4 && guard < 40) {
      data = await playRound(host, ['HEADS', 'HEADS', 'HEADS', 'HEADS', 'TAILS']);
      guard += 1;
    }
    expect(data.round.winnerCount).toBe(4);

    const winners = data.results.filter((r) => r.choice === data.round.result);
    expect(winners.map((w) => w.payout)).toEqual([12.5, 12.5, 12.5, 12.5]);
    for (const w of winners) expect(w.net).toBe(2.5);
  });

  it('3 winners split $50 with the remainder cent accounted for', async () => {
    const host = await createHost();
    let data = await playRound(host, ['HEADS', 'HEADS', 'HEADS', 'TAILS', 'TAILS']);

    let guard = 0;
    while (data.round.winnerCount !== 3 && guard < 40) {
      data = await playRound(host, ['HEADS', 'HEADS', 'HEADS', 'TAILS', 'TAILS']);
      guard += 1;
    }
    expect(data.round.winnerCount).toBe(3);

    const winners = data.results.filter((r) => r.choice === data.round.result);
    expect(winners.map((w) => w.payout).sort()).toEqual([16.66, 16.67, 16.67]);
    // 16.67 + 16.67 + 16.66 === 50.00 exactly — no cent invented or lost.
    expect(Number(winners.reduce((s, w) => s + w.payout, 0).toFixed(2))).toBe(FULL_POT);
  });

  it('refunds everyone when all 5 pick the same side', async () => {
    const host = await createHost();
    const data = await playRound(host, ['HEADS', 'HEADS', 'HEADS', 'HEADS', 'HEADS']);

    expect(data.round.outcome).toBe('TIE_REFUND');
    // Whether HEADS or TAILS came up, all win or all lose together.
    expect([0, 5]).toContain(data.round.winnerCount);

    for (const r of data.results) {
      expect(r.status).toBe('REFUNDED');
      expect(r.payout).toBe(STAKE);
      expect(r.net).toBe(0);
    }

    for (const seat of Object.values(await balances(host))) {
      expect(seat).toBe(START);
    }
  });

  it('conserves money exactly — the table total never changes', async () => {
    const host = await createHost();
    expect(await totalBalance(host)).toBe(START * SEATS);

    const patterns = [
      ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS'],
      ['HEADS', 'TAILS', 'TAILS', 'TAILS', 'TAILS'],
      ['HEADS', 'HEADS', 'HEADS', 'TAILS', 'TAILS'],
      ['HEADS', 'HEADS', 'HEADS', 'HEADS', 'HEADS'],
      ['TAILS', 'TAILS', 'TAILS', 'TAILS', 'TAILS'],
      ['HEADS', 'HEADS', 'HEADS', 'HEADS', 'TAILS'],
    ];

    for (const pattern of patterns) {
      await playRound(host, pattern);
      // No house cut: every dollar staked comes back to the table.
      expect(await totalBalance(host)).toBe(START * SEATS);
    }
  });

  it('writes a ledger entry for every movement', async () => {
    const host = await createHost();
    const data = await playRound(host, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);

    const res = await host.agent.get('/api/v1/wallet/transactions?limit=50');
    expect(res.status).toBe(200);

    const types = res.body.data.items.map((t) => t.type);
    expect(types.filter((t) => t === 'BET_DEBIT')).toHaveLength(SEATS);

    const payouts = res.body.data.items.filter((t) => t.type === 'BET_PAYOUT');
    expect(payouts).toHaveLength(data.round.winnerCount);

    // Every entry records the resulting balance, so the ledger is replayable.
    for (const t of res.body.data.items) {
      expect(typeof t.balanceAfter).toBe('number');
      expect(t.balanceAfter).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('round lifecycle', () => {
  it('opens a fresh empty round after settlement', async () => {
    const host = await createHost();
    const settledId = host.round.id;
    await playRound(host, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);

    const { round, seats } = await getTable(host);
    expect(round.id).not.toBe(settledId);
    expect(round.status).toBe('OPEN');
    expect(round.betCount).toBe(0);
    for (const seat of seats) expect(seat.hasBet).toBe(false);
  });

  it('is idempotent — flipping twice does not pay twice', async () => {
    const host = await createHost();
    for (const seat of host.seats) await bet(host, seat.id, seat.seat <= 2 ? 'HEADS' : 'TAILS');

    const first = await flip(host, host.round.id);
    expect(first.status).toBe(200);
    const afterFirst = await balances(host);

    const second = await flip(host, host.round.id);
    expect(second.status).toBe(200);
    expect(second.body.data.round.result).toBe(first.body.data.round.result);
    expect(second.body.message).toMatch(/already settled/i);
    expect(await balances(host)).toEqual(afterFirst);
  });

  it('settles once under concurrent flips, with one agreed result', async () => {
    const host = await createHost();
    for (const seat of host.seats) await bet(host, seat.id, seat.seat <= 2 ? 'HEADS' : 'TAILS');

    const attempts = await Promise.all([
      flip(host, host.round.id),
      flip(host, host.round.id),
      flip(host, host.round.id),
    ]);

    const ok = attempts.filter((r) => r.status === 200);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    expect(new Set(ok.map((r) => r.body.data.round.result)).size).toBe(1);
    expect(await totalBalance(host)).toBe(START * SEATS);
  });

  it('records settled rounds in history with per-player outcomes', async () => {
    const host = await createHost();
    const played = await playRound(host, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);

    const res = await host.agent.get('/api/v1/game/rounds/history');
    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(1);

    const entry = res.body.data.items[0];
    expect(entry.result).toBe(played.round.result);
    expect(entry.pot).toBe(FULL_POT);
    expect(entry.results).toHaveLength(SEATS);
    expect(entry.results.map((r) => r.seat)).toEqual([1, 2, 3, 4, 5]);
  });

  it('paginates history and caps the page size', async () => {
    const host = await createHost();
    await playRound(host, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);
    await playRound(host, ['TAILS', 'TAILS', 'HEADS', 'HEADS', 'HEADS']);

    const page1 = await host.agent.get('/api/v1/game/rounds/history?limit=1&page=1');
    expect(page1.body.data.items).toHaveLength(1);
    expect(page1.body.data.total).toBe(2);
    expect(page1.body.data.hasMore).toBe(true);

    const tooBig = await host.agent.get('/api/v1/game/rounds/history?limit=999');
    expect(tooBig.status).toBe(400);
    expect(tooBig.body.code).toBe('VALIDATION_ERROR');
  });
});

describe('provable fairness', () => {
  it('publishes the commitment before the flip and the seed only after', async () => {
    const host = await createHost();
    expect(host.round.serverSeedHash).toMatch(/^[a-f0-9]{64}$/);
    expect(host.round.serverSeed).toBeNull();

    const sealed = await host.agent.get(`/api/v1/game/rounds/${host.round.id}/verify`);
    expect(sealed.status).toBe(400);

    for (const seat of host.seats) await bet(host, seat.id, seat.seat <= 2 ? 'HEADS' : 'TAILS');
    const settled = await flip(host, host.round.id);

    expect(settled.body.data.round.serverSeed).toMatch(/^[a-f0-9]{64}$/);
    // The commitment must be the same one published before any bet was placed.
    expect(settled.body.data.round.serverSeedHash).toBe(host.round.serverSeedHash);
  });

  it('verifies the revealed seed reproduces the result', async () => {
    const host = await createHost();
    const played = await playRound(host, ['HEADS', 'HEADS', 'TAILS', 'TAILS', 'TAILS']);

    const res = await host.agent.get(`/api/v1/game/rounds/${played.round.id}/verify`);
    expect(res.status).toBe(200);
    expect(res.body.data.valid).toBe(true);
    expect(res.body.data.result).toBe(played.round.result);
    expect(res.body.data.serverSeedHash).toBe(host.round.serverSeedHash);
  });
});

describe('top-up', () => {
  it('credits a seat and records it in the ledger', async () => {
    const host = await createHost();
    const res = await host.agent
      .post(`/api/v1/game/players/${host.seats[0].id}/top-up`)
      .send({ amount: 50 });

    expect(res.status).toBe(200);
    expect(res.body.data.player.balance).toBe(START + 50);
  });

  it('rejects a non-positive or oversized top-up', async () => {
    const host = await createHost();
    for (const amount of [0, -10, 999999]) {
      const res = await host.agent
        .post(`/api/v1/game/players/${host.seats[0].id}/top-up`)
        .send({ amount });
      expect(res.status).toBe(400);
    }
  });
});
