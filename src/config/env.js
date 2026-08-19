import 'dotenv/config';
import { z } from 'zod';

/**
 * Fail fast on boot instead of discovering a missing secret at request time.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),

  MONGODB_URI: z
    .string()
    .min(1)
    .refine((uri) => uri.startsWith('mongodb://') || uri.startsWith('mongodb+srv://'), {
      message: 'must start with mongodb:// or mongodb+srv://',
    })
    // The driver's own error for this is cryptic ("directConnection not
    // supported with SRV URI"), and it is an easy copy-paste mistake when
    // switching a local URI over to Atlas.
    .refine((uri) => !(uri.startsWith('mongodb+srv://') && /directConnection=true/i.test(uri)), {
      message:
        'remove directConnection=true — it is incompatible with an Atlas (mongodb+srv) URI and breaks transactions',
    })
    // A URI still carrying the placeholder means .env was never filled in.
    .refine((uri) => !/<password>|<PASSWORD>|USER:PASSWORD/.test(uri), {
      message: 'still contains a placeholder — put your real Atlas credentials in MONGODB_URI',
    }),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('7d'),

  // Comma-separated allowlist and the single source of truth for CORS.
  // localhost and 127.0.0.1 are different origins to a browser, so both are
  // listed by default.
  CORS_ORIGIN: z.string().default('http://localhost:3000,http://127.0.0.1:3000'),
  COOKIE_DOMAIN: z.string().optional(),

  // Tunable so a CI/integration run can raise the ceiling without disabling
  // the protection outright.
  RATE_LIMIT_AUTH_MAX: z.coerce.number().int().positive().default(20),
  RATE_LIMIT_ACTION_MAX: z.coerce.number().int().positive().default(30),
  RATE_LIMIT_GLOBAL_MAX: z.coerce.number().int().positive().default(300),

  // --- Seed user (used only by `npm run seed`, never by the running server) ---
  SEED_NAME: z.string().trim().min(2).max(60).default('Demo Player'),
  SEED_EMAIL: z.string().trim().toLowerCase().email().optional(),
  SEED_PASSWORD: z.string().min(8, 'SEED_PASSWORD must be at least 8 characters').optional(),

  BET_AMOUNT: z.coerce.number().positive().default(10),
  // Seats per round. The round stays open until this many players have bet,
  // then it can be flipped and the whole pot is split among the winners.
  PLAYERS_PER_ROUND: z.coerce.number().int().min(2).max(50).default(5),
  // Opening balance given to each seat at the table.
  PLAYER_STARTING_BALANCE: z.coerce.number().min(0).default(100),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  isProd: parsed.data.NODE_ENV === 'production',
  // Browsers send an Origin with no path and no trailing slash
  // ("https://app.example.com"), so configured values are normalised to match.
  // A URL pasted straight from the address bar still works instead of silently
  // failing every preflight.
  //
  // An entry may contain "*" as a wildcard, which matches any run of characters
  // except "/" — e.g. "https://my-app-*.vercel.app" covers every preview
  // deployment of that project without opening up all of vercel.app.
  corsOrigins: parsed.data.CORS_ORIGIN
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean),
};
