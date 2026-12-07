// Small shared helpers for the route files.

// Express 4 does not catch errors thrown inside async handlers.
// Wrapping a handler with asyncHandler sends those errors to the error middleware.
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// An error that carries an HTTP status code.
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const badRequest = (message) => new HttpError(400, message);
export const notFound = (message = 'Not found') => new HttpError(404, message);

// Validation helpers: return a cleaned value or throw a 400 error.
export const requiredText = (value, field, max = 200) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw badRequest(`${field} is required`);
  if (text.length > max) throw badRequest(`${field} must be at most ${max} characters`);
  return text;
};

export const optionalText = (value, field, max = 200) => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw badRequest(`${field} must be text`);
  const text = value.trim();
  if (text.length > max) throw badRequest(`${field} must be at most ${max} characters`);
  return text;
};

export const parseId = (value) => {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest('Invalid id');
  return id;
};

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
