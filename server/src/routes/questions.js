import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { query } from '../db.js';
import { createDirectDownloadUrl, deleteUpload, sendUpload, storeUpload } from '../storage.js';
import { asyncHandler, HttpError, badRequest, notFound, parseId, requiredText } from '../utils.js';

const router = Router();
const MAX_IMAGE_BYTES = 500 * 1024;
const uploadDir = path.resolve(config.uploadDir);
const imageDir = path.join(uploadDir, 'course-questions');
await fs.mkdir(imageDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: imageDir,
    filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.upload`),
  }),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.webp', '.jpg', '.jpeg'].includes(ext)) {
      return cb(new HttpError(400, 'Images are compressed before upload and must be WEBP or JPEG'));
    }
    cb(null, true);
  },
});
const parseQuestionImage = (req, res, next) => upload.single('image')(req, res, (err) => {
  if (err?.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, 'The compressed image must be 500 KB or smaller.'));
  next(err);
});

const isAdmin = (req) => config.adminEmails.includes(String(req.userEmail || '').toLowerCase());
const removeTempFile = (filePath) => fs.unlink(filePath).catch(() => {});

async function checkImageSignature(file) {
  const handle = await fs.open(file.path, 'r');
  try {
    const bytes = Buffer.alloc(12);
    await handle.read(bytes, 0, bytes.length, 0);
    const webp = bytes.subarray(0, 4).toString('latin1') === 'RIFF'
      && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
    const jpeg = bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    if (!webp && !jpeg) throw badRequest('That image does not match its file type');
    return webp ? 'image/webp' : 'image/jpeg';
  } finally {
    await handle.close();
  }
}

function localImagePath(key) {
  if (!String(key).startsWith('course-questions/')) throw new Error('Invalid course question image key');
  const filename = path.basename(key);
  return path.join(imageDir, filename);
}

async function deleteQuestionImage(key) {
  if (['s3', 'b2'].includes(config.uploadStorage)) await deleteUpload(key);
  else await fs.unlink(localImagePath(key)).catch((err) => { if (err.code !== 'ENOENT') throw err; });
}

// Called periodically by the server and can also be run by an external cron job.
// Failed object deletions leave the database reference intact so a later pass retries.
export async function cleanupExpiredQuestionImages() {
  const expired = await query(
    `SELECT id, status, image_key
       FROM course_questions
      WHERE status = 'deleted'
         OR (image_key IS NOT NULL AND (
              status = 'resolved' OR created_at <= now() - interval '7 days'
            ))
      ORDER BY created_at ASC
      LIMIT 100`,
  );

  for (const question of expired) {
    try {
      if (question.image_key) await deleteQuestionImage(question.image_key);
      if (question.status === 'deleted') {
        await query('DELETE FROM course_questions WHERE id = $1 AND status = \'deleted\'', [question.id]);
      } else if (question.image_key) {
        await query(
          `UPDATE course_questions
              SET image_key = NULL, image_name = NULL, image_type = NULL, image_bytes = NULL
            WHERE id = $1 AND image_key = $2`,
          [question.id, question.image_key],
        );
      }
    } catch (err) {
      console.error(`Could not clean course question ${question.id} attachment:`, err.message);
    }
  }
}

router.get('/subjects', asyncHandler(async (_req, res) => {
  const subjects = await query(
    `SELECT DISTINCT subject FROM course_questions
      WHERE status <> 'deleted' ORDER BY subject ASC LIMIT 100`,
  );
  res.json({ subjects: subjects.map(({ subject }) => subject) });
}));

router.get('/', asyncHandler(async (req, res) => {
  const subject = req.query.subject ? String(req.query.subject).trim().slice(0, 100) : null;
  const questions = await query(
    `SELECT q.id, q.user_id, u.name AS author_name,
            lower(u.email) = ANY($2::text[]) AS author_is_admin,
            q.subject, q.body, q.status, q.created_at, q.resolved_at,
            (q.image_key IS NOT NULL AND q.status = 'open'
              AND q.created_at > now() - interval '7 days') AS has_image,
            q.image_name, q.image_bytes,
            q.user_id = $1 AS is_mine,
            COALESCE((
              SELECT json_agg(json_build_object(
                'id', a.id, 'body', a.body, 'authorName', au.name,
                'isAdmin', lower(au.email) = ANY($2::text[]),
                'isMine', a.user_id = $1, 'createdAt', a.created_at
              ) ORDER BY a.created_at ASC)
              FROM (
                SELECT id, question_id, user_id, body, created_at
                  FROM course_question_answers
                 WHERE question_id = q.id
                 ORDER BY created_at ASC LIMIT 50
              ) a JOIN users au ON au.id = a.user_id
            ), '[]'::json) AS answers
       FROM course_questions q
       JOIN users u ON u.id = q.user_id
      WHERE q.status <> 'deleted' AND ($3::text IS NULL OR lower(btrim(q.subject)) = lower(btrim($3)))
      ORDER BY CASE WHEN q.status = 'open' THEN 0 ELSE 1 END, q.created_at DESC
      LIMIT 100`,
    [req.userId, config.adminEmails, subject],
  );
  res.json({ questions });
}));

const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'You are posting too quickly. Please wait a little and try again.' },
});

router.post('/', writeLimiter, parseQuestionImage, asyncHandler(async (req, res) => {
  const file = req.file;
  let storedRemotely = false;
  let inserted = false;
  let imageKey = null;
  try {
    const subject = requiredText(req.body?.subject, 'Subject', 100);
    const body = requiredText(req.body?.body, 'Question', 4000);
    let imageType = null;
    if (file) {
      imageType = await checkImageSignature(file);
      if (file.size > MAX_IMAGE_BYTES) throw new HttpError(413, 'The compressed image must be 500 KB or smaller.');
      const extension = imageType === 'image/webp' ? '.webp' : '.jpg';
      imageKey = `course-questions/${crypto.randomUUID()}${extension}`;
      if (['s3', 'b2'].includes(config.uploadStorage)) {
        await storeUpload(imageKey, file.path, imageType, file.size);
        storedRemotely = true;
      } else {
        const target = localImagePath(imageKey);
        await fs.rename(file.path, target);
      }
    }

    const [question] = await query(
      `INSERT INTO course_questions
         (user_id, subject, body, image_key, image_name, image_type, image_bytes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, subject, body, status, created_at`,
      [req.userId, subject, body, imageKey,
        file ? path.basename(file.originalname).slice(0, 200) : null,
        imageType, file?.size || null],
    );
    inserted = true;
    if (file && storedRemotely) await removeTempFile(file.path);
    res.status(201).json({ question });
  } catch (err) {
    if (file && !storedRemotely) {
      if (imageKey && config.uploadStorage === 'local') {
        await fs.unlink(localImagePath(imageKey)).catch(() => {});
      } else {
        await removeTempFile(file.path);
      }
    }
    if (storedRemotely && !inserted) await deleteUpload(imageKey).catch(() => {});
    throw err;
  }
}));

router.get('/:id/image', asyncHandler(async (req, res) => {
  const [question] = await query(
    `SELECT image_key, image_name, image_type, image_bytes
       FROM course_questions
      WHERE id = $1 AND status = 'open' AND created_at > now() - interval '7 days'`,
    [parseId(req.params.id)],
  );
  if (!question?.image_key) throw notFound('This diagram has expired or was removed');
  if (req.query.direct === 'true') {
    const url = await createDirectDownloadUrl(question.image_key, question.image_name || 'diagram.webp', {
      inline: true, contentType: question.image_type || 'image/webp', expiresIn: 900,
    });
    if (url) return res.json({ url });
  }
  if (await sendUpload(res, question.image_key, question.image_name || 'diagram.webp', {
    inline: true,
    contentType: question.image_type || 'image/webp',
  })) return;
  res.type(question.image_type || 'image/webp');
  res.set('Content-Disposition', `inline; filename="${path.basename(question.image_name || 'diagram.webp').replace(/["\\\\\r\n]/g, '_')}"`);
  res.set('Content-Length', String(question.image_bytes));
  res.sendFile(localImagePath(question.image_key));
}));

router.post('/:id/answers', writeLimiter, asyncHandler(async (req, res) => {
  const questionId = parseId(req.params.id);
  const [question] = await query('SELECT status FROM course_questions WHERE id = $1', [questionId]);
  if (!question || question.status === 'deleted') throw notFound('Question not found');
  if (question.status === 'resolved') throw new HttpError(409, 'This question is resolved and no longer accepts answers.');
  const body = requiredText(req.body?.body, 'Answer', 2000);
  const [answer] = await query(
    `INSERT INTO course_question_answers (question_id, user_id, body)
     VALUES ($1, $2, $3) RETURNING id, body, created_at`,
    [questionId, req.userId, body],
  );
  res.status(201).json({ answer, authorIsAdmin: isAdmin(req) });
}));

router.patch('/:id/status', asyncHandler(async (req, res) => {
  const questionId = parseId(req.params.id);
  const status = req.body?.status;
  if (!['open', 'resolved'].includes(status)) throw badRequest('Choose open or resolved');
  const [question] = await query('SELECT user_id FROM course_questions WHERE id = $1 AND status <> \'deleted\'', [questionId]);
  if (!question) throw notFound('Question not found');
  if (question.user_id !== req.userId && !isAdmin(req)) throw new HttpError(403, 'Only the question author or an admin can update its status');
  const [updated] = await query(
    `UPDATE course_questions
        SET status = $2, resolved_at = CASE WHEN $2 = 'resolved' THEN COALESCE(resolved_at, now()) ELSE NULL END
      WHERE id = $1 RETURNING id, status, resolved_at`,
    [questionId, status],
  );
  if (status === 'resolved') await cleanupExpiredQuestionImages();
  res.json({ question: updated });
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const questionId = parseId(req.params.id);
  const [question] = await query('SELECT user_id, image_key FROM course_questions WHERE id = $1 AND status <> \'deleted\'', [questionId]);
  if (!question) throw notFound('Question not found');
  if (question.user_id !== req.userId && !isAdmin(req)) throw new HttpError(403, 'You can delete only your own questions');

  if (!question.image_key) {
    await query('DELETE FROM course_questions WHERE id = $1', [questionId]);
  } else {
    // Soft-delete until the file is removed; the periodic cleanup retries transient B2 failures.
    await query(`UPDATE course_questions SET status = 'deleted' WHERE id = $1`, [questionId]);
    await cleanupExpiredQuestionImages();
  }
  res.status(204).end();
}));

export default router;
