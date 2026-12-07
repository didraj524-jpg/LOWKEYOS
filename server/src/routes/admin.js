import { Router } from 'express';
import { query } from '../db.js';
import { asyncHandler, HttpError } from '../utils.js';
import { config } from '../config.js';

const router = Router();

const parseStudentId = (value) => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'Invalid student account');
  return id;
};

// GET /api/admin/students — roster and enrollment count, protected in app.js.
router.get('/students', asyncHandler(async (req, res) => {
  const students = await query(
    'SELECT id, name, email, banned_at, created_at FROM users ORDER BY lower(name), created_at',
  );
  res.json({ count: students.length, students });
}));

// PATCH /api/admin/students/:id/ban — ban or restore a student account.
router.patch('/students/:id/ban', asyncHandler(async (req, res) => {
  const id = parseStudentId(req.params.id);
  if (String(id) === String(req.userId)) throw new HttpError(400, 'You cannot ban your own account');
  const [target] = await query('SELECT email FROM users WHERE id = $1', [id]);
  if (!target) throw new HttpError(404, 'Student account not found');
  if (config.adminEmails.includes(String(target.email).toLowerCase())) {
    throw new HttpError(403, 'Admin accounts cannot be banned here');
  }

  const banned = req.body?.banned === true;
  const [student] = await query(
    banned
      ? 'UPDATE users SET banned_at = COALESCE(banned_at, now()) WHERE id = $1 RETURNING id, banned_at'
      : 'UPDATE users SET banned_at = NULL WHERE id = $1 RETURNING id, banned_at',
    [id],
  );
  res.json({ student });
}));

// DELETE /api/admin/students/:id — permanently remove a student account.
router.delete('/students/:id', asyncHandler(async (req, res) => {
  const id = parseStudentId(req.params.id);
  if (String(id) === String(req.userId)) throw new HttpError(400, 'You cannot delete your own account');
  const [target] = await query('SELECT email FROM users WHERE id = $1', [id]);
  if (!target) throw new HttpError(404, 'Student account not found');
  if (config.adminEmails.includes(String(target.email).toLowerCase())) {
    throw new HttpError(403, 'Admin accounts cannot be deleted here');
  }

  await query('DELETE FROM users WHERE id = $1', [id]);
  res.status(204).end();
}));

// GET /api/admin/resource-views — latest successful shared-file downloads.
router.get('/resource-views', asyncHandler(async (_req, res) => {
  const views = await query(
    `SELECT v.id, v.viewed_at, u.name AS student_name, u.email AS student_email,
            r.title AS resource_title, r.subject, r.kind
       FROM resource_views v
       JOIN users u ON u.id = v.user_id
       JOIN resources r ON r.id = v.resource_id
      ORDER BY v.viewed_at DESC
      LIMIT 200`,
  );
  res.json({ views });
}));

export default router;
