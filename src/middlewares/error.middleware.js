import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { ApiError } from '../utils/ApiError.js';

export const notFound = (req, _res, next) =>
  next(ApiError.notFound(`Route ${req.method} ${req.originalUrl} not found`));

// eslint-disable-next-line no-unused-vars -- Express identifies error handlers by arity
export const errorHandler = (err, req, res, next) => {
  let error = err;

  if (!(error instanceof ApiError)) {
    if (err?.code === 11000) {
      error = ApiError.conflict('Duplicate value', { details: err.keyValue });
    } else if (err?.name === 'ValidationError') {
      error = ApiError.badRequest('Validation failed', { details: err.errors });
    } else if (err?.name === 'CastError') {
      error = ApiError.badRequest('Malformed identifier');
    } else {
      error = new ApiError(500, 'Something went wrong', { code: 'INTERNAL_ERROR' });
    }
  }

  if (error.statusCode >= 500) {
    logger.error(`${req.method} ${req.originalUrl}`, err);
  } else {
    logger.debug(`${req.method} ${req.originalUrl} -> ${error.statusCode} ${error.message}`);
  }

  res.status(error.statusCode).json({
    success: false,
    message: error.message,
    code: error.code,
    ...(error.details ? { details: error.details } : {}),
    // Stacks never leak to clients in production.
    ...(env.isProd ? {} : { stack: err.stack }),
  });
};
