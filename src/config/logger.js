import { env } from './env.js';

/**
 * Minimal structured logger. Swap the sinks for pino/winston when you add a
 * log aggregator; the call sites stay identical.
 */
// Set LOG_SILENT=true to mute output entirely (used by the test suite).
const SILENT = process.env.LOG_SILENT === 'true';

const write = (level, message, meta) => {
  if (SILENT) return;

  const line = {
    level,
    time: new Date().toISOString(),
    message,
    ...(meta instanceof Error
      ? { error: meta.message, stack: env.isProd ? undefined : meta.stack }
      : meta ? { meta } : {}),
  };
  const out = level === 'error' || level === 'warn' ? console.error : console.log;

  if (env.isProd) out(JSON.stringify(line));
  else if (meta === undefined) out(`[${level}] ${message}`);
  else out(`[${level}] ${message}`, meta);
};

export const logger = {
  info: (message, meta) => write('info', message, meta),
  warn: (message, meta) => write('warn', message, meta),
  error: (message, meta) => write('error', message, meta),
  debug: (message, meta) => { if (!env.isProd) write('debug', message, meta); },
};
