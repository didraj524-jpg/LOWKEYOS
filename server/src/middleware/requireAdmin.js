import { config } from '../config.js';
import { HttpError } from '../utils.js';

// Admin access is determined from the server's email allowlist, never from client input.
export const requireAdmin = (req, res, next) => {
  if (!config.adminEmails.length) return next(new HttpError(403, 'Admin access is not configured'));
  if (!config.adminEmails.includes(String(req.userEmail || '').toLowerCase())) {
    return next(new HttpError(403, 'Admin access only'));
  }
  next();
};
