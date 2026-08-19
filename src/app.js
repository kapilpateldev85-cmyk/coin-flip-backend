import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { ApiError } from './utils/ApiError.js';
import { errorHandler, notFound } from './middlewares/error.middleware.js';
import { globalLimiter } from './middlewares/rateLimit.middleware.js';
import { apiRouter } from './routes/index.js';

/** Browsers send an Origin with no path and no trailing slash. */
const normalise = (origin) => String(origin).trim().replace(/\/+$/, '');

/**
 * Turns an allowlist entry into a matcher. Every regex metacharacter is escaped
 * except `*`, which becomes `[^/]*` — so a wildcard can span a subdomain or a
 * deployment suffix but can never cross a `/` and match a different host.
 *
 * `https://my-app-*.vercel.app` therefore covers every preview deployment of
 * that one project, without allowing all of vercel.app.
 */
const toMatcher = (pattern) => {
  const escaped = normalise(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replace(/\\\*/g, '[^/]*')}$`);
};

const MATCHERS = env.corsOrigins.map(toMatcher);

/**
 * CORS allowlist check. The list comes from CORS_ORIGIN in .env, which is the
 * single source of truth — add a deployed frontend by editing that variable, no
 * code change needed.
 */
export const isOriginAllowed = (origin) =>
  !origin || MATCHERS.some((matcher) => matcher.test(normalise(origin)));

export const createApp = () => {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1); // correct client IPs behind a load balancer

  app.use(helmet());
  app.use(
    cors({
      // Explicit allowlist + credentials: a wildcard origin cannot be used
      // together with cookies, and shouldn't be anyway. A rejected origin is a
      // 403 (a deliberate refusal), not a 500 — so pass an ApiError, because a
      // bare Error would fall through to the generic 500 branch.
      origin: (origin, cb) =>
        isOriginAllowed(origin)
          ? cb(null, true)
          : cb(ApiError.forbidden(`Origin ${origin} is not allowed`, { code: 'CORS_REJECTED' })),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '16kb' }));
  app.use(cookieParser());
  app.use(compression());
  app.use(morgan(env.isProd ? 'combined' : 'dev'));
  app.use('/api', globalLimiter);

  app.use('/api/v1', apiRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
};
