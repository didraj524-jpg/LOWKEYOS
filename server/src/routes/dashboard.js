import { Router } from 'express';
import { query } from '../db.js';
import { asyncHandler, badRequest } from '../utils.js';
import { SLOT_COLUMNS } from './timetable.js';
import { DEADLINE_COLUMNS } from './deadlines.js';

const router = Router();

// GET /api/dashboard?day=0   (day: 0 = Monday ... 6 = Sunday, sent by the browser
// so "today" follows the student's own clock, not the server's)
router.get('/', asyncHandler(async (req, res) => {
  const day = Number(req.query.day);
  if (!Number.isInteger(day) || day < 0 || day > 6) throw badRequest('day must be 0 to 6');
  const uid = req.userId;

  const [todaySlots, officialTodaySlots, nextDeadlines, officialNextDeadlines, counts] = await Promise.all([
    query(`SELECT ${SLOT_COLUMNS} FROM timetable_slots WHERE user_id = $1 AND day = $2 ORDER BY start_time`, [uid, day]),
    query(`SELECT ${SLOT_COLUMNS} FROM official_timetable_slots WHERE day = $1 ORDER BY start_time`, [day]),
    query(
      `SELECT ${DEADLINE_COLUMNS} FROM deadlines WHERE user_id = $1 AND done = false
        ORDER BY due_date NULLS LAST, id LIMIT 5`,
      [uid],
    ),
    query(
      `SELECT d.id, d.title, d.subject, d.due_date, false AS done, d.created_at
         FROM official_deadlines d
         LEFT JOIN official_deadline_completions c
           ON c.official_deadline_id = d.id AND c.user_id = $1
        WHERE COALESCE(c.done, false) = false
        ORDER BY d.due_date NULLS LAST, d.id LIMIT 5`,
      [uid],
    ),
    query(
      `SELECT
         (SELECT count(*) FROM deadlines WHERE user_id = $1 AND done = false)::int AS open_deadlines,
         (SELECT count(*) FROM official_deadlines d
            LEFT JOIN official_deadline_completions c
              ON c.official_deadline_id = d.id AND c.user_id = $1
           WHERE COALESCE(c.done, false) = false)::int AS official_open_deadlines,
         (SELECT count(*) FROM deadlines WHERE user_id = $1 AND done = false AND due_date < CURRENT_DATE)::int AS overdue,
         (SELECT count(*) FROM notes WHERE user_id = $1)::int AS notes,
         (SELECT count(*) FROM bookmarks WHERE user_id = $1)::int AS saved`,
      [uid],
    ),
  ]);

  res.json({ today_slots: todaySlots, official_today_slots: officialTodaySlots, next_deadlines: nextDeadlines, official_next_deadlines: officialNextDeadlines, counts: counts[0] });
}));

export default router;
