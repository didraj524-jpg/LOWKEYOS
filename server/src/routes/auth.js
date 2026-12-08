import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { pool, query } from '../db.js';
import { signToken, requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError, badRequest, requiredText } from '../utils.js';
import { config } from '../config.js';
import { createHash, randomBytes } from 'node:crypto';
import rateLimit from 'express-rate-limit';

const router = Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const recoveryRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many recovery requests. Please try again later.' },
});
const recoveryCodeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many code attempts. Please request admin help.' },
});

const hashRecoveryCode = (code) => createHash('sha256').update(code.replace(/[\s-]/g, '').toLowerCase()).digest('hex');
const formatRecoveryCode = (code) => code.match(/.{1,4}/g).join('-');

const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  isAdmin: config.adminEmails.includes(String(u.email).toLowerCase()),
});

// POST /api/auth/register  { name, email, password }
router.post('/register', asyncHandler(async (req, res) => {
  const name = requiredText(req.body.name, 'Name', 80);
  const email = requiredText(req.body.email, 'Email', 200).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address');
  if (password.length < 8) throw badRequest('Password must be at least 8 characters');
  if (password.length > 100) throw badRequest('Password is too long');

  const passwordHash = await bcrypt.hash(password, 10);
  try {
    const [user] = await query(
      `WITH new_user AS (
         INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
         RETURNING id, name, email
       ), activity AS (
         INSERT INTO campus_activity (activity_type, actor_id)
         SELECT 'students', id FROM new_user
         RETURNING id
       )
       SELECT id, name, email FROM new_user`,
      [name, email, passwordHash],
    );
    res.status(201).json({ token: signToken(user), user: publicUser(user) });
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'An account with this email already exists');
    throw err;
  }
}));

// POST /api/auth/login  { email, password }
router.post('/login', asyncHandler(async (req, res) => {
  const email = requiredText(req.body.email, 'Email', 200).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  const [user] = await query('SELECT * FROM users WHERE email = $1', [email]);
  // Same message for "no such user" and "wrong password" so attackers cannot probe emails.
  const ok = user && (await bcrypt.compare(password, user.password_hash));
  if (!ok) throw new HttpError(401, 'Incorrect email or password');

  res.json({ token: signToken(user), user: publicUser(user) });
}));

// POST /api/auth/forgot-password { email, message }
router.post('/forgot-password', recoveryRequestLimiter, asyncHandler(async (req, res) => {
  const email = requiredText(req.body.email, 'Email', 200).toLowerCase();
  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address');
  const message = typeof req.body.message === 'string' ? req.body.message.trim().slice(0, 600) : '';
  await query(
    `INSERT INTO account_recovery_requests (user_id, message)
     SELECT id, $2 FROM users WHERE lower(email) = $1 AND banned_at IS NULL
     ON CONFLICT DO NOTHING`,
    [email, message],
  );
  // Same response for known and unknown accounts to prevent email enumeration.
  res.json({ message: 'If the account matches, the request is recorded. Contact an admin through a trusted campus channel to verify your identity.' });
}));

// POST /api/auth/reset-password { email, code, password }
router.post('/reset-password', recoveryCodeLimiter, asyncHandler(async (req, res) => {
  const email = requiredText(req.body.email, 'Email', 200).toLowerCase();
  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address');
  const code = requiredText(req.body.code, 'Recovery code', 32).replace(/[\s-]/g, '').toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!/^[a-f0-9]{12}$/.test(code)) throw badRequest('The recovery code is invalid or expired. Ask an admin for help.');
  if (password.length < 8) throw badRequest('Password must be at least 8 characters');
  if (password.length > 100) throw badRequest('Password is too long');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT id, user_id FROM account_recovery_requests
       WHERE user_id = (SELECT id FROM users WHERE lower(email) = $1)
         AND status = 'approved'
         AND recovery_code_hash = $2
         AND recovery_code_used_at IS NULL
         AND recovery_code_expires_at > now()
       FOR UPDATE`,
      [email, hashRecoveryCode(code)],
    );
    if (!result.rows[0]) throw badRequest('The recovery code is invalid or expired. Ask an admin for help.');
    const userId = result.rows[0].user_id;
    const passwordHash = await bcrypt.hash(password, 10);
    await client.query('UPDATE users SET password_hash = $1, auth_version = auth_version + 1 WHERE id = $2', [passwordHash, userId]);
    await client.query(
      `UPDATE account_recovery_requests
          SET status = 'completed', recovery_code_hash = NULL, recovery_code_used_at = now()
        WHERE id = $1`,
      [result.rows[0].id],
    );
    await client.query('COMMIT');
    res.json({ message: 'Your password has been reset. Sign in with your new password.' });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

// GET /api/auth/me  -> the logged-in user (used to restore a session on page load)
router.get('/me', requireAuth, asyncHandler(async (req, res) => {
  const [user] = await query('SELECT id, name, email FROM users WHERE id = $1', [req.userId]);
  if (!user) throw new HttpError(401, 'Account no longer exists');
  res.json({ user: publicUser(user) });
}));

export default router;
