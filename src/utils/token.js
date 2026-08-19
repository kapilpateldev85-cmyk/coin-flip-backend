import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export const SESSION_COOKIE = 'cf_session';

export const signSessionToken = (user) =>
  jwt.sign({ sub: String(user._id) }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN,
    issuer: 'coin-flip-api',
  });

export const verifySessionToken = (token) =>
  jwt.verify(token, env.JWT_SECRET, { issuer: 'coin-flip-api' });

/**
 * httpOnly cookie: the browser cannot read it, so no XSS token theft and the
 * frontend can never assert *who* it is — identity is always derived server-side.
 */
export const setSessionCookie = (res, token) => {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: env.isProd,
    sameSite: env.isProd ? 'none' : 'lax',
    domain: env.COOKIE_DOMAIN || undefined,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
};

export const clearSessionCookie = (res) => {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: env.isProd,
    sameSite: env.isProd ? 'none' : 'lax',
    domain: env.COOKIE_DOMAIN || undefined,
    path: '/',
  });
};
