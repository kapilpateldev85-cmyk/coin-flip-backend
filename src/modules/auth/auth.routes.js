import { Router } from 'express';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import { authLimiter } from '../../middlewares/rateLimit.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import * as controller from './auth.controller.js';
import {
  changePasswordSchema,
  loginSchema,
  registerSchema,
  updateProfileSchema,
} from './auth.validation.js';

export const authRouter = Router();

authRouter.post('/register', authLimiter, validate(registerSchema), controller.register);
authRouter.post('/login', authLimiter, validate(loginSchema), controller.login);
authRouter.post('/logout', controller.logout);

authRouter.get('/me', requireAuth, controller.me);
authRouter.patch('/profile', requireAuth, validate(updateProfileSchema), controller.updateProfile);
authRouter.patch(
  '/password',
  requireAuth,
  authLimiter, // brute-forcing the current password is a credential attack
  validate(changePasswordSchema),
  controller.changePassword,
);
