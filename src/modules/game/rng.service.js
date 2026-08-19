import crypto from 'node:crypto';
import { COIN_SIDE } from '../../constants/index.js';

/**
 * Coin randomness — server-side only, and provably fair.
 *
 * Security properties:
 *  1. `crypto.randomBytes` (CSPRNG) — never Math.random(), which is predictable.
 *  2. Commit / reveal: the seed's SHA-256 hash is published when the round opens
 *     and the seed itself only after settlement. The operator therefore cannot
 *     pick a favourable result after seeing the bets, and players can verify
 *     the flip themselves once revealed.
 *  3. Nothing in this file depends on request input, so a client cannot steer it.
 */

export const generateServerSeed = () => crypto.randomBytes(32).toString('hex');

export const hashServerSeed = (serverSeed) =>
  crypto.createHash('sha256').update(serverSeed).digest('hex');

/**
 * Deterministic given (seed, roundId, nonce) — that is what makes it verifiable.
 * A single HMAC bit is a uniform, unbiased 50/50 draw.
 */
export const deriveFlip = ({ serverSeed, roundId, nonce }) => {
  const digest = crypto
    .createHmac('sha256', serverSeed)
    .update(`${roundId}:${nonce}`)
    .digest();

  return (digest[0] & 1) === 0 ? COIN_SIDE.HEADS : COIN_SIDE.TAILS;
};

/** Exposed via the API so anyone can re-check a settled round. */
export const verifyFlip = ({ serverSeed, serverSeedHash, roundId, nonce, result }) =>
  hashServerSeed(serverSeed) === serverSeedHash &&
  deriveFlip({ serverSeed, roundId, nonce }) === result;
