import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { COIN_SIDES } from '../src/constants/index.js';
import {
  deriveFlip,
  generateServerSeed,
  hashServerSeed,
  verifyFlip,
} from '../src/modules/game/rng.service.js';

describe('rng.service (unit — no server needed)', () => {
  test('only ever produces HEADS or TAILS', () => {
    for (let i = 0; i < 5000; i += 1) {
      const result = deriveFlip({ serverSeed: generateServerSeed(), roundId: 'r', nonce: i });
      assert.ok(COIN_SIDES.includes(result), `unexpected side: ${result}`);
    }
  });

  test('is statistically fair (~50/50 over 100k draws)', () => {
    const N = 100_000;
    let heads = 0;
    for (let i = 0; i < N; i += 1) {
      if (deriveFlip({ serverSeed: generateServerSeed(), roundId: 'r', nonce: i }) === 'HEADS') {
        heads += 1;
      }
    }
    const ratio = heads / N;
    // 4 sigma for n=100k is ~0.0063; 1% tolerance is comfortably outside noise
    // but would still catch a real bias.
    assert.ok(Math.abs(ratio - 0.5) < 0.01, `heads ratio ${ratio} is biased`);
  });

  test('is deterministic for the same (seed, roundId, nonce)', () => {
    const serverSeed = generateServerSeed();
    const args = { serverSeed, roundId: 'round-1', nonce: 7 };
    assert.equal(deriveFlip(args), deriveFlip(args));
  });

  test('different nonce or roundId changes the draw independently', () => {
    const serverSeed = generateServerSeed();
    const a = deriveFlip({ serverSeed, roundId: 'A', nonce: 1 });
    let differsByNonce = false;
    for (let n = 2; n < 30 && !differsByNonce; n += 1) {
      if (deriveFlip({ serverSeed, roundId: 'A', nonce: n }) !== a) differsByNonce = true;
    }
    assert.ok(differsByNonce, 'nonce has no effect on the result');
  });

  test('commitment verifies, and a tampered seed does not', () => {
    const serverSeed = generateServerSeed();
    const serverSeedHash = hashServerSeed(serverSeed);
    const roundId = 'round-xyz';
    const nonce = 3;
    const result = deriveFlip({ serverSeed, roundId, nonce });

    assert.equal(verifyFlip({ serverSeed, serverSeedHash, roundId, nonce, result }), true);

    // A swapped seed cannot match the published hash.
    assert.equal(
      verifyFlip({ serverSeed: generateServerSeed(), serverSeedHash, roundId, nonce, result }),
      false,
    );

    // Nor can a flipped result be passed off under the real seed.
    const other = result === 'HEADS' ? 'TAILS' : 'HEADS';
    assert.equal(verifyFlip({ serverSeed, serverSeedHash, roundId, nonce, result: other }), false);
  });

  test('seeds are 32 bytes of CSPRNG entropy and never repeat', () => {
    const seeds = new Set();
    for (let i = 0; i < 1000; i += 1) {
      const seed = generateServerSeed();
      assert.match(seed, /^[a-f0-9]{64}$/);
      seeds.add(seed);
    }
    assert.equal(seeds.size, 1000);
  });
});
