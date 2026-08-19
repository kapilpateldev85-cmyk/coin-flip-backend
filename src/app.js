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

/**
 * Origins allowed to call this API, hardcoded here rather than read from .env.
 *
 * Add a deployment by editing this list — it needs a redeploy to take effect,
 * which is the trade for not depending on an environment variable being set
 * correctly on the host.
 */
export const ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'https://coin-flip-client-zl6y-3frb6vwmp-kapilpateldev85-cmyks-projects.vercel.app',
];

/**
 * Browsers send an Origin with no path and no trailing slash
 * ("https://app.example.com"), so entries are normalised the same way. That
 * means a URL pasted straight from the address bar — trailing slash included —
 * still matches instead of silently failing every preflight.
 */
const normalise = (origin) => String(origin).trim().replace(/\/+$/, '');

const ALLOWED = new Set(ALLOWED_ORIGINS.map(normalise));

export const isOriginAllowed = (origin) => !origin || ALLOWED.has(normalise(origin));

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
