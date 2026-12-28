import { Router } from 'express';
import { query } from '../db.js';
import { asyncHandler, badRequest } from '../utils.js';
import { pushPublicKey } from '../push.js';

const router = Router();
const TYPES = ['files', 'timetable', 'polls', 'board', 'deadlines', 'students', 'syllabus'];

router.get('/push-key', (_req, res) => res.json({ publicKey: pushPublicKey }));
router.post('/push-subscription', asyncHandler(async (req, res) => {
  const subscription = req.body?.subscription;
  let endpoint;
  try { endpoint = new URL(subscription?.endpoint); } catch { throw badRequest('Invalid push subscription'); }
  if (endpoint.protocol !== 'https:' || !subscription?.keys?.p256dh || !subscription?.keys?.auth) throw badRequest('Invalid push subscription');
  await query(`INSERT INTO push_subscriptions (endpoint, user_id, subscription) VALUES ($1, $2, $3)
    ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, subscription = EXCLUDED.subscription, updated_at = now()`,
  [subscription.endpoint, req.userId, JSON.stringify(subscription)]);
  res.status(204).end();
}));
router.delete('/push-subscription', asyncHandler(async (req, res) => {
  await query('DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2', [req.userId, req.query.endpoint || '']);
  res.status(204).end();
}));

router.get('/', asyncHandler(async (req, res) => {
  await query(
    `INSERT INTO campus_activity_reads (user_id, activity_type)
     SELECT $1, unnest($2::text[])
     ON CONFLICT (user_id, activity_type) DO NOTHING`,
    [req.userId, TYPES],
  );
  const rows = await query(
    `SELECT reads.activity_type AS type, count(activity.id)::int AS count
       FROM campus_activity_reads reads
       LEFT JOIN campus_activity activity
         ON activity.activity_type = reads.activity_type
        AND activity.created_at > reads.read_at
        AND (activity.actor_id IS NULL OR activity.actor_id <> $1)
      WHERE reads.user_id = $1
      GROUP BY reads.activity_type`,
    [req.userId],
  );
  const [fileCount] = await query(
    `SELECT count(*)::int AS count FROM resources r
      JOIN campus_activity_reads baseline ON baseline.user_id = $1 AND baseline.activity_type = 'files'
     WHERE r.created_at > baseline.read_at AND r.uploader_id IS DISTINCT FROM $1
       AND NOT EXISTS (SELECT 1 FROM resource_reads rr WHERE rr.user_id = $1 AND rr.resource_id = r.id)`, [req.userId],
  );
  const files = await query(
    `SELECT r.id, r.subject, COALESCE(NULLIF(btrim(r.chapter), ''), 'General') AS chapter
       FROM resources r JOIN campus_activity_reads baseline ON baseline.user_id = $1 AND baseline.activity_type = 'files'
      WHERE r.created_at > baseline.read_at AND r.uploader_id IS DISTINCT FROM $1
        AND NOT EXISTS (SELECT 1 FROM resource_reads rr WHERE rr.user_id = $1 AND rr.resource_id = r.id)`, [req.userId],
  );
  res.json({ counts: { ...Object.fromEntries(rows.map((row) => [row.type, row.count])), files: fileCount.count }, unreadFiles: files });
}));

router.post('/read-file/:id', asyncHandler(async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) throw badRequest('Invalid file');
  await query(`INSERT INTO resource_reads (user_id, resource_id)
    SELECT $1, id FROM resources WHERE id = $2 ON CONFLICT (user_id, resource_id) DO NOTHING`, [req.userId, req.params.id]);
  res.status(204).end();
}));

router.post('/read-files', asyncHandler(async (req, res) => {
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || ids.length > 1000 || ids.some((id) => !/^\d+$/.test(String(id)))) throw badRequest('Invalid files');
  await query(`INSERT INTO resource_reads (user_id, resource_id)
    SELECT $1, id FROM resources WHERE id = ANY($2::int[]) ON CONFLICT (user_id, resource_id) DO NOTHING`, [req.userId, ids]);
  res.status(204).end();
}));

router.post('/read/:type', asyncHandler(async (req, res) => {
  const { type } = req.params;
  if (!TYPES.includes(type)) throw badRequest('Unknown notification section');
  await query(
    `INSERT INTO campus_activity_reads (user_id, activity_type, read_at)
     VALUES ($1, $2, now())
     ON CONFLICT (user_id, activity_type) DO UPDATE SET read_at = EXCLUDED.read_at`,
    [req.userId, type],
  );
  res.status(204).end();
}));

export default router;
