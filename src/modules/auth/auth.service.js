import { User } from '../../models/user.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { ensurePlayers } from '../game/table.service.js';

export const register = async ({ name, email, password }) => {
  const exists = await User.exists({ email: email.toLowerCase() });
  if (exists) throw ApiError.conflict('An account with this email already exists');

  const user = new User({ name, email });
  await user.setPassword(password);

  try {
    await user.save();
  } catch (err) {
    if (err?.code === 11000) throw ApiError.conflict('An account with this email already exists');
    throw err;
  }

  // Give the new host a table to play at straight away.
  await ensurePlayers(user._id);

  return user;
};

export const login = async ({ email, password }) => {
  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  // Same message either way — do not reveal whether the email is registered.
  if (!user || !(await user.verifyPassword(password))) {
    throw ApiError.unauthorized('Invalid email or password');
  }
  return user;
};

export const getById = async (id) => {
  const user = await User.findById(id);
  if (!user) throw ApiError.unauthorized('Session user no longer exists');
  return user;
};

/**
 * Updates the host's own profile. Email is re-checked for uniqueness because
 * changing it can collide with another account.
 */
export const updateProfile = async (userId, { name, email }) => {
  const user = await User.findById(userId);
  if (!user) throw ApiError.unauthorized('Session user no longer exists');

  if (email && email.toLowerCase() !== user.email) {
    const taken = await User.exists({ email: email.toLowerCase(), _id: { $ne: user._id } });
    if (taken) throw ApiError.conflict('That email is already in use');
    user.email = email.toLowerCase();
  }

  if (name) user.name = name;

  try {
    await user.save();
  } catch (err) {
    if (err?.code === 11000) throw ApiError.conflict('That email is already in use');
    throw err;
  }

  return user;
};

/**
 * Changes the password after re-verifying the current one, so a hijacked
 * session cannot lock the real owner out. Bumping passwordChangedAt revokes
 * every session issued before now — the caller is handed a fresh cookie so
 * their own session survives.
 */
export const changePassword = async (userId, { currentPassword, newPassword }) => {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user) throw ApiError.unauthorized('Session user no longer exists');

  const matches = await user.verifyPassword(currentPassword);
  if (!matches) {
    throw ApiError.unauthorized('Current password is incorrect', {
      code: 'INVALID_CURRENT_PASSWORD',
    });
  }

  if (await user.verifyPassword(newPassword)) {
    throw ApiError.badRequest('New password must be different from the current one', {
      code: 'PASSWORD_UNCHANGED',
    });
  }

  await user.setPassword(newPassword);
  await user.save();

  return user;
};
