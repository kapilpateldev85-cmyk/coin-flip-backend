import { ApiError } from '../utils/ApiError.js';
import { SESSION_COOKIE, verifySessionToken } from '../utils/token.js';

/**
 * Establishes identity from the signed httpOnly session cookie only.
 * The frontend has no way to claim a user id — it is not read from the body,
 * query, or any header the client controls.
 */
export const requireAuth = (req, _res, next) => {
  const token = req.cookies?.[SESSION_COOKIE] ?? bearer(req);
  if (!token) return next(ApiError.unauthorized());

  try {
    const payload = verifySessionToken(token);
    req.user = { id: payload.sub };
    return next();
  } catch {
    return next(ApiError.unauthorized('Session expired, please log in again'));
  }
};

// Accepted as a convenience for API clients / tests, not used by the web app.
const bearer = (req) => {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice(7) : null;
};
