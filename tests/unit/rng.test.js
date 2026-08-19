import { COIN_SIDES } from '../../src/constants/index.js';
import {
  deriveFlip,
  generateServerSeed,
  hashServerSeed,
  verifyFlip,
} from '../../src/modules/game/rng.service.js';

describe('rng.service', () => {
  it('only ever produces HEADS or TAILS', () => {
    for (let i = 0; i < 2000; i += 1) {
      const result = deriveFlip({ serverSeed: generateServerSeed(), roundId: 'r', nonce: i });
      expect(COIN_SIDES).toContain(result);
    }
  });

  it('is statistically fair over 50k draws', () => {
    const N = 50_000;
    let heads = 0;
    for (let i = 0; i < N; i += 1) {
      if (deriveFlip({ serverSeed: generateServerSeed(), roundId: 'r', nonce: i }) === 'HEADS') {
        heads += 1;
      }
    }
    // 1% tolerance is far outside sampling noise at this N but would still
    // catch a real bias in the derivation.
    expect(Math.abs(heads / N - 0.5)).toBeLessThan(0.01);
  });

  it('is deterministic for the same (seed, roundId, nonce)', () => {
    const serverSeed = generateServerSeed();
    const args = { serverSeed, roundId: 'round-1', nonce: 7 };
    expect(deriveFlip(args)).toBe(deriveFlip(args));
  });

  it('varies with the nonce', () => {
    const serverSeed = generateServerSeed();
    const first = deriveFlip({ serverSeed, roundId: 'A', nonce: 1 });
    const differs = Array.from({ length: 30 }, (_, n) =>
      deriveFlip({ serverSeed, roundId: 'A', nonce: n + 2 })).some((r) => r !== first);
    expect(differs).toBe(true);
  });

  it('varies with the roundId', () => {
    const serverSeed = generateServerSeed();
    const first = deriveFlip({ serverSeed, roundId: 'A', nonce: 1 });
    const differs = Array.from({ length: 30 }, (_, i) =>
      deriveFlip({ serverSeed, roundId: `R${i}`, nonce: 1 })).some((r) => r !== first);
    expect(differs).toBe(true);
  });

  it('verifies a genuine commitment', () => {
    const serverSeed = generateServerSeed();
    const serverSeedHash = hashServerSeed(serverSeed);
    const roundId = 'round-xyz';
    const nonce = 3;
    const result = deriveFlip({ serverSeed, roundId, nonce });

    expect(verifyFlip({ serverSeed, serverSeedHash, roundId, nonce, result })).toBe(true);
  });

  it('rejects a swapped seed that does not match the published hash', () => {
    const serverSeed = generateServerSeed();
    const serverSeedHash = hashServerSeed(serverSeed);
    const result = deriveFlip({ serverSeed, roundId: 'r', nonce: 1 });

    expect(verifyFlip({
      serverSeed: generateServerSeed(), serverSeedHash, roundId: 'r', nonce: 1, result,
    })).toBe(false);
  });

  it('rejects a falsified result under the real seed', () => {
    const serverSeed = generateServerSeed();
    const serverSeedHash = hashServerSeed(serverSeed);
    const result = deriveFlip({ serverSeed, roundId: 'r', nonce: 1 });
    const flipped = result === 'HEADS' ? 'TAILS' : 'HEADS';

    expect(verifyFlip({
      serverSeed, serverSeedHash, roundId: 'r', nonce: 1, result: flipped,
    })).toBe(false);
  });

  it('produces 32 bytes of non-repeating entropy', () => {
    const seeds = new Set();
    for (let i = 0; i < 500; i += 1) {
      const seed = generateServerSeed();
      expect(seed).toMatch(/^[a-f0-9]{64}$/);
      seeds.add(seed);
    }
    expect(seeds.size).toBe(500);
  });
});
