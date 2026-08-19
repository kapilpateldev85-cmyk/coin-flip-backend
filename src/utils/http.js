/** Wraps an async handler so rejections reach the error middleware. */
export const catchAsync = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

/** Single response envelope so the client never has to guess the shape. */
export const ok = (res, data, { status = 200, message = 'OK' } = {}) =>
  res.status(status).json({ success: true, message, data });
