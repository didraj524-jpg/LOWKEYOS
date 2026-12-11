import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { HttpError } from '../utils.js';
import { query } from '../db.js';

const LAST_SEEN_WRITE_INTERVAL_MS = 60_000;
const lastSeenWrites = new Map();

async function touchLastSeen(userId) {
  const now = Date.now();
  const key = String(userId);
  if (now - (lastSeenWrites.get(key) || 0) < LAST_SEEN_WRITE_INTERVAL_MS) return;
  lastSeenWrites.set(key, now);
  if (lastSeenWrites.size > 5000) {
    for (const [id, updatedAt] of lastSeenWrites) {
      if (now - updatedAt > LAST_SEEN_WRITE_INTERVAL_MS * 10) lastSeenWrites.delete(id);
    }
  }
  try {
    await query('UPDATE users SET last_seen_at = now() WHERE id = $1', [userId]);
  } catch (error) {
    if (lastSeenWrites.get(key) === now) lastSeenWrites.delete(key);
    console.error('Could not update student last-active time:', error.message);
  }
}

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
    query('SELECT email, banned_at, auth_version FROM users WHERE id = $1', [payload.sub]).then(async ([user]) => {
      if (!user) return next(new HttpError(401, 'Account no longer exists'));
      if (user.banned_at) return next(new HttpError(403, 'This account has been banned'));
      if ((payload.ver ?? 0) !== user.auth_version) return next(new HttpError(401, 'Your password was reset. Please sign in again'));
      await touchLastSeen(payload.sub);
      req.userEmail = user.email;
      next();
    }).catch(next);
  } catch {
    next(new HttpError(401, 'Your session has expired. Please log in again'));
  }
};
