import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { pool, query } from '../db.js';
import { signToken, requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError, badRequest, requiredText } from '../utils.js';
import { config } from '../config.js';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { emailVerificationConfigured, sendEmailCode, sendEmailVerificationCode } from '../email.js';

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
const registrationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 6,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many sign-up attempts. Please try again later.' },
});
const verificationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many verification attempts. Please wait and try again.' },
});

const hashRecoveryCode = (code) => createHash('sha256').update(code.replace(/[\s-]/g, '').toLowerCase()).digest('hex');
const formatRecoveryCode = (code) => code.match(/.{1,4}/g).join('-');
const hashEmailCode = (email, code) => createHmac('sha256', config.jwtSecret)
  .update(`${email}:${code}`)
  .digest('hex');
const matchesEmailCode = (email, code, expected) => {
  const actualHash = Buffer.from(hashEmailCode(email, code), 'hex');
  const expectedHash = Buffer.from(expected, 'hex');
  return actualHash.length === expectedHash.length && timingSafeEqual(actualHash, expectedHash);
};

async function createAndSendEmailCode({ name, email, passwordHash }) {
  const [pending] = await query('SELECT last_sent_at FROM pending_email_verifications WHERE email = $1', [email]);
  if (pending && Date.now() - new Date(pending.last_sent_at).getTime() < 60_000) {
    throw new HttpError(429, 'Please wait a minute before requesting another code.');
  }
  const code = process.env.NODE_ENV === 'test' ? '123456' : String(randomInt(0, 1_000_000)).padStart(6, '0');
  const codeHash = hashEmailCode(email, code);
  await query(
    `INSERT INTO pending_email_verifications (email, name, password_hash, code_hash, attempts, expires_at, last_sent_at)
     VALUES ($1, $2, $3, $4, 0, now() + interval '15 minutes', now())
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash,
       code_hash = EXCLUDED.code_hash, attempts = 0, expires_at = EXCLUDED.expires_at, last_sent_at = now()`,
    [email, name, passwordHash, codeHash],
  );
  try {
    await sendEmailVerificationCode(email, code);
  } catch (error) {
    await query('DELETE FROM pending_email_verifications WHERE email = $1 AND code_hash = $2', [email, codeHash]).catch(() => {});
    throw error;
  }
}

const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  isAdmin: config.adminEmails.includes(String(u.email).toLowerCase()),
});

// POST /api/auth/register  { name, email, password }
router.post('/register', registrationLimiter, asyncHandler(async (req, res) => {
  const name = requiredText(req.body.name, 'Name', 80);
  const email = requiredText(req.body.email, 'Email', 200).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address');
  if (password.length < 8) throw badRequest('Password must be at least 8 characters');
  if (password.length > 100) throw badRequest('Password is too long');
  if (!emailVerificationConfigured()) throw new HttpError(503, 'Email verification is not configured yet. Please try again later.');
  const [existing] = await query('SELECT id FROM users WHERE lower(email) = $1', [email]);
  if (existing) throw new HttpError(409, 'An account with this email already exists');

  const passwordHash = await bcrypt.hash(password, 10);
  await createAndSendEmailCode({ name, email, passwordHash });
  res.status(202).json({ verificationRequired: true, email });
}));

// POST /api/auth/verify-email { email, code }
router.post('/verify-email', verificationLimiter, asyncHandler(async (req, res) => {
  const email = requiredText(req.body.email, 'Email', 200).toLowerCase();
  const code = typeof req.body.code === 'string' ? req.body.code.replace(/\s/g, '') : '';
  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address');
  if (!/^\d{6}$/.test(code)) throw badRequest('Enter the six-digit code from your email.');

  const client = await pool.connect();
  let committed = false;
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT email, name, password_hash, code_hash, attempts, expires_at
       FROM pending_email_verifications WHERE email = $1 FOR UPDATE`,
      [email],
    );
    const pending = result.rows[0];
    if (!pending) throw badRequest('This verification code is invalid or expired. Start sign-up again.');
    if (pending.attempts >= 5 || new Date(pending.expires_at).getTime() <= Date.now()) {
      await client.query('DELETE FROM pending_email_verifications WHERE email = $1', [email]);
      await client.query('COMMIT');
      committed = true;
      throw badRequest('This verification code is invalid or expired. Start sign-up again.');
    }
    if (!matchesEmailCode(email, code, pending.code_hash)) {
      await client.query('UPDATE pending_email_verifications SET attempts = attempts + 1 WHERE email = $1', [email]);
      await client.query('COMMIT');
      committed = true;
      throw badRequest('That verification code is incorrect.');
    }
    const inserted = await client.query(
      `WITH new_user AS (
         INSERT INTO users (name, email, password_hash, email_verified_at) VALUES ($1, $2, $3, now())
         RETURNING id, name, email
       ), activity AS (
         INSERT INTO campus_activity (activity_type, actor_id)
         SELECT 'students', id FROM new_user
         RETURNING id
       )
       SELECT id, name, email FROM new_user`,
      [pending.name, email, pending.password_hash],
    );
    await client.query('DELETE FROM pending_email_verifications WHERE email = $1', [email]);
    await client.query('COMMIT');
    committed = true;
    const user = inserted.rows[0];
    res.status(201).json({ token: signToken(user), user: publicUser(user) });
  } catch (error) {
    if (!committed) await client.query('ROLLBACK').catch(() => {});
    if (error.code === '23505') throw new HttpError(409, 'An account with this email already exists');
    throw error;
  } finally {
    client.release();
  }
}));

// POST /api/auth/verify-email/resend { email }
router.post('/verify-email/resend', verificationLimiter, asyncHandler(async (req, res) => {
  const email = requiredText(req.body.email, 'Email', 200).toLowerCase();
  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address');
  const [pending] = await query('SELECT name, password_hash FROM pending_email_verifications WHERE email = $1', [email]);
  if (pending) await createAndSendEmailCode({ ...pending, email });
  res.status(202).json({ message: 'If a sign-up is pending for this address, a new code has been sent.' });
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
router.post('/forgot-password', recoveryRequestLimiter, asyncHandler(async (req, res) => {
  const email = requiredText(req.body.email, 'Email', 200).toLowerCase();
  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address');
  const genericMessage = 'If that verified email belongs to an active account, a password reset code will be sent.';
  const [user] = await query('SELECT email FROM users WHERE lower(email) = $1 AND banned_at IS NULL AND email_verified_at IS NOT NULL', [email]);
  if (!user || !emailVerificationConfigured()) {
    res.status(202).json({ message: genericMessage });
    return;
  }

  const [pending] = await query('SELECT last_sent_at FROM pending_password_resets WHERE email = $1', [email]);
  if (pending && Date.now() - new Date(pending.last_sent_at).getTime() < 60_000) {
    res.status(202).json({ message: genericMessage });
    return;
  }

  const code = process.env.NODE_ENV === 'test' ? '123456' : String(randomInt(0, 1_000_000)).padStart(6, '0');
  const codeHash = hashEmailCode(email, code);
  await query(
    `INSERT INTO pending_password_resets (email, code_hash, attempts, expires_at, last_sent_at)
     VALUES ($1, $2, 0, now() + interval '15 minutes', now())
     ON CONFLICT (email) DO UPDATE SET code_hash = EXCLUDED.code_hash, attempts = 0,
       expires_at = EXCLUDED.expires_at, last_sent_at = now(), created_at = now()`,
    [email, codeHash],
  );
  try {
    await sendEmailCode(email, code, 'password-reset');
  } catch (error) {
    await query('DELETE FROM pending_password_resets WHERE email = $1 AND code_hash = $2', [email, codeHash]).catch(() => {});
    if (error instanceof HttpError && error.status === 503) {
      res.status(202).json({ message: genericMessage });
      return;
    }
    throw error;
  }
  res.status(202).json({ message: genericMessage });
}));

// POST /api/auth/forgot-password/manual { email, message } — fallback for legacy accounts without usable email.
router.post('/forgot-password/manual', recoveryRequestLimiter, asyncHandler(async (req, res) => {
  const email = requiredText(req.body.email, 'Email', 200).toLowerCase();
  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address');
  const message = typeof req.body.message === 'string' ? req.body.message.trim().slice(0, 600) : '';
  await query(
    `INSERT INTO account_recovery_requests (user_id, message)
     SELECT id, $2 FROM users WHERE lower(email) = $1 AND banned_at IS NULL
     ON CONFLICT DO NOTHING`,
    [email, message],
  );
  res.status(202).json({ message: 'If an active account matches, an admin recovery request has been recorded. An admin will verify your identity through a trusted campus channel.' });
}));

// POST /api/auth/reset-password { email, code, password }
router.post('/reset-password', recoveryCodeLimiter, asyncHandler(async (req, res) => {
  const email = requiredText(req.body.email, 'Email', 200).toLowerCase();
  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address');
  const code = requiredText(req.body.code, 'Recovery code', 32).replace(/[\s-]/g, '').toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (password.length < 8) throw badRequest('Password must be at least 8 characters');
  if (password.length > 100) throw badRequest('Password is too long');

  if (/^\d{6}$/.test(code)) {
    const client = await pool.connect();
    let committed = false;
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `SELECT code_hash, attempts, expires_at
           FROM pending_password_resets
          WHERE email = $1
          FOR UPDATE`,
        [email],
      );
      const pending = result.rows[0];
      if (!pending || pending.attempts >= 5 || new Date(pending.expires_at).getTime() <= Date.now()) {
        if (pending) await client.query('DELETE FROM pending_password_resets WHERE email = $1', [email]);
        await client.query('COMMIT');
        committed = true;
        throw badRequest('That reset code is invalid or expired. Request a new one.');
      }
      if (!matchesEmailCode(email, code, pending.code_hash)) {
        await client.query('UPDATE pending_password_resets SET attempts = attempts + 1 WHERE email = $1', [email]);
        await client.query('COMMIT');
        committed = true;
        throw badRequest('That reset code is incorrect.');
      }
      const updated = await client.query(
        `UPDATE users SET password_hash = $1, auth_version = auth_version + 1
          WHERE lower(email) = $2 AND banned_at IS NULL AND email_verified_at IS NOT NULL
          RETURNING id`,
        [await bcrypt.hash(password, 10), email],
      );
      if (!updated.rows[0]) throw badRequest('That reset code is invalid or expired. Request a new one.');
      await client.query('DELETE FROM pending_password_resets WHERE email = $1', [email]);
      await client.query(
        `UPDATE account_recovery_requests
            SET status = 'replaced', recovery_code_hash = NULL,
                recovery_code_expires_at = NULL, recovery_code_used_at = NULL
          WHERE user_id = $1 AND status = 'approved' AND recovery_code_used_at IS NULL`,
        [updated.rows[0].id],
      );
      await client.query('COMMIT');
      committed = true;
      res.json({ message: 'Your password has been reset. Sign in with your new password.' });
      return;
    } catch (error) {
      if (!committed) await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  if (!/^[a-f0-9]{12}$/.test(code)) throw badRequest('The recovery code is invalid or expired. Ask an admin for help.');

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
    await client.query(
      'DELETE FROM pending_password_resets WHERE email = (SELECT email FROM users WHERE id = $1)',
      [userId],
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
