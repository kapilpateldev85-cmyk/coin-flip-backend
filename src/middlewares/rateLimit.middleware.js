import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

const base = {
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests, slow down.', code: 'RATE_LIMITED' },
};

/** Credential stuffing / brute force guard. */
export const authLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: env.RATE_LIMIT_AUTH_MAX,
});

/** Bet + flip: stops button-spam from hammering the settlement transaction. */
export const actionLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: env.RATE_LIMIT_ACTION_MAX,
  // Per user, not per IP — several players may share an office NAT.
  keyGenerator: (req) => req.user?.id ?? req.ip,
});

export const globalLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: env.RATE_LIMIT_GLOBAL_MAX,
});
