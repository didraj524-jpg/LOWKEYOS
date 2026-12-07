import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { query } from '../db.js';
import { signToken, requireAuth } from '../middleware/auth.js';
import { asyncHandler, HttpError, badRequest, requiredText } from '../utils.js';
import { config } from '../config.js';

const router = Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

// GET /api/auth/me  -> the logged-in user (used to restore a session on page load)
router.get('/me', requireAuth, asyncHandler(async (req, res) => {
  const [user] = await query('SELECT id, name, email FROM users WHERE id = $1', [req.userId]);
  if (!user) throw new HttpError(401, 'Account no longer exists');
  res.json({ user: publicUser(user) });
}));

export default router;
