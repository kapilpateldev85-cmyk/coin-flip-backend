import assert from 'node:assert/strict';
import test, { before, describe } from 'node:test';
import { balanceOf, createClient, createPlayer, currentRoundId } from './helpers/client.js';

const STAKE = 10;
const BONUS = 100;

describe('game flow (integration — requires the API running)', () => {
  before(async () => {
    const res = await createClient().get('/health');
    assert.equal(res.status, 200, 'API is not reachable on TEST_API_URL');
  });

  test('a two-player split round pays the winner and takes from the loser', async () => {
    const alice = await createPlayer('alice');
    const bob = await createPlayer('bob');

    assert.equal(await balanceOf(alice), BONUS);

    const aliceBet = await alice.client.post('/game/bets', { choice: 'HEADS' });
    assert.equal(aliceBet.status, 201);
    const roundId = aliceBet.body.data.round.id;

    // Stake is escrowed at bet time, not at flip time.
    assert.equal(aliceBet.body.data.balance, BONUS - STAKE);
    assert.equal(await balanceOf(alice), BONUS - STAKE);

    const bobBet = await bob.client.post('/game/bets', { choice: 'TAILS' });
    assert.equal(bobBet.status, 201);
    assert.equal(bobBet.body.data.round.id, roundId, 'both players joined the same open round');

    const flip = await alice.client.post(`/game/rounds/${roundId}/flip`);
    assert.equal(flip.status, 200);

    const { round } = flip.body.data;
    assert.ok(['HEADS', 'TAILS'].includes(round.result));
    assert.equal(round.status, 'SETTLED');
    assert.equal(round.outcome, 'NORMAL', 'a split round is never a tie');
    assert.equal(round.betCount, 2);

    const [aliceBal, bobBal] = [await balanceOf(alice), await balanceOf(bob)];
    const winnerIsAlice = round.result === 'HEADS';

    assert.equal(aliceBal, winnerIsAlice ? BONUS + STAKE : BONUS - STAKE);
    assert.equal(bobBal, winnerIsAlice ? BONUS - STAKE : BONUS + STAKE);

    // Exactly one winner, and the pot is conserved between the two of them.
    assert.equal(aliceBal + bobBal, BONUS * 2);
  });

  test('unanimous round is a tie and refunds every player', async () => {
    const players = await Promise.all([
      createPlayer('t1'), createPlayer('t2'), createPlayer('t3'),
    ]);

    let roundId;
    for (const player of players) {
      const res = await player.client.post('/game/bets', { choice: 'HEADS' });
      assert.equal(res.status, 201);
      roundId = res.body.data.round.id;
      assert.equal(res.body.data.balance, BONUS - STAKE);
    }

    const flip = await players[0].client.post(`/game/rounds/${roundId}/flip`);
    assert.equal(flip.status, 200);

    const { round, myBet } = flip.body.data;
    assert.equal(round.outcome, 'TIE_REFUND');
    assert.equal(round.betCount, 3);
    assert.equal(round.headsCount, 3);
    assert.equal(round.tailsCount, 0);
    assert.equal(myBet.status, 'REFUNDED');
    assert.equal(myBet.net, 0);

    // Everyone is whole again regardless of which side the coin landed on.
    for (const player of players) {
      assert.equal(await balanceOf(player), BONUS, 'stake was not refunded');
    }

    // The refund is recorded in the ledger, not just applied to the balance.
    const ledger = await players[0].client.get('/wallet/transactions');
    const types = ledger.body.data.items.map((t) => t.type);
    assert.ok(types.includes('BET_REFUND'));
  });

  test('a settled round can be independently verified', async () => {
    const alice = await createPlayer('verify-a');
    const bob = await createPlayer('verify-b');

    const bet = await alice.client.post('/game/bets', { choice: 'HEADS' });
    const roundId = bet.body.data.round.id;
    await bob.client.post('/game/bets', { choice: 'TAILS' });

    // The commitment is published before the flip...
    const before = await alice.client.get(`/game/rounds/${roundId}`);
    assert.match(before.body.data.round.serverSeedHash, /^[a-f0-9]{64}$/);
    assert.equal(before.body.data.round.serverSeed, null, 'seed leaked before settlement');

    const sealed = await alice.client.get(`/game/rounds/${roundId}/verify`);
    assert.equal(sealed.status, 400, 'verify must refuse an unsettled round');

    await alice.client.post(`/game/rounds/${roundId}/flip`);

    const verify = await alice.client.get(`/game/rounds/${roundId}/verify`);
    assert.equal(verify.status, 200);
    assert.equal(verify.body.data.valid, true, 'revealed seed does not reproduce the result');
    assert.equal(verify.body.data.serverSeedHash, before.body.data.round.serverSeedHash,
      'the published commitment changed after bets were placed');
  });

  test('history and ledger reflect the settled round', async () => {
    const alice = await createPlayer('hist-a');
    const bob = await createPlayer('hist-b');

    const bet = await alice.client.post('/game/bets', { choice: 'HEADS' });
    const roundId = bet.body.data.round.id;
    await bob.client.post('/game/bets', { choice: 'TAILS' });
    const flip = await alice.client.post(`/game/rounds/${roundId}/flip`);
    const result = flip.body.data.round.result;

    const history = await alice.client.get('/game/rounds/history');
    assert.equal(history.status, 200);
    const entry = history.body.data.items[0];
    assert.equal(entry.roundId, roundId);
    assert.equal(entry.choice, 'HEADS');
    assert.equal(entry.result, result);
    assert.equal(entry.status, result === 'HEADS' ? 'WON' : 'LOST');
    assert.equal(entry.net, result === 'HEADS' ? STAKE : -STAKE);
  });

  test('a new round opens automatically after settlement', async () => {
    const alice = await createPlayer('next-a');
    const bob = await createPlayer('next-b');

    const bet = await alice.client.post('/game/bets', { choice: 'HEADS' });
    const roundId = bet.body.data.round.id;
    await bob.client.post('/game/bets', { choice: 'TAILS' });
    await alice.client.post(`/game/rounds/${roundId}/flip`);

    const next = await currentRoundId(alice);
    assert.notEqual(next, roundId, 'no fresh round was opened');
  });

  test('balance cannot go negative — bets stop when funds run out', async () => {
    const player = await createPlayer('broke');
    // 100 bonus / 10 stake = 10 bets max, each in its own round.
    let placed = 0;
    for (let i = 0; i < 12; i += 1) {
      const res = await player.client.post('/game/bets', { choice: 'HEADS' });
      if (res.status === 201) {
        placed += 1;
        // Settle solo so the next round is free to join. With one player and
        // TIE_MIN_PARTICIPANTS=2 this is a normal win-or-lose round.
        await player.client.post(`/game/rounds/${res.body.data.round.id}/flip`);
      } else if (res.body.code === 'INSUFFICIENT_BALANCE') {
        break;
      }
      if (await balanceOf(player) < 10) break;
    }
    assert.ok(placed > 0);
    assert.ok(await balanceOf(player) >= 0, 'balance went negative');
  });
});
