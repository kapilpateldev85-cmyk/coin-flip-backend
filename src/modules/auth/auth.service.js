import { env } from '../../config/env.js';
import { withTransaction } from '../../config/db.js';
import { TXN_TYPE } from '../../constants/index.js';
import { Transaction } from '../../models/transaction.model.js';
import { User } from '../../models/user.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { toCents } from '../../utils/money.js';

const SIGNUP_BONUS_CENTS = toCents(env.SIGNUP_BONUS);

export const register = async ({ name, email, password }) => {
  const exists = await User.exists({ email: email.toLowerCase() });
  if (exists) throw ApiError.conflict('An account with this email already exists');

  return withTransaction(async (session) => {
    const user = new User({ name, email, balanceCents: SIGNUP_BONUS_CENTS });
    await user.setPassword(password);

    try {
      await user.save({ session });
    } catch (err) {
      if (err?.code === 11000) throw ApiError.conflict('An account with this email already exists');
      throw err;
    }

    if (SIGNUP_BONUS_CENTS > 0) {
      await Transaction.create(
        [{
          user: user._id,
          type: TXN_TYPE.SIGNUP_BONUS,
          amountCents: SIGNUP_BONUS_CENTS,
          balanceAfterCents: SIGNUP_BONUS_CENTS,
          idempotencyKey: `signup:${user._id}`,
          note: 'Welcome credit',
        }],
        { session },
      );
    }

    return user;
  });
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
