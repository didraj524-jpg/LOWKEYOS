import { Router } from 'express';
import { query } from '../db.js';
import { asyncHandler, HttpError, notFound, requiredText } from '../utils.js';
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

// GET /api/admin/support/unread-count — new student messages not yet opened by an admin.
router.get('/support/unread-count', asyncHandler(async (_req, res) => {
  const [result] = await query(
    `SELECT COUNT(*)::int AS unread_count
       FROM support_threads t
       JOIN support_messages m ON m.student_id = t.student_id
      WHERE m.sender_role = 'student'
        AND (t.admin_read_at IS NULL OR m.created_at > t.admin_read_at)`,
  );
  res.json({ unreadCount: result.unread_count });
}));

// GET /api/admin/support/threads — all student support conversations.
router.get('/support/threads', asyncHandler(async (_req, res) => {
  const threads = await query(
    `SELECT t.student_id, u.name AS student_name, u.email AS student_email,
            t.status, t.updated_at,
            latest.body AS latest_message, latest.sender_role AS latest_sender_role,
            latest.created_at AS latest_message_at, unread.unread_count
       FROM support_threads t
       JOIN users u ON u.id = t.student_id
       LEFT JOIN LATERAL (
         SELECT body, sender_role, created_at
           FROM support_messages
          WHERE student_id = t.student_id
          ORDER BY id DESC
          LIMIT 1
       ) latest ON true
       LEFT JOIN LATERAL (
         SELECT COUNT(*)::int AS unread_count
           FROM support_messages
          WHERE student_id = t.student_id
            AND sender_role = 'student'
            AND (t.admin_read_at IS NULL OR created_at > t.admin_read_at)
       ) unread ON true
      ORDER BY (t.status = 'open') DESC, t.updated_at DESC`,
  );
  res.json({ threads });
}));

// GET /api/admin/support/threads/:studentId — one student's private thread.
router.get('/support/threads/:studentId', asyncHandler(async (req, res) => {
  const studentId = parseStudentId(req.params.studentId);
  const [thread] = await query(
    `SELECT t.student_id, u.name AS student_name, u.email AS student_email, t.status, t.updated_at
       FROM support_threads t
       JOIN users u ON u.id = t.student_id
      WHERE t.student_id = $1`,
    [studentId],
  );
  if (!thread) throw notFound('Support conversation not found');
  await query('UPDATE support_threads SET admin_read_at = now() WHERE student_id = $1', [studentId]);
  const messages = await query(
    `SELECT id, sender_role, body, created_at
       FROM support_messages
      WHERE student_id = $1
      ORDER BY id ASC
      LIMIT 500`,
    [studentId],
  );
  res.json({ thread, messages });
}));

// POST /api/admin/support/threads/:studentId/messages — reply as an admin.
router.post('/support/threads/:studentId/messages', asyncHandler(async (req, res) => {
  const studentId = parseStudentId(req.params.studentId);
  const body = requiredText(req.body?.body, 'Message', 4000);
  const [thread] = await query('SELECT student_id FROM support_threads WHERE student_id = $1', [studentId]);
  if (!thread) throw notFound('Support conversation not found');
  const [message] = await query(
    `INSERT INTO support_messages (student_id, sender_id, sender_role, body)
     VALUES ($1, $2, 'admin', $3)
     RETURNING id, sender_role, body, created_at`,
    [studentId, req.userId, body],
  );
  await query("UPDATE support_threads SET status = 'open', updated_at = now() WHERE student_id = $1", [studentId]);
  res.status(201).json({ message });
}));

// PATCH /api/admin/support/threads/:studentId — resolve or reopen a thread.
router.patch('/support/threads/:studentId', asyncHandler(async (req, res) => {
  const studentId = parseStudentId(req.params.studentId);
  const status = req.body?.status;
  if (status !== 'open' && status !== 'resolved') throw new HttpError(400, 'Status must be open or resolved');
  const [thread] = await query(
    'UPDATE support_threads SET status = $2, updated_at = now() WHERE student_id = $1 RETURNING student_id, status, updated_at',
    [studentId, status],
  );
  if (!thread) throw notFound('Support conversation not found');
  res.json({ thread });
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
