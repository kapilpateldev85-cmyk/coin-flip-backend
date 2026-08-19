import { ApiError } from '../utils/ApiError.js';

/**
 * Validates and *replaces* req.body/query/params with the parsed output, so
 * handlers only ever see coerced, whitelisted data. `.strict()` schemas reject
 * unknown keys instead of silently ignoring them.
 */
export const validate = (schemas) => (req, _res, next) => {
  for (const key of ['body', 'query', 'params']) {
    const schema = schemas[key];
    if (!schema) continue;

    const result = schema.safeParse(req[key]);
    if (!result.success) {
      return next(
        ApiError.badRequest('Validation failed', {
          code: 'VALIDATION_ERROR',
          details: result.error.issues.map((i) => ({
            field: i.path.join('.') || key,
            message: i.message,
          })),
        }),
      );
    }
    req[key] = result.data;
  }
  return next();
};
