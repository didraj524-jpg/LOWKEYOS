import { Router } from 'express';
import { pool, query } from '../db.js';
import { requireAdmin } from '../middleware/requireAdmin.js';
import { asyncHandler, badRequest, notFound, parseId, requiredText, optionalText, TIME_RE } from '../utils.js';

const router = Router();

// to_char turns the TIME column into a simple "09:00" string for the frontend.
export const SLOT_COLUMNS = `id, day, to_char(start_time, 'HH24:MI') AS start_time,
  to_char(end_time, 'HH24:MI') AS end_time, subject, room, kind`;

const KINDS = ['Lecture', 'Lab', 'Tutorial'];

const readSlot = (body) => {
  const day = Number(body.day);
  if (!Number.isInteger(day) || day < 0 || day > 6) throw badRequest('Day must be 0 (Monday) to 6 (Sunday)');
  if (!TIME_RE.test(body.start_time || '') || !TIME_RE.test(body.end_time || '')) {
    throw badRequest('Times must look like 09:00');
  }
  if (body.end_time <= body.start_time) throw badRequest('End time must be after start time');
  const kind = body.kind || 'Lecture';
  if (!KINDS.includes(kind)) throw badRequest(`Type must be one of: ${KINDS.join(', ')}`);
  return {
    day,
    start: body.start_time,
    end: body.end_time,
    subject: requiredText(body.subject, 'Subject', 100),
    room: optionalText(body.room, 'Room', 50),
    kind,
  };
};

// Official schedule is visible to every logged-in student; only admins may change it.
router.get('/official', asyncHandler(async (_req, res) => {
  const slots = await query(
    `SELECT ${SLOT_COLUMNS} FROM official_timetable_slots ORDER BY day, start_time`,
  );
  res.json({ slots });
}));

router.post('/official', requireAdmin, asyncHandler(async (req, res) => {
  const s = readSlot(req.body);
  const [slot] = await query(
    `INSERT INTO official_timetable_slots (created_by, day, start_time, end_time, subject, room, kind)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${SLOT_COLUMNS}`,
    [req.userId, s.day, s.start, s.end, s.subject, s.room, s.kind],
  );
  await query("INSERT INTO campus_activity (activity_type, actor_id) VALUES ('timetable', $1)", [req.userId]);
  res.status(201).json({ slot });
}));

router.put('/official/:id', requireAdmin, asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const s = readSlot(req.body);
  const [slot] = await query(
    `UPDATE official_timetable_slots
        SET day = $1, start_time = $2, end_time = $3, subject = $4, room = $5, kind = $6
      WHERE id = $7 RETURNING ${SLOT_COLUMNS}`,
    [s.day, s.start, s.end, s.subject, s.room, s.kind, id],
  );
  if (!slot) throw notFound('Official class not found');
  await query("INSERT INTO campus_activity (activity_type, actor_id) VALUES ('timetable', $1)", [req.userId]);
  res.json({ slot });
}));

router.delete('/official/:id', requireAdmin, asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const rows = await query('DELETE FROM official_timetable_slots WHERE id = $1 RETURNING id', [id]);
  if (!rows.length) throw notFound('Official class not found');
  await query("INSERT INTO campus_activity (activity_type, actor_id) VALUES ('timetable', $1)", [req.userId]);
  res.status(204).end();
}));

router.post('/clone-official', asyncHandler(async (req, res) => {
  const client = await pool.connect();
  let addedCount = 0;
  try {
    await client.query('BEGIN');
    // Serialize repeat/concurrent copy requests for one student without a schema constraint.
    await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.userId]);
    const inserted = await client.query(
      `INSERT INTO timetable_slots (user_id, day, start_time, end_time, subject, room, kind)
       SELECT $1, schedule_row.day, schedule_row.start_time, schedule_row.end_time, schedule_row.subject, schedule_row.room, schedule_row.kind
         FROM (
           SELECT DISTINCT ON (day, start_time, end_time, subject)
                  day, start_time, end_time, subject, room, kind
             FROM official_timetable_slots
            ORDER BY day, start_time, end_time, subject, room, kind
         ) AS schedule_row
        WHERE NOT EXISTS (
          SELECT 1 FROM timetable_slots existing
           WHERE existing.user_id = $1
             AND existing.day = schedule_row.day
             AND existing.start_time = schedule_row.start_time
             AND existing.end_time = schedule_row.end_time
             AND existing.subject = schedule_row.subject
        )
       RETURNING id`,
      [req.userId],
    );
    addedCount = inserted.rowCount;
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  const slots = await query(
    `SELECT ${SLOT_COLUMNS} FROM timetable_slots WHERE user_id = $1 ORDER BY day, start_time, id`,
    [req.userId],
  );
  res.json({ addedCount, slots });
}));

// GET /api/timetable -> every slot of the week for this student
router.get('/', asyncHandler(async (req, res) => {
  const slots = await query(
    `SELECT ${SLOT_COLUMNS} FROM timetable_slots WHERE user_id = $1 ORDER BY day, start_time`,
    [req.userId],
  );
  res.json({ slots });
}));

router.post('/', asyncHandler(async (req, res) => {
  const s = readSlot(req.body);
  const [slot] = await query(
    `INSERT INTO timetable_slots (user_id, day, start_time, end_time, subject, room, kind)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${SLOT_COLUMNS}`,
    [req.userId, s.day, s.start, s.end, s.subject, s.room, s.kind],
  );
  res.status(201).json({ slot });
}));

router.put('/:id', asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const s = readSlot(req.body);
  // "AND user_id = $1" is what stops one student editing another student's data.
  const [slot] = await query(
    `UPDATE timetable_slots
        SET day = $3, start_time = $4, end_time = $5, subject = $6, room = $7, kind = $8
      WHERE id = $2 AND user_id = $1 RETURNING ${SLOT_COLUMNS}`,
    [req.userId, id, s.day, s.start, s.end, s.subject, s.room, s.kind],
  );
  if (!slot) throw notFound('Class not found');
  res.json({ slot });
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const rows = await query('DELETE FROM timetable_slots WHERE id = $1 AND user_id = $2 RETURNING id', [id, req.userId]);
  if (!rows.length) throw notFound('Class not found');
  res.status(204).end();
}));

export default router;
