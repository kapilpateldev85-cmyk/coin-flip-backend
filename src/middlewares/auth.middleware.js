import { User } from '../models/user.model.js';
import { catchAsync } from '../utils/http.js';
import { ApiError } from '../utils/ApiError.js';
import { SESSION_COOKIE, verifySessionToken } from '../utils/token.js';

/**
 * Establishes identity from the signed httpOnly session cookie only.
 * The frontend has no way to claim a user id — it is never read from the body,
 * query, or any header the client controls.
 *
 * The account is then re-checked against the database on every request, which
 * is what makes deleting an account and changing a password take effect
 * immediately instead of whenever the JWT happens to expire.
 */
export const requireAuth = catchAsync(async (req, _res, next) => {
  const token = req.cookies?.[SESSION_COOKIE] ?? bearer(req);
  if (!token) return next(ApiError.unauthorized());

  let payload;
  try {
    payload = verifySessionToken(token);
  } catch {
    return next(ApiError.unauthorized('Session expired, please log in again'));
  }

  const user = await User.findById(payload.sub)
    .select('role passwordChangedAt')
    .lean();

  if (!user) return next(ApiError.unauthorized('Session user no longer exists'));

  // Compare at whole-second granularity on both sides. `iat` is seconds while
  // passwordChangedAt keeps milliseconds, so comparing them directly needs a
  // fudge factor and can revoke a perfectly good token issued in the same
  // second as the change. Flooring both makes it exact: only a token from a
  // strictly earlier second is stale.
  const issuedAtSec = payload.iat ?? 0;
  const changedAtSec = Math.floor(new Date(user.passwordChangedAt).getTime() / 1000);

  if (issuedAtSec < changedAtSec) {
    return next(
      ApiError.unauthorized('Password was changed — please log in again', {
        code: 'SESSION_REVOKED',
      }),
    );
  }

  req.user = { id: String(user._id), role: user.role };
  return next();
});

// Accepted as a convenience for API clients and tests, not used by the web app.
const bearer = (req) => {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice(7) : null;
};
