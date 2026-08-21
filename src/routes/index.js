import { Router } from 'express';
import mongoose from 'mongoose';
import { authRouter } from '../modules/auth/auth.routes.js';
import { gameRouter } from '../modules/game/game.routes.js';
import { walletRouter } from '../modules/wallet/wallet.routes.js';

export const apiRouter = Router();

apiRouter.get('/health', (_req, res) => {
  const dbUp = mongoose.connection.readyState === 1;
  res.status(dbUp ? 200 : 503).json({
    success: dbUp,
    data: { uptime: process.uptime(), db: dbUp ? 'up' : 'down' },
  });
});

// Never let a proxy or CDN cache an auth response: a cached 401 (or a cached
// /auth/me from another user) is indistinguishable from a random logout.
apiRouter.use('/auth', (req, res, next) => {
  res.set('Cache-Control', 'no-store, private');
  next();
}, authRouter);
apiRouter.use('/wallet', walletRouter);
apiRouter.use('/game', gameRouter);
