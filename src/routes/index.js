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

apiRouter.use('/auth', authRouter);
apiRouter.use('/wallet', walletRouter);
apiRouter.use('/game', gameRouter);
