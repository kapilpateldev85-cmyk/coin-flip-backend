import { createApp } from './app.js';
import { connectDB, disconnectDB } from './config/db.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { ensureOpenRound } from './modules/game/round.service.js';

const bootstrap = async () => {
  await connectDB();
  // Make sure players always land on a live round.
  await ensureOpenRound();

  const app = createApp();
  const server = app.listen(env.PORT, () =>
    logger.info(`API listening on http://localhost:${env.PORT}/api/v1 (${env.NODE_ENV})`),
  );

  // Graceful shutdown: stop accepting connections, drain, then close Mongo.
  const shutdown = (signal) => async () => {
    logger.info(`${signal} received, shutting down`);
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', shutdown('SIGTERM'));
  process.on('SIGINT', shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled rejection', reason);
  });
  process.on('uncaughtException', (err) => {
    logger.error('Uncaught exception — exiting', err);
    process.exit(1);
  });
};

bootstrap().catch((err) => {
  logger.error('Failed to start server', err);
  process.exit(1);
});
