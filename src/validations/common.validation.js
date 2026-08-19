import { z } from 'zod';

/** Shared by every list endpoint; the max keeps a client from asking for 10k rows. */
export const paginationSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  }),
};

export const objectIdParam = (name) => ({
  params: z.object({ [name]: z.string().regex(/^[a-f\d]{24}$/i, `Invalid ${name}`) }),
});
