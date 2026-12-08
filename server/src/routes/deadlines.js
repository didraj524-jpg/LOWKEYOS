import { Router } from 'express';
import { query } from '../db.js';
import { requireAdmin } from '../middleware/requireAdmin.js';
import { asyncHandler, badRequest, notFound, parseId, requiredText, optionalText, DATE_RE } from '../utils.js';

const router = Router();

export const DEADLINE_COLUMNS = 'id, title, subject, due_date, done, created_at';

export const readDate = (value) => {
  if (value === null || value === '' || value === undefined) return null;
  if (typeof value !== 'string' || !DATE_RE.test(value) || Number.isNaN(Date.parse(value))) {
    throw badRequest('Due date must look like 2026-12-31');
  }
  return value;
};

// Official deadlines are shared by the class; each student tracks completion privately.
router.get('/official', asyncHandler(async (req, res) => {
  const deadlines = await query(
    `SELECT d.id, d.title, d.subject, d.due_date, COALESCE(c.done, false) AS done, d.created_at
       FROM official_deadlines d
       LEFT JOIN official_deadline_completions c
         ON c.official_deadline_id = d.id AND c.user_id = $1
      ORDER BY COALESCE(c.done, false), d.due_date NULLS LAST, d.id`,
    [req.userId],
  );
  res.json({ deadlines });
}));

router.post('/official', requireAdmin, asyncHandler(async (req, res) => {
  const title = requiredText(req.body.title, 'Title', 150);
  const subject = optionalText(req.body.subject, 'Subject', 100);
  const dueDate = readDate(req.body.due_date);
  const [deadline] = await query(
    `INSERT INTO official_deadlines (created_by, title, subject, due_date)
     VALUES ($1, $2, $3, $4) RETURNING id, title, subject, due_date, created_at`,
    [req.userId, title, subject, dueDate],
  );
  await query("INSERT INTO campus_activity (activity_type, actor_id) VALUES ('deadlines', $1)", [req.userId]);
  res.status(201).json({ deadline: { ...deadline, done: false } });
}));

router.put('/official/:id', requireAdmin, asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const title = requiredText(req.body.title, 'Title', 150);
  const subject = optionalText(req.body.subject, 'Subject', 100);
  const dueDate = readDate(req.body.due_date);
  const [deadline] = await query(
    `UPDATE official_deadlines SET title = $1, subject = $2, due_date = $3
      WHERE id = $4 RETURNING id, title, subject, due_date, created_at`,
    [title, subject, dueDate, id],
  );
  if (!deadline) throw notFound('Official deadline not found');
  await query("INSERT INTO campus_activity (activity_type, actor_id) VALUES ('deadlines', $1)", [req.userId]);
  res.json({ deadline });
}));

router.patch('/official/:id', asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  if (typeof req.body.done !== 'boolean') throw badRequest('done must be true or false');
  const [exists] = await query('SELECT id FROM official_deadlines WHERE id = $1', [id]);
  if (!exists) throw notFound('Official deadline not found');
  const [completion] = await query(
    `INSERT INTO official_deadline_completions (user_id, official_deadline_id, done)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, official_deadline_id)
     DO UPDATE SET done = EXCLUDED.done, updated_at = now()
     RETURNING done`,
    [req.userId, id, req.body.done],
  );
  res.json({ done: completion.done });
}));

router.delete('/official/:id', requireAdmin, asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const rows = await query('DELETE FROM official_deadlines WHERE id = $1 RETURNING id', [id]);
  if (!rows.length) throw notFound('Official deadline not found');
  await query("INSERT INTO campus_activity (activity_type, actor_id) VALUES ('deadlines', $1)", [req.userId]);
  res.status(204).end();
}));

// GET /api/deadlines?status=open|done|all   (default: all)
router.get('/', asyncHandler(async (req, res) => {
  const status = req.query.status || 'all';
  const filter = status === 'open' ? 'AND done = false' : status === 'done' ? 'AND done = true' : '';
  const deadlines = await query(
    `SELECT ${DEADLINE_COLUMNS} FROM deadlines
      WHERE user_id = $1 ${filter}
      ORDER BY done, due_date NULLS LAST, id`,
    [req.userId],
  );
  res.json({ deadlines });
}));

router.post('/', asyncHandler(async (req, res) => {
  const title = requiredText(req.body.title, 'Title', 150);
  const subject = optionalText(req.body.subject, 'Subject', 100);
  const dueDate = readDate(req.body.due_date);
  const [deadline] = await query(
    `INSERT INTO deadlines (user_id, title, subject, due_date) VALUES ($1, $2, $3, $4)
     RETURNING ${DEADLINE_COLUMNS}`,
    [req.userId, title, subject, dueDate],
  );
  res.status(201).json({ deadline });
}));

// PATCH changes only the fields you send, e.g. { "done": true }.
router.patch('/:id', asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const sets = [];
  const values = [id, req.userId];
  const set = (column, value) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };

  if ('title' in req.body) set('title', requiredText(req.body.title, 'Title', 150));
  if ('subject' in req.body) set('subject', optionalText(req.body.subject, 'Subject', 100));
  if ('due_date' in req.body) set('due_date', readDate(req.body.due_date));
  if ('done' in req.body) {
    if (typeof req.body.done !== 'boolean') throw badRequest('done must be true or false');
    set('done', req.body.done);
  }
  if (!sets.length) throw badRequest('Nothing to update');

  const [deadline] = await query(
    `UPDATE deadlines SET ${sets.join(', ')} WHERE id = $1 AND user_id = $2 RETURNING ${DEADLINE_COLUMNS}`,
    values,
  );
  if (!deadline) throw notFound('Deadline not found');
  res.json({ deadline });
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const rows = await query('DELETE FROM deadlines WHERE id = $1 AND user_id = $2 RETURNING id', [id, req.userId]);
  if (!rows.length) throw notFound('Deadline not found');
  res.status(204).end();
}));

export default router;
