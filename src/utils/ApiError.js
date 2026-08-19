export class ApiError extends Error {
  constructor(statusCode, message, { code, details } = {}) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code ?? 'ERROR';
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace?.(this, ApiError);
  }

  static badRequest(message, opts) { return new ApiError(400, message, { code: 'BAD_REQUEST', ...opts }); }
  static unauthorized(message = 'Authentication required', opts) { return new ApiError(401, message, { code: 'UNAUTHORIZED', ...opts }); }
  static forbidden(message = 'Not allowed', opts) { return new ApiError(403, message, { code: 'FORBIDDEN', ...opts }); }
  static notFound(message = 'Resource not found', opts) { return new ApiError(404, message, { code: 'NOT_FOUND', ...opts }); }
  static conflict(message, opts) { return new ApiError(409, message, { code: 'CONFLICT', ...opts }); }
  static unprocessable(message, opts) { return new ApiError(422, message, { code: 'UNPROCESSABLE', ...opts }); }
}
