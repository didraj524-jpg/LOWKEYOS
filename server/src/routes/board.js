import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { query } from '../db.js';
import { createDirectDownloadUrl, createDirectUploadUrl, deleteUpload, inspectDirectUpload, isPreviewableContentType, sendUpload, storeUpload } from '../storage.js';
import { asyncHandler, HttpError, badRequest, notFound, parseId, requiredText } from '../utils.js';

const router = Router();
const execFileAsync = promisify(execFile);
const MONTHLY_STUDENT_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES = 300 * 1024;
const MAX_DIRECT_UPLOAD_BYTES = config.maxUploadBytes;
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

function directSignatureMatches(signature, ext) {
  if (ext === '.pdf') return signature.subarray(0, 4).toString('latin1') === '%PDF';
  if (ext === '.png') return signature.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (ext === '.jpg' || ext === '.jpeg') return signature.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (ext === '.webp') return signature.subarray(0, 4).toString('latin1') === 'RIFF' && signature.subarray(8, 12).toString('latin1') === 'WEBP';
  return false;
}

const isAdmin = (req) => config.adminEmails.includes(String(req.userEmail || '').toLowerCase());
const removeTempFile = (filePath) => fs.unlink(filePath).catch(() => {});
async function removeBoardAttachment(key) {
  if (!key) return;
  try {
    if (['s3', 'b2'].includes(config.uploadStorage)) await deleteUpload(key);
    else await fs.unlink(path.join(uploadDir, path.basename(key))).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  } catch (error) {
    console.error('Could not remove deleted board attachment:', error.message);
    throw new HttpError(502, 'The attachment could not be removed from storage, so the post was not deleted. Please try again or contact an admin.');
  }
}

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

async function compressBoardPdf(file, { bestEffort = false } = {}) {
  if (file.size <= MAX_ATTACHMENT_BYTES) return;
  const originalSize = file.size;
  const optimizedPath = `${file.path}.compressed.pdf`;
  for (const profile of ['/ebook', '/screen']) {
    try {
      await execFileAsync('gs', [
        '-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.4', `-dPDFSETTINGS=${profile}`,
        '-dNOPAUSE', '-dBATCH', '-dSAFER', '-dQUIET', '-dDetectDuplicateImages=true',
        `-sOutputFile=${optimizedPath}`, file.path,
      ], { timeout: 120_000, maxBuffer: 1024 * 1024 });
      const optimized = await fs.stat(optimizedPath);
      if (optimized.size > 0 && (optimized.size <= MAX_ATTACHMENT_BYTES
        || (bestEffort && optimized.size < originalSize))) {
        await fs.rename(optimizedPath, file.path);
        file.size = optimized.size;
        return;
      }
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`Campus Board PDF compression (${profile}) failed:`, err.message);
    } finally {
      await fs.unlink(optimizedPath).catch(() => {});
    }
  }
  if (bestEffort) return;
  throw new HttpError(413, 'This PDF is too large after compression. Try a smaller PDF or fewer pages.');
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
            (SELECT COUNT(*)::int FROM campus_post_likes pl WHERE pl.post_id = p.id) AS like_count,
            EXISTS(SELECT 1 FROM campus_post_likes pl WHERE pl.post_id = p.id AND pl.user_id = $1) AS liked_by_me,
            COALESCE((
              SELECT json_agg(json_build_object(
                'id', c.id, 'body', c.body, 'authorName', cu.name,
                'isAdmin', lower(cu.email) = ANY($2::text[]),
                'isMine', c.user_id = $1, 'createdAt', c.created_at,
                'likeCount', (SELECT COUNT(*)::int FROM campus_comment_likes cl WHERE cl.comment_id = c.id),
                'likedByMe', EXISTS(SELECT 1 FROM campus_comment_likes cl WHERE cl.comment_id = c.id AND cl.user_id = $1)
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
      WHERE p.status <> 'hidden' OR $3::boolean OR p.user_id = $1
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
    const adminUpload = isAdmin(req);
    if (!CATEGORIES.has(category)) throw badRequest('Choose a valid post category');

    if (file) {
      await checkSignature(file);
      if (!adminUpload && path.extname(file.originalname).toLowerCase() === '.pdf') await compressBoardPdf(file);
      if (!adminUpload && file.size > MAX_ATTACHMENT_BYTES) {
        throw new HttpError(413, 'This attachment is too large after compression. Try a smaller file.');
      }
      if (!adminUpload) {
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
    await query("INSERT INTO campus_activity (activity_type, actor_id) VALUES ('board', $1)", [req.userId]);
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

// Use a short-lived URL so B2-bound attachments do not pass through Render.
// The regular multipart route remains the fallback for unsupported setups.
router.post('/posts/upload-url', writeLimiter, asyncHandler(async (req, res) => {
  const fileName = path.basename(requiredText(req.body?.fileName, 'File name', 200));
  const ext = path.extname(fileName).toLowerCase();
  const contentType = ALLOWED[ext];
  const size = Number(req.body?.fileSize);
  const category = req.body?.category;
  requiredText(req.body?.body, 'Post', 4000);
  if (!CATEGORIES.has(category)) throw badRequest('Choose a valid post category');
  if (!contentType) throw badRequest('Attach a PDF, PNG, JPG or WEBP file');
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_DIRECT_UPLOAD_BYTES) throw new HttpError(413, 'File must be 50 MB or smaller');
  if (!isAdmin(req) && size > MAX_ATTACHMENT_BYTES) throw new HttpError(413, 'This attachment must be optimized to 300 KB or smaller before direct upload.');
  const key = `board-attachments/${crypto.randomUUID()}${ext}`;
  try {
    const uploadUrl = await createDirectUploadUrl(key, contentType);
    res.json({ key, uploadUrl, contentType, expiresIn: 300 });
  } catch (error) {
    if (/unavailable for local storage|need a separate S3-compatible application key/i.test(error.message)) {
      throw new HttpError(503, 'Direct uploads are not configured; use the standard upload.');
    }
    throw error;
  }
}));

router.post('/posts/complete-upload', writeLimiter, asyncHandler(async (req, res) => {
  const key = String(req.body?.key || '');
  const match = key.match(/^board-attachments\/[0-9a-f-]{36}\.(pdf|png|jpe?g|webp)$/i);
  if (!match) throw badRequest('Invalid upload reference');
  const ext = `.${match[1].toLowerCase()}`;
  const body = requiredText(req.body?.body, 'Post', 4000);
  const category = req.body?.category;
  if (!CATEGORIES.has(category)) throw badRequest('Choose a valid post category');
  const fileName = path.basename(requiredText(req.body?.fileName, 'File name', 200));
  if (path.extname(fileName).toLowerCase() !== ext) throw badRequest('File name does not match the upload');
  const [alreadyUsed] = await query('SELECT id FROM campus_posts WHERE attachment_key = $1 LIMIT 1', [key]);
  if (alreadyUsed) throw new HttpError(409, 'This upload has already been attached to a post');

  let usageMonth = null;
  let reservedBytes = 0;
  let reserved = false;
  let inserted = false;
  try {
    const uploaded = await inspectDirectUpload(key);
    if (!uploaded.size || uploaded.size > MAX_DIRECT_UPLOAD_BYTES) throw new HttpError(413, 'File must be 50 MB or smaller');
    if (uploaded.contentType !== ALLOWED[ext] || !directSignatureMatches(uploaded.signature, ext)) {
      throw badRequest(`That file does not look like a real ${ext.slice(1).toUpperCase()}`);
    }
    if (!isAdmin(req) && uploaded.size > MAX_ATTACHMENT_BYTES) throw new HttpError(413, 'This attachment is too large after compression. Try a smaller file.');
    if (!isAdmin(req)) {
      usageMonth = await reserveStudentUpload(req.userId, uploaded.size);
      reservedBytes = uploaded.size;
      reserved = true;
    }
    const [post] = await query(
      `INSERT INTO campus_posts (user_id, category, body, attachment_key, attachment_name, attachment_type, attachment_bytes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, category, body, status, attachment_name, attachment_type, attachment_bytes, created_at`,
      [req.userId, category, body, key, fileName, ALLOWED[ext], uploaded.size],
    );
    inserted = true;
    await query("INSERT INTO campus_activity (activity_type, actor_id) VALUES ('board', $1)", [req.userId]);
    res.status(201).json({ post });
  } catch (error) {
    if (!inserted) {
      await deleteUpload(key).catch(() => {});
      if (reserved) await releaseStudentUpload(req.userId, usageMonth, reservedBytes).catch(() => {});
    }
    throw error;
  }
}));

router.post('/posts/abort-upload', writeLimiter, asyncHandler(async (req, res) => {
  const key = String(req.body?.key || '');
  if (!/^board-attachments\/[0-9a-f-]{36}\.(pdf|png|jpe?g|webp)$/i.test(key)) throw badRequest('Invalid upload reference');
  const [existing] = await query('SELECT id FROM campus_posts WHERE attachment_key = $1 LIMIT 1', [key]);
  if (!existing) await deleteUpload(key);
  res.status(204).end();
}));

router.get('/posts/:id/attachment', asyncHandler(async (req, res) => {
  const [post] = await query(
    'SELECT user_id, status, attachment_key, attachment_name, attachment_type FROM campus_posts WHERE id = $1',
    [parseId(req.params.id)],
  );
  if (!post || !post.attachment_key || (post.status === 'hidden' && !isAdmin(req) && String(post.user_id) !== String(req.userId))) {
    throw notFound('Attachment not found');
  }
  const inline = req.query.inline === 'true';
  if (inline && !isPreviewableContentType(post.attachment_type)) throw new HttpError(415, 'This file type cannot be previewed');
  res.set('X-Content-Type-Options', 'nosniff');
  if (req.query.direct === 'true') {
    const url = await createDirectDownloadUrl(post.attachment_key, post.attachment_name, {
      inline, contentType: post.attachment_type, ...(inline ? { expiresIn: 900 } : {}),
    });
    if (url) return res.json({ url });
  }
  if (await sendUpload(res, post.attachment_key, post.attachment_name, { inline, contentType: post.attachment_type })) return;
  if (inline) {
    res.set('Content-Disposition', 'inline');
    res.set('Content-Type', post.attachment_type);
    return res.sendFile(path.join(uploadDir, path.basename(post.attachment_key)));
  }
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

router.put('/posts/:id/like', writeLimiter, asyncHandler(async (req, res) => {
  const postId = parseId(req.params.id);
  const [post] = await query('SELECT status FROM campus_posts WHERE id = $1', [postId]);
  if (!post || (post.status === 'hidden' && !isAdmin(req))) throw notFound('Post not found');
  await query(
    'INSERT INTO campus_post_likes (post_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [postId, req.userId],
  );
  const [likes] = await query(
    `SELECT COUNT(*)::int AS like_count,
            EXISTS(SELECT 1 FROM campus_post_likes WHERE post_id = $1 AND user_id = $2) AS liked_by_me
       FROM campus_post_likes WHERE post_id = $1`,
    [postId, req.userId],
  );
  res.json({ likeCount: likes.like_count, likedByMe: likes.liked_by_me });
}));

router.get('/posts/:id/likes', asyncHandler(async (req, res) => {
  const postId = parseId(req.params.id);
  const [post] = await query(
    `SELECT id FROM campus_posts
      WHERE id = $1 AND (status <> 'hidden' OR $2::boolean OR user_id = $3)`,
    [postId, isAdmin(req), req.userId],
  );
  if (!post) throw notFound('Post not found');

  const likers = await query(
    `SELECT u.name
       FROM campus_post_likes pl
       JOIN users u ON u.id = pl.user_id
      WHERE pl.post_id = $1
      ORDER BY pl.created_at ASC, lower(u.name) ASC`,
    [postId],
  );
  res.json({ likers });
}));

router.delete('/posts/:id/like', writeLimiter, asyncHandler(async (req, res) => {
  const postId = parseId(req.params.id);
  const [post] = await query('SELECT status FROM campus_posts WHERE id = $1', [postId]);
  if (!post || (post.status === 'hidden' && !isAdmin(req))) throw notFound('Post not found');
  await query('DELETE FROM campus_post_likes WHERE post_id = $1 AND user_id = $2', [postId, req.userId]);
  const [likes] = await query(
    `SELECT COUNT(*)::int AS like_count,
            EXISTS(SELECT 1 FROM campus_post_likes WHERE post_id = $1 AND user_id = $2) AS liked_by_me
       FROM campus_post_likes WHERE post_id = $1`,
    [postId, req.userId],
  );
  res.json({ likeCount: likes.like_count, likedByMe: likes.liked_by_me });
}));

router.put('/posts/:postId/comments/:commentId/like', writeLimiter, asyncHandler(async (req, res) => {
  const postId = parseId(req.params.postId);
  const commentId = parseId(req.params.commentId);
  const [comment] = await query(
    `SELECT p.status FROM campus_comments c
       JOIN campus_posts p ON p.id = c.post_id
      WHERE c.id = $1 AND c.post_id = $2`,
    [commentId, postId],
  );
  if (!comment || (comment.status === 'hidden' && !isAdmin(req))) throw notFound('Comment not found');
  await query(
    'INSERT INTO campus_comment_likes (comment_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [commentId, req.userId],
  );
  const [likes] = await query(
    `SELECT COUNT(*)::int AS like_count,
            EXISTS(SELECT 1 FROM campus_comment_likes WHERE comment_id = $1 AND user_id = $2) AS liked_by_me
       FROM campus_comment_likes WHERE comment_id = $1`,
    [commentId, req.userId],
  );
  res.json({ likeCount: likes.like_count, likedByMe: likes.liked_by_me });
}));

router.delete('/posts/:postId/comments/:commentId/like', writeLimiter, asyncHandler(async (req, res) => {
  const postId = parseId(req.params.postId);
  const commentId = parseId(req.params.commentId);
  const [comment] = await query(
    `SELECT p.status FROM campus_comments c
       JOIN campus_posts p ON p.id = c.post_id
      WHERE c.id = $1 AND c.post_id = $2`,
    [commentId, postId],
  );
  if (!comment || (comment.status === 'hidden' && !isAdmin(req))) throw notFound('Comment not found');
  await query('DELETE FROM campus_comment_likes WHERE comment_id = $1 AND user_id = $2', [commentId, req.userId]);
  const [likes] = await query(
    `SELECT COUNT(*)::int AS like_count,
            EXISTS(SELECT 1 FROM campus_comment_likes WHERE comment_id = $1 AND user_id = $2) AS liked_by_me
       FROM campus_comment_likes WHERE comment_id = $1`,
    [commentId, req.userId],
  );
  res.json({ likeCount: likes.like_count, likedByMe: likes.liked_by_me });
}));

router.delete('/posts/:postId/comments/:commentId', asyncHandler(async (req, res) => {
  const postId = parseId(req.params.postId);
  const commentId = parseId(req.params.commentId);
  const [existing] = await query(
    `SELECT c.user_id FROM campus_comments c
       JOIN campus_posts p ON p.id = c.post_id
      WHERE c.id = $1 AND c.post_id = $2`,
    [commentId, postId],
  );
  if (!existing) throw notFound('Comment not found');
  if (String(existing.user_id) !== String(req.userId) && !isAdmin(req)) {
    throw new HttpError(403, 'You can only delete your own comments');
  }
  const [comment] = await query(
    'DELETE FROM campus_comments WHERE id = $1 AND post_id = $2 RETURNING id',
    [commentId, postId],
  );
  if (!comment) throw notFound('Comment not found');
  res.status(204).end();
}));

router.delete('/posts/:id', asyncHandler(async (req, res) => {
  const postId = parseId(req.params.id);
  const [post] = await query('SELECT user_id, attachment_key FROM campus_posts WHERE id = $1', [postId]);
  if (!post) throw notFound('Post not found');
  if (String(post.user_id) !== String(req.userId) && !isAdmin(req)) {
    throw new HttpError(403, 'You can only delete your own posts');
  }
  await removeBoardAttachment(post.attachment_key);
  await query('DELETE FROM campus_posts WHERE id = $1', [postId]);
  res.status(204).end();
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
