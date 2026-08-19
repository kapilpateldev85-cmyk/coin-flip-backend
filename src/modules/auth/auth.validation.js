import { z } from 'zod';

export const registerSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(60),
    email: z.string().trim().toLowerCase().email(),
    password: z.string().min(8, 'Password must be at least 8 characters').max(72),
  }).strict(),
};

export const loginSchema = {
  body: z.object({
    email: z.string().trim().toLowerCase().email(),
    password: z.string().min(1),
  }).strict(),
};

export const updateProfileSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(60).optional(),
    email: z.string().trim().toLowerCase().email().optional(),
  })
    .strict()
    // An empty body would be a silent no-op; say so instead.
    .refine((body) => body.name !== undefined || body.email !== undefined, {
      message: 'Provide a name or an email to update',
    }),
};

export const changePasswordSchema = {
  body: z.object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters').max(72),
  }).strict(),
};
