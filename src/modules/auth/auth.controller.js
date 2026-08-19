import { catchAsync, ok } from '../../utils/http.js';
import { clearSessionCookie, setSessionCookie, signSessionToken } from '../../utils/token.js';
import * as authService from './auth.service.js';

export const register = catchAsync(async (req, res) => {
  const user = await authService.register(req.body);
  setSessionCookie(res, signSessionToken(user));
  ok(res, { user: user.toPublicJSON() }, { status: 201, message: 'Account created' });
});

export const login = catchAsync(async (req, res) => {
  const user = await authService.login(req.body);
  setSessionCookie(res, signSessionToken(user));
  ok(res, { user: user.toPublicJSON() }, { message: 'Logged in' });
});

export const me = catchAsync(async (req, res) => {
  const user = await authService.getById(req.user.id);
  ok(res, { user: user.toPublicJSON() });
});

export const logout = catchAsync(async (_req, res) => {
  clearSessionCookie(res);
  ok(res, null, { message: 'Logged out' });
});

export const updateProfile = catchAsync(async (req, res) => {
  const user = await authService.updateProfile(req.user.id, req.body);
  ok(res, { user: user.toPublicJSON() }, { message: 'Profile updated' });
});

export const changePassword = catchAsync(async (req, res) => {
  const user = await authService.changePassword(req.user.id, req.body);
  // Re-issue the cookie so this session stays valid while all others are revoked.
  setSessionCookie(res, signSessionToken(user));
  ok(res, { user: user.toPublicJSON() }, {
    message: 'Password changed — other devices have been signed out',
  });
});
