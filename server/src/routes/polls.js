import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { pool, query } from '../db.js';
import { requireAdmin } from '../middleware/requireAdmin.js';
import { asyncHandler, HttpError, badRequest, notFound, parseId, requiredText } from '../utils.js';

const router = Router();
const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'You are voting too quickly. Please wait a little and try again.' },
});

router.get('/', asyncHandler(async (req, res) => {
  const polls = await query(
    `SELECT p.id, p.question, p.show_voters AS "showVoters", p.closes_at AS "closesAt",
            p.created_at AS "createdAt", (p.closes_at IS NOT NULL AND p.closes_at <= now()) AS closed,
            (SELECT v.option_id FROM campus_poll_votes v WHERE v.poll_id = p.id AND v.user_id = $1) AS "myOptionId",
            COALESCE((
              SELECT json_agg(json_build_object(
                'id', o.id, 'label', o.label,
                'voteCount', (SELECT count(*)::int FROM campus_poll_votes v WHERE v.option_id = o.id),
                'voters', CASE WHEN p.show_voters THEN COALESCE((
                  SELECT json_agg(json_build_object('name', u.name) ORDER BY v.created_at, lower(u.name))
                    FROM campus_poll_votes v JOIN users u ON u.id = v.user_id WHERE v.option_id = o.id
                ), '[]'::json) ELSE '[]'::json END
              ) ORDER BY o.position)
              FROM campus_poll_options o WHERE o.poll_id = p.id
            ), '[]'::json) AS options
       FROM campus_polls p ORDER BY p.created_at DESC LIMIT 100`,
    [req.userId],
  );
  res.json({ polls });
}));

router.post('/', requireAdmin, writeLimiter, asyncHandler(async (req, res) => {
  const question = requiredText(req.body?.question, 'Question', 240);
  const options = req.body?.options;
  if (!Array.isArray(options) || options.length < 2 || options.length > 8) {
    throw badRequest('A poll needs between 2 and 8 options');
  }
  const labels = options.map((label, index) => requiredText(label, `Option ${index + 1}`, 120));
  if (new Set(labels.map((label) => label.toLocaleLowerCase())).size !== labels.length) {
    throw badRequest('Poll options must be unique');
  }
  let closesAt = null;
  if (req.body?.closesAt) {
    const date = new Date(req.body.closesAt);
    if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) throw badRequest('Closing time must be in the future');
    closesAt = date.toISOString();
  }
  const showVoters = req.body?.showVoters === true;
  const client = await pool.connect();
  let poll;
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO campus_polls (created_by, question, show_voters, closes_at)
       VALUES ($1, $2, $3, $4) RETURNING id, question, show_voters AS "showVoters", closes_at AS "closesAt", created_at AS "createdAt"`,
      [req.userId, question, showVoters, closesAt],
    );
    poll = inserted.rows[0];
    for (const [position, label] of labels.entries()) {
      await client.query('INSERT INTO campus_poll_options (poll_id, label, position) VALUES ($1, $2, $3)', [poll.id, label, position]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  await query("INSERT INTO campus_activity (activity_type, actor_id) VALUES ('polls', $1)", [req.userId]);
  const createdOptions = await query(
    `SELECT id, label, 0::int AS "voteCount", '[]'::json AS voters
       FROM campus_poll_options WHERE poll_id = $1 ORDER BY position`,
    [poll.id],
  );
  res.status(201).json({ poll: { ...poll, closed: false, myOptionId: null, options: createdOptions } });
}));

router.put('/:id/vote', writeLimiter, asyncHandler(async (req, res) => {
  const pollId = parseId(req.params.id);
  const optionId = parseId(req.body?.optionId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: polls } = await client.query('SELECT id, closes_at FROM campus_polls WHERE id = $1 FOR UPDATE', [pollId]);
    if (!polls[0]) throw notFound('Poll not found');
    if (polls[0].closes_at && new Date(polls[0].closes_at).getTime() <= Date.now()) {
      throw new HttpError(409, 'This poll is closed');
    }
    const { rows: options } = await client.query('SELECT id FROM campus_poll_options WHERE id = $1 AND poll_id = $2', [optionId, pollId]);
    if (!options[0]) throw badRequest('Choose an option from this poll');
    await client.query(
      `INSERT INTO campus_poll_votes (poll_id, option_id, user_id) VALUES ($1, $2, $3)
       ON CONFLICT (poll_id, user_id) DO UPDATE SET option_id = EXCLUDED.option_id, created_at = now()`,
      [pollId, optionId, req.userId],
    );
    const { rows: counts } = await client.query(
      `SELECT o.id, count(v.user_id)::int AS "voteCount",
              CASE WHEN p.show_voters THEN COALESCE(
                json_agg(json_build_object('name', u.name) ORDER BY v.created_at, lower(u.name)) FILTER (WHERE v.user_id IS NOT NULL),
                '[]'::json
              ) ELSE '[]'::json END AS voters
         FROM campus_poll_options o JOIN campus_polls p ON p.id = o.poll_id
         LEFT JOIN campus_poll_votes v ON v.option_id = o.id
         LEFT JOIN users u ON u.id = v.user_id
        WHERE o.poll_id = $1 GROUP BY o.id, p.show_voters, o.position ORDER BY o.position`,
      [pollId],
    );
    await client.query('COMMIT');
    res.json({ myOptionId: optionId, options: counts });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

router.delete('/:id', requireAdmin, writeLimiter, asyncHandler(async (req, res) => {
  const [poll] = await query('DELETE FROM campus_polls WHERE id = $1 RETURNING id', [parseId(req.params.id)]);
  if (!poll) throw notFound('Poll not found');
  res.status(204).end();
}));

export default router;
