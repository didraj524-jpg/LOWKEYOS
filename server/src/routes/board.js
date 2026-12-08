import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { query } from '../db.js';
import { deleteUpload, sendUpload, storeUpload } from '../storage.js';
import { asyncHandler, HttpError, badRequest, notFound, parseId, requiredText } from '../utils.js';

const router = Router();
const MONTHLY_STUDENT_UPLOAD_BYTES = 5 * 1024 * 1024;
const CATEGORIES = new Set(['thought', 'question', 'idea', 'issue']);
const STATUSES = new Set(['open', 'in_progress', 'resolved', 'hidden']);
const uploadDir = path.resolve(config.uploadDir);
await fs.mkdir(uploadDir, { recursive: true });

const ALLOWED = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};
const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED[ext]) return cb(new HttpError(400, 'Attach a PDF, PNG, JPG or WEBP file'));
    cb(null, true);
  },
});

const isAdmin = (req) => config.adminEmails.includes(String(req.userEmail || '').toLowerCase());
const removeTempFile = (filePath) => fs.unlink(filePath).catch(() => {});

async function checkSignature(file) {
  const ext = path.extname(file.originalname).toLowerCase();
  const handle = await fs.open(file.path, 'r');
  try {
    const bytes = Buffer.alloc(12);
    await handle.read(bytes, 0, 12, 0);
    const valid = ext === '.pdf'
      ? bytes.subarray(0, 4).toString('latin1') === '%PDF'
      : ext === '.png'
        ? bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
        : ext === '.jpg' || ext === '.jpeg'
          ? bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
          : ext === '.webp'
            ? bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP'
            : false;
    if (!valid) throw badRequest('That attachment does not match its file type');
  } finally {
    await handle.close();
  }
}

async function reserveStudentUpload(userId, bytes) {
  const [usage] = await query(
    `INSERT INTO campus_upload_usage (user_id, month_start, bytes_used)
     VALUES ($1, date_trunc('month', now())::date, $2)
     ON CONFLICT (user_id, month_start) DO UPDATE
       SET bytes_used = campus_upload_usage.bytes_used + EXCLUDED.bytes_used
       WHERE campus_upload_usage.bytes_used + EXCLUDED.bytes_used <= $3
     RETURNING month_start::text AS month_start`,
    [userId, bytes, MONTHLY_STUDENT_UPLOAD_BYTES],
  );
  if (!usage) throw new HttpError(413, 'You have reached the 5 MB monthly attachment limit. It resets next month.');
  return usage.month_start;
}

async function releaseStudentUpload(userId, monthStart, bytes) {
  await query(
    `UPDATE campus_upload_usage
        SET bytes_used = GREATEST(0, bytes_used - $3)
      WHERE user_id = $1 AND month_start = $2::date`,
    [userId, monthStart, bytes],
  );
}

router.get('/quota', asyncHandler(async (req, res) => {
  if (isAdmin(req)) return res.json({ exempt: true, limitBytes: null, usedBytes: 0, remainingBytes: null });
  const [usage] = await query(
    `SELECT COALESCE(bytes_used, 0)::bigint AS used_bytes,
            date_trunc('month', now())::date::text AS month_start
       FROM (SELECT 1) seed
       LEFT JOIN campus_upload_usage ON user_id = $1 AND month_start = date_trunc('month', now())::date`,
    [req.userId],
  );
  const usedBytes = Number(usage.used_bytes);
  res.json({
    exempt: false,
    limitBytes: MONTHLY_STUDENT_UPLOAD_BYTES,
    usedBytes,
    remainingBytes: Math.max(0, MONTHLY_STUDENT_UPLOAD_BYTES - usedBytes),
    monthStart: usage.month_start,
  });
}));

router.get('/posts', asyncHandler(async (req, res) => {
  const admin = isAdmin(req);
  const posts = await query(
    `SELECT p.id, p.user_id, u.name AS author_name,
            lower(u.email) = ANY($2::text[]) AS author_is_admin,
            p.category, p.body, p.status, p.attachment_key, p.attachment_name,
            p.attachment_type, p.attachment_bytes, p.created_at,
            p.user_id = $1 AS is_mine,
            COALESCE((
              SELECT json_agg(json_build_object(
                'id', c.id, 'body', c.body, 'authorName', cu.name,
                'isAdmin', lower(cu.email) = ANY($2::text[]),
                'isMine', c.user_id = $1, 'createdAt', c.created_at
              ) ORDER BY c.created_at ASC)
              FROM (
                SELECT id, post_id, user_id, body, created_at
                  FROM campus_comments
                 WHERE post_id = p.id
                 ORDER BY created_at DESC
                 LIMIT 50
              ) c
              JOIN users cu ON cu.id = c.user_id
            ), '[]'::json) AS comments
       FROM campus_posts p
       JOIN users u ON u.id = p.user_id
      WHERE p.status <> 'hidden' OR $3::boolean
      ORDER BY p.created_at DESC
      LIMIT 100`,
    [req.userId, config.adminEmails, admin],
  );
  res.json({ posts });
}));

const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'You are posting too quickly. Please wait a little and try again.' },
});

router.post('/posts', writeLimiter, upload.single('attachment'), asyncHandler(async (req, res) => {
  const file = req.file;
  let monthStart = null;
  let reserved = false;
  let storedRemotely = false;
  let inserted = false;
  try {
    const body = requiredText(req.body?.body, 'Post', 4000);
    const category = req.body?.category;
    if (!CATEGORIES.has(category)) throw badRequest('Choose a valid post category');

    if (file) {
      await checkSignature(file);
      if (!isAdmin(req)) {
        monthStart = await reserveStudentUpload(req.userId, file.size);
        reserved = true;
      }
      if (['s3', 'b2'].includes(config.uploadStorage)) {
        await storeUpload(file.filename, file.path, ALLOWED[path.extname(file.originalname).toLowerCase()], file.size);
        storedRemotely = true;
      }
    }

    const [post] = await query(
      `INSERT INTO campus_posts
         (user_id, category, body, attachment_key, attachment_name, attachment_type, attachment_bytes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, category, body, status, attachment_name, attachment_type, attachment_bytes, created_at`,
      [req.userId, category, body, file?.filename || null, file?.originalname.slice(0, 200) || null,
        file ? ALLOWED[path.extname(file.originalname).toLowerCase()] : null, file?.size || null],
    );
    inserted = true;
    if (file && storedRemotely) await removeTempFile(file.path);
    res.status(201).json({ post });
  } catch (err) {
    if (file) {
      await removeTempFile(file.path);
      if (storedRemotely && !inserted) await deleteUpload(file.filename).catch(() => {});
    }
    if (reserved && !inserted) await releaseStudentUpload(req.userId, monthStart, file.size).catch(() => {});
    throw err;
  }
}));

router.get('/posts/:id/attachment', asyncHandler(async (req, res) => {
  const [post] = await query(
    'SELECT user_id, status, attachment_key, attachment_name, attachment_type FROM campus_posts WHERE id = $1',
    [parseId(req.params.id)],
  );
  if (!post || !post.attachment_key || (post.status === 'hidden' && !isAdmin(req))) throw notFound('Attachment not found');
  if (await sendUpload(res, post.attachment_key, post.attachment_name)) return;
  res.download(path.join(uploadDir, path.basename(post.attachment_key)), post.attachment_name);
}));

router.post('/posts/:id/comments', writeLimiter, asyncHandler(async (req, res) => {
  const postId = parseId(req.params.id);
  const [post] = await query('SELECT status FROM campus_posts WHERE id = $1', [postId]);
  if (!post || (post.status === 'hidden' && !isAdmin(req))) throw notFound('Post not found');
  const body = requiredText(req.body?.body, 'Comment', 2000);
  const [comment] = await query(
    `INSERT INTO campus_comments (post_id, user_id, body)
     VALUES ($1, $2, $3)
     RETURNING id, body, created_at`,
    [postId, req.userId, body],
  );
  res.status(201).json({ comment, authorIsAdmin: isAdmin(req) });
}));

router.patch('/posts/:id/status', asyncHandler(async (req, res) => {
  if (!isAdmin(req)) throw new HttpError(403, 'Admin access only');
  const status = req.body?.status;
  if (!STATUSES.has(status)) throw badRequest('Choose a valid post status');
  const [post] = await query(
    'UPDATE campus_posts SET status = $2 WHERE id = $1 RETURNING id, status',
    [parseId(req.params.id), status],
  );
  if (!post) throw notFound('Post not found');
  res.json({ post });
}));

export default router;
