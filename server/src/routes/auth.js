import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { pool, query } from '../db.js';
import { signToken, requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError, badRequest, requiredText } from '../utils.js';
import { config } from '../config.js';
import { createHash, randomBytes } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import nodemailer from 'nodemailer';

const router = Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const resetRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many reset requests. Please try again later.' },
});

const hashResetToken = (token) => createHash('sha256').update(token.toLowerCase()).digest('hex');
const resetMailer = config.smtp.host && config.smtp.user && config.smtp.password
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: { user: config.smtp.user, pass: config.smtp.password },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    })
  : null;

async function sendResetEmail(email, resetUrl) {
  await resetMailer.sendMail({
    from: config.smtp.from,
    to: email,
    subject: 'Reset your CampusOS password',
    text: `We received a request to reset your CampusOS password. Use this link within 30 minutes:\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
    html: `<p>We received a request to reset your CampusOS password.</p><p><a href="${resetUrl}">Set a new password</a></p><p>This link expires in 30 minutes. If you did not request this, you can ignore this email.</p>`,
  });
}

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
      'INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, name, email',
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

// POST /api/auth/forgot-password { email }
router.post('/forgot-password', resetRequestLimiter, asyncHandler(async (req, res) => {
  if (!resetMailer || !config.smtp.from) {
    throw new HttpError(503, 'Password reset email is not configured yet. Please contact an admin.');
  }
  const email = requiredText(req.body.email, 'Email', 200).toLowerCase();
  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address');

  const [user] = await query('SELECT id, email FROM users WHERE email = $1', [email]);
  if (user) {
    const token = randomBytes(32).toString('hex');
    const tokenHash = hashResetToken(token);
    await query(
      `INSERT INTO password_reset_tokens (token_hash, user_id, expires_at)
       VALUES ($1, $2, now() + interval '30 minutes')
       ON CONFLICT (user_id) DO UPDATE SET
         token_hash = EXCLUDED.token_hash,
         expires_at = EXCLUDED.expires_at,
         used_at = NULL,
         created_at = now()`,
      [tokenHash, user.id],
    );
    const resetUrl = `${config.appBaseUrl}/reset-password#${token}`;
    try {
      await sendResetEmail(user.email, resetUrl);
    } catch (error) {
      console.error('Password reset email delivery failed:', error.message);
      await query('DELETE FROM password_reset_tokens WHERE token_hash = $1', [tokenHash]);
    }
  }

  // Same response for known and unknown accounts to prevent email enumeration.
  res.json({ message: 'If an account matches that email, a password reset link will be sent.' });
}));

// POST /api/auth/reset-password { token, password }
router.post('/reset-password', asyncHandler(async (req, res) => {
  const token = requiredText(req.body.token, 'Reset token', 128);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!/^[a-f0-9]{64}$/i.test(token)) throw badRequest('This reset link is invalid or expired. Request a new one.');
  if (password.length < 8) throw badRequest('Password must be at least 8 characters');
  if (password.length > 100) throw badRequest('Password is too long');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT user_id FROM password_reset_tokens
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
       FOR UPDATE`,
      [hashResetToken(token)],
    );
    if (!result.rows[0]) throw badRequest('This reset link is invalid or expired. Request a new one.');
    const userId = result.rows[0].user_id;
    const passwordHash = await bcrypt.hash(password, 10);
    await client.query('UPDATE users SET password_hash = $1, auth_version = auth_version + 1 WHERE id = $2', [passwordHash, userId]);
    await client.query('UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [userId]);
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
