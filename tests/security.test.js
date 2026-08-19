import assert from 'node:assert/strict';
import test, { before, describe } from 'node:test';
import { balanceOf, createClient, createPlayer } from './helpers/client.js';

const STAKE = 10;
const BONUS = 100;

describe('security rules (integration — requires the API running)', () => {
  before(async () => {
    const res = await createClient().get('/health');
    assert.equal(res.status, 200, 'API is not reachable on TEST_API_URL');
  });

  test('every game endpoint rejects an anonymous caller', async () => {
    const anon = createClient();
    for (const [method, path] of [
      ['get', '/game/rounds/current'],
      ['get', '/game/rounds/history'],
      ['get', '/wallet/balance'],
      ['get', '/auth/me'],
    ]) {
      const res = await anon[method](path);
      assert.equal(res.status, 401, `${path} should be 401`);
    }
    const bet = await anon.post('/game/bets', { choice: 'HEADS' });
    assert.equal(bet.status, 401);
  });

  test('the client cannot dictate the result', async () => {
    const player = await createPlayer('rigger');

    // Any attempt to smuggle a result is rejected outright by the strict schema.
    for (const body of [
      { choice: 'HEADS', result: 'HEADS' },
      { choice: 'HEADS', outcome: 'WON' },
      { choice: 'HEADS', win: true },
    ]) {
      const res = await player.client.post('/game/bets', body);
      assert.equal(res.status, 400, `extra field accepted: ${JSON.stringify(body)}`);
      assert.equal(res.body.code, 'VALIDATION_ERROR');
    }
  });

  test('the client cannot dictate the stake', async () => {
    const player = await createPlayer('stake-hacker');
    const res = await player.client.post('/game/bets', { choice: 'HEADS', stake: 1000000 });
    assert.equal(res.status, 400);

    const legit = await player.client.post('/game/bets', { choice: 'HEADS' });
    assert.equal(legit.status, 201);
    assert.equal(legit.body.data.bet.stake, STAKE, 'stake is fixed server-side');
    assert.equal(await balanceOf(player), BONUS - STAKE);
  });

  test('the client cannot act as another user', async () => {
    const alice = await createPlayer('victim');
    const bob = await createPlayer('impostor');

    // Bob names Alice in the payload; the server must ignore it and charge Bob.
    const res = await bob.client.post('/game/bets', { choice: 'TAILS', userId: alice.user.id });
    assert.equal(res.status, 400, 'unknown userId field must be rejected');

    await bob.client.post('/game/bets', { choice: 'TAILS' });
    assert.equal(await balanceOf(alice), BONUS, "another user's balance was touched");
    assert.equal(await balanceOf(bob), BONUS - STAKE);
  });

  test('only HEADS or TAILS is accepted — no third option', async () => {
    const player = await createPlayer('edge');
    for (const choice of ['EDGE', 'heads', 'Heads', '', null, 1, true, ['HEADS']]) {
      const res = await player.client.post('/game/bets', { choice });
      assert.equal(res.status, 400, `accepted invalid choice: ${JSON.stringify(choice)}`);
    }
    assert.equal(await balanceOf(player), BONUS, 'a rejected bet still moved money');
  });

  test('a player cannot bet twice in the same round', async () => {
    const player = await createPlayer('double');
    const first = await player.client.post('/game/bets', { choice: 'HEADS' });
    assert.equal(first.status, 201);

    const second = await player.client.post('/game/bets', { choice: 'TAILS' });
    assert.equal(second.status, 409);
    assert.equal(second.body.code, 'BET_ALREADY_PLACED');
    assert.equal(await balanceOf(player), BONUS - STAKE, 'charged twice');
  });

  test('concurrent duplicate bets charge exactly once', async () => {
    const player = await createPlayer('race');

    const results = await Promise.all(
      Array.from({ length: 5 }, () => player.client.post('/game/bets', { choice: 'HEADS' })),
    );

    const created = results.filter((r) => r.status === 201);
    assert.equal(created.length, 1, `expected 1 bet, got ${created.length}`);
    assert.equal(await balanceOf(player), BONUS - STAKE);
  });

  test('a non-participant cannot flip the round', async () => {
    const player = await createPlayer('player');
    const bystander = await createPlayer('bystander');

    const bet = await player.client.post('/game/bets', { choice: 'HEADS' });
    const roundId = bet.body.data.round.id;

    const res = await bystander.client.post(`/game/rounds/${roundId}/flip`);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'NO_BET_PLACED');

    // The round must still be open and flippable by a real participant.
    const after = await player.client.get(`/game/rounds/${roundId}`);
    assert.equal(after.body.data.round.status, 'OPEN', 'a bystander locked the round');
  });

  test('flipping twice does not pay twice', async () => {
    const alice = await createPlayer('idem-a');
    const bob = await createPlayer('idem-b');

    const bet = await alice.client.post('/game/bets', { choice: 'HEADS' });
    const roundId = bet.body.data.round.id;
    await bob.client.post('/game/bets', { choice: 'TAILS' });

    const first = await alice.client.post(`/game/rounds/${roundId}/flip`);
    assert.equal(first.status, 200);
    const balanceAfterFirst = await balanceOf(alice);

    const second = await alice.client.post(`/game/rounds/${roundId}/flip`);
    assert.equal(second.status, 200);
    assert.equal(second.body.data.round.result, first.body.data.round.result,
      'a re-flip changed the result');
    assert.equal(await balanceOf(alice), balanceAfterFirst, 'paid out twice');
  });

  test('concurrent flips settle once with one agreed result', async () => {
    const alice = await createPlayer('conc-a');
    const bob = await createPlayer('conc-b');

    const bet = await alice.client.post('/game/bets', { choice: 'HEADS' });
    const roundId = bet.body.data.round.id;
    await bob.client.post('/game/bets', { choice: 'TAILS' });

    const attempts = await Promise.all([
      alice.client.post(`/game/rounds/${roundId}/flip`),
      bob.client.post(`/game/rounds/${roundId}/flip`),
      alice.client.post(`/game/rounds/${roundId}/flip`),
    ]);

    const succeeded = attempts.filter((r) => r.status === 200);
    assert.ok(succeeded.length >= 1);

    const results = new Set(succeeded.map((r) => r.body.data.round.result));
    assert.equal(results.size, 1, 'concurrent flips produced different results');

    // Zero-sum between the two of them: exactly one won.
    assert.equal(await balanceOf(alice) + await balanceOf(bob), BONUS * 2);
  });

  test('bets are rejected once the round has been flipped', async () => {
    const alice = await createPlayer('late-a');
    const bob = await createPlayer('late-b');
    const latecomer = await createPlayer('late-c');

    const bet = await alice.client.post('/game/bets', { choice: 'HEADS' });
    const roundId = bet.body.data.round.id;
    await bob.client.post('/game/bets', { choice: 'TAILS' });
    await alice.client.post(`/game/rounds/${roundId}/flip`);

    // Betting again lands the latecomer in the *next* round, never the settled one.
    const late = await latecomer.client.post('/game/bets', { choice: 'HEADS' });
    assert.equal(late.status, 201);
    assert.notEqual(late.body.data.round.id, roundId, 'joined an already-settled round');
  });

  test('an open round does not leak what other players picked', async () => {
    const alice = await createPlayer('leak-a');
    const bob = await createPlayer('leak-b');

    const bet = await alice.client.post('/game/bets', { choice: 'HEADS' });
    const roundId = bet.body.data.round.id;
    await bob.client.post('/game/bets', { choice: 'HEADS' });

    const view = await bob.client.get(`/game/rounds/${roundId}`);
    const { round } = view.body.data;
    assert.equal(round.headsCount, undefined, 'per-side counts leaked while open');
    assert.equal(round.tailsCount, undefined, 'per-side counts leaked while open');
    assert.equal(round.serverSeed, null, 'seed leaked while open');
    assert.equal(round.result, null, 'result exists before the flip');
  });

  test('password hashes are never returned', async () => {
    const player = await createPlayer('privacy');
    const me = await player.client.get('/auth/me');
    const raw = JSON.stringify(me.body);
    assert.equal(me.body.data.user.passwordHash, undefined);
    assert.ok(!raw.includes('$2a$') && !raw.includes('$2b$'), 'a bcrypt hash was serialised');
  });

  test('login failures do not reveal whether an email exists', async () => {
    const player = await createPlayer('enum');
    const client = createClient();

    const wrongPassword = await client.post('/auth/login', {
      email: player.email, password: 'WrongPassword1!',
    });
    const unknownEmail = await client.post('/auth/login', {
      email: 'definitely-not-registered@test.local', password: 'WrongPassword1!',
    });

    assert.equal(wrongPassword.status, 401);
    assert.equal(unknownEmail.status, 401);
    assert.equal(wrongPassword.body.message, unknownEmail.body.message,
      'error messages differ — account enumeration is possible');
  });

  test('the session cookie is httpOnly and survives a real login', async () => {
    const player = await createPlayer('session');
    assert.ok(player.client.hasCookie('cf_session'), 'no session cookie was set');

    const res = await fetch(`${process.env.TEST_API_URL ?? 'http://127.0.0.1:5000/api/v1'}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: player.email, password: 'Password1!' }),
    });
    const cookies = res.headers.getSetCookie();
    const session = cookies.find((c) => c.startsWith('cf_session='));
    assert.ok(session, 'login did not set cf_session');
    assert.match(session, /HttpOnly/i, 'session cookie is readable by JavaScript');
    assert.match(session, /SameSite/i, 'session cookie has no SameSite policy');
  });

  test('a forged session cookie is rejected', async () => {
    const forged = createClient();
    const res = await fetch(`${process.env.TEST_API_URL ?? 'http://127.0.0.1:5000/api/v1'}/auth/me`, {
      headers: { Cookie: 'cf_session=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.not-a-real-signature' },
    });
    assert.equal(res.status, 401);
    void forged;
  });

  test('malformed round ids are rejected, not passed to the database', async () => {
    const player = await createPlayer('injection');
    for (const id of ['not-an-id', '../../etc/passwd', '{"$ne":null}', '1']) {
      const res = await player.client.get(`/game/rounds/${encodeURIComponent(id)}`);
      assert.equal(res.status, 400, `accepted bad id: ${id}`);
    }
  });

  test('weak passwords are refused at registration', async () => {
    const client = createClient();
    const res = await client.post('/auth/register', {
      name: 'Shorty', email: `short-${Date.now()}@test.local`, password: 'abc',
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'VALIDATION_ERROR');
  });
});
