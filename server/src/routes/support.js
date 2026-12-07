import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { query } from '../db.js';
import { asyncHandler, requiredText } from '../utils.js';

const router = Router();

const messageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many messages. Please wait a little before sending more.' },
});

// Students can read only their own thread.
router.get('/', asyncHandler(async (req, res) => {
  const [thread] = await query(
    'SELECT student_id, status, created_at, updated_at FROM support_threads WHERE student_id = $1',
    [req.userId],
  );
  const messages = thread
    ? await query(
      `SELECT id, sender_role, body, created_at
         FROM support_messages
        WHERE student_id = $1
        ORDER BY id ASC
        LIMIT 500`,
      [req.userId],
    )
    : [];
  res.json({ thread: thread || null, messages });
}));

router.post('/messages', messageLimiter, asyncHandler(async (req, res) => {
  const body = requiredText(req.body?.body, 'Message', 4000);
  await query(
    `INSERT INTO support_threads (student_id, status)
     VALUES ($1, 'open')
     ON CONFLICT (student_id) DO UPDATE SET
       status = 'open', updated_at = now()`,
    [req.userId],
  );
  const [message] = await query(
    `INSERT INTO support_messages (student_id, sender_id, sender_role, body)
     VALUES ($1, $1, 'student', $2)
     RETURNING id, sender_role, body, created_at`,
    [req.userId, body],
  );
  await query('UPDATE support_threads SET updated_at = now() WHERE student_id = $1', [req.userId]);
  res.status(201).json({ message, status: 'open' });
}));

export default router;
