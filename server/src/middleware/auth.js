import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { HttpError } from '../utils.js';
import { query } from '../db.js';

export const signToken = (user) =>
  jwt.sign({ sub: user.id, ver: user.auth_version ?? 0 }, config.jwtSecret, { expiresIn: '30d' });

// Protects a route: expects the header  Authorization: Bearer <token>
// On success, sets req.userId so route handlers know who is asking.
export const requireAuth = (req, res, next) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(new HttpError(401, 'Please log in'));
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    req.userId = payload.sub;
    query('SELECT email, banned_at, auth_version FROM users WHERE id = $1', [payload.sub]).then(([user]) => {
      if (!user) return next(new HttpError(401, 'Account no longer exists'));
      if (user.banned_at) return next(new HttpError(403, 'This account has been banned'));
      if ((payload.ver ?? 0) !== user.auth_version) return next(new HttpError(401, 'Your password was reset. Please sign in again'));
      req.userEmail = user.email;
      next();
    }).catch(next);
  } catch {
    next(new HttpError(401, 'Your session has expired. Please log in again'));
  }
};
