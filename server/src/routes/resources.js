import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { query } from '../db.js';
import {
  abortMultipartUpload, createDirectDownloadUrl, createDirectUploadUrl, createMultipartPartUrl, createMultipartPartUrls,
  createMultipartUpload, deleteUpload, finishMultipartUpload, inspectDirectUpload,
  isPreviewableContentType, sendUpload, storeUpload,
} from '../storage.js';
import { likePattern } from './notes.js';
import { asyncHandler, HttpError, badRequest, notFound, parseId, requiredText } from '../utils.js';

const router = Router();

// Limit incorrect shared PIN attempts once the library is exposed to the internet.
const pinAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Too many PIN attempts. Please wait 15 minutes and try again.' },
});

// Uploads are shared with the class, but only users with the server-configured PIN may add one.
const isValidUploadPin = (value) => {
  if (!config.uploadPin) return false;
  const provided = Buffer.from(value || '');
  const expected = Buffer.from(config.uploadPin);
  return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
};

const requireUploadPin = (req, _res, next) => {
  if (!config.uploadPin) return next(new HttpError(503, 'Admin uploads are disabled until UPLOAD_PIN is configured'));
  if (!isValidUploadPin(req.get('X-Upload-PIN'))) return next(new HttpError(403, 'The admin upload PIN is incorrect'));
  next();
};

// ---- File upload setup --------------------------------------------------
const uploadDir = path.resolve(config.uploadDir);
await fs.mkdir(uploadDir, { recursive: true });

const ALLOWED = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};
const MAX_DIRECT_UPLOAD_BYTES = config.maxUploadBytes;

const upload = multer({
  // Save with a random name so two uploads never clash and names can't escape the folder.
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (req, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED[ext]) return cb(new HttpError(400, 'Only PDF, PNG, JPG or WEBP files are allowed'));
    cb(null, true);
  },
});

// The file extension can be faked, so also check the first bytes of the file.
const matchesSignature = async (filePath, ext) => {
  const handle = await fs.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(12);
    await handle.read(buf, 0, 12, 0);
    if (ext === '.pdf') return buf.subarray(0, 4).toString('latin1') === '%PDF';
    if (ext === '.png') return buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    if (ext === '.jpg' || ext === '.jpeg') return buf.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    if (ext === '.webp') return buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP';
    return false;
  } finally {
    await handle.close();
  }
};

const removeFile = (filePath) => fs.unlink(filePath).catch(() => {});

const signatureMatches = (signature, ext) => {
  if (ext === '.pdf') return signature.subarray(0, 4).toString('latin1') === '%PDF';
  if (ext === '.png') return signature.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (ext === '.jpg' || ext === '.jpeg') return signature.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (ext === '.webp') return signature.subarray(0, 4).toString('latin1') === 'RIFF' && signature.subarray(8, 12).toString('latin1') === 'WEBP';
  return false;
};

// ---- Routes -------------------------------------------------------------

// GET /api/resources/folders — existing subjects and chapter names for upload suggestions.
router.get('/folders', asyncHandler(async (req, res) => {
  const [folders, yearRows] = await Promise.all([query(
    `SELECT subject, array_agg(chapter ORDER BY lower(chapter)) AS chapters
       FROM (
         SELECT DISTINCT btrim(subject) AS subject, btrim(chapter) AS chapter
           FROM resources
       ) existing
      WHERE subject <> ''
      GROUP BY subject
      ORDER BY lower(subject)`,
  ), query('SELECT DISTINCT year FROM resources WHERE year IS NOT NULL ORDER BY year DESC')]);
  res.json({ folders, years: yearRows.map(({ year }) => year) });
}));

// GET /api/resources?q=&kind=Notes|PYQ&saved=true
// Every student can browse everything. "bookmarked" and "is_mine" are for the asking student.
router.get('/', asyncHandler(async (req, res) => {
  const values = [req.userId];
  const where = [];
  const add = (sql, value) => {
    values.push(value);
    where.push(sql.replaceAll('?', `$${values.length}`));
  };

  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q) add('(r.title ILIKE ? OR r.subject ILIKE ? OR r.chapter ILIKE ?)', likePattern(q));
  if (req.query.kind === 'Notes' || req.query.kind === 'PYQ') add('r.kind = ?', req.query.kind);
  if (req.query.saved === 'true') where.push('b.user_id IS NOT NULL');
  if (typeof req.query.subject === 'string' && req.query.subject.trim()) {
    add('lower(btrim(r.subject)) = lower(?)', req.query.subject.trim());
  }
  if (typeof req.query.chapter === 'string' && req.query.chapter.trim()) {
    add("lower(btrim(COALESCE(NULLIF(r.chapter, ''), 'General'))) = lower(?)", req.query.chapter.trim());
  }
  if (typeof req.query.year === 'string' && /^\d{4}$/.test(req.query.year)) {
    add('r.year = ?', Number(req.query.year));
  }
  const requestedLimit = Number(req.query.limit);
  const resultLimit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(requestedLimit, 300)) : 100;

  const resources = await query(
    `SELECT r.id, r.title, r.subject, r.chapter, r.kind, r.year, r.file_name, r.mime_type, r.size_bytes, r.created_at,
            u.name AS uploader_name,
            (r.uploader_id = $1) AS is_mine,
            (b.user_id IS NOT NULL) AS bookmarked
       FROM resources r
       LEFT JOIN users u ON u.id = r.uploader_id
       LEFT JOIN bookmarks b ON b.resource_id = r.id AND b.user_id = $1
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY ${req.query.order === 'oldest' ? 'r.created_at ASC, r.id ASC' : 'r.created_at DESC, r.id DESC'}
      LIMIT $${values.length + 1}`,
    [...values, resultLimit],
  );
  res.json({ resources });
}));

// POST /api/resources/upload-url — issue a short-lived, exact-object upload URL.
router.post('/upload-url', pinAttemptLimiter, requireUploadPin, asyncHandler(async (req, res) => {
  const originalName = path.basename(requiredText(req.body.fileName, 'File name', 200));
  const ext = path.extname(originalName).toLowerCase();
  if (!ALLOWED[ext]) throw badRequest('Only PDF, PNG, JPG or WEBP files are allowed');
  const size = Number(req.body.fileSize);
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_DIRECT_UPLOAD_BYTES) {
    throw new HttpError(413, 'File must be 50 MB or smaller');
  }
  if (req.body.contentType !== ALLOWED[ext]) throw badRequest('File type does not match its extension');

  const key = `resources/${crypto.randomUUID()}${ext}`;
  let uploadUrl;
  try {
    uploadUrl = await createDirectUploadUrl(key, ALLOWED[ext]);
  } catch (err) {
    if (/unavailable for local storage|need a separate S3-compatible application key/i.test(err.message)) {
      throw new HttpError(503, 'Direct uploads are not configured; use the standard upload.');
    }
    throw err;
  }
  res.json({ key, uploadUrl, contentType: ALLOWED[ext], expiresIn: 300 });
}));

router.post('/refresh-upload-url', pinAttemptLimiter, requireUploadPin, asyncHandler(async (req, res) => {
  const key = String(req.body.key || '');
  const match = key.match(/^resources\/([0-9a-f-]{36})\.(pdf|png|jpe?g|webp)$/i);
  if (!match) throw badRequest('Invalid upload reference');
  const contentType = ALLOWED[`.${match[2].toLowerCase()}`];
  const uploadUrl = await createDirectUploadUrl(key, contentType);
  res.json({ key, uploadUrl, contentType, expiresIn: 300 });
}));

// Large PDFs can use parallel B2/S3 parts; small files keep the simpler PUT path.
router.post('/multipart-upload-urls', pinAttemptLimiter, requireUploadPin, asyncHandler(async (req, res) => {
  if (req.body.kind !== 'PYQ') throw badRequest('Multipart upload is available for PYQs only');
  const key = String(req.body.key || '');
  const match = key.match(/^resources\/([0-9a-f-]{36})\.(pdf|png|jpe?g|webp)$/i);
  if (!match) throw badRequest('Invalid upload reference');
  const ext = `.${match[2].toLowerCase()}`;
  const size = Number(req.body.fileSize);
  if (!Number.isSafeInteger(size) || size < 16 * 1024 * 1024 || size > MAX_DIRECT_UPLOAD_BYTES) {
    throw badRequest('Multipart uploads are available for PYQ files from 16 MB to 50 MB');
  }
  if (req.body.contentType !== ALLOWED[ext]) throw badRequest('File type does not match its extension');

  const partSize = 8 * 1024 * 1024;
  const partCount = Math.ceil(size / partSize);
  let uploadId;
  try {
    uploadId = await createMultipartUpload(key, ALLOWED[ext]);
    const parts = await createMultipartPartUrls(key, uploadId, partCount);
    res.json({ key, uploadId, partSize, parts, expiresIn: 900 });
  } catch (err) {
    if (uploadId) await abortMultipartUpload(key, uploadId).catch(() => {});
    if (/unavailable for local storage|need a separate S3-compatible application key/i.test(err.message)) {
      throw new HttpError(503, 'Multipart uploads are unavailable; use the standard upload.');
    }
    throw err;
  }
}));

router.post('/multipart-part-url', pinAttemptLimiter, requireUploadPin, asyncHandler(async (req, res) => {
  const key = String(req.body.key || '');
  const uploadId = String(req.body.uploadId || '');
  const partNumber = Number(req.body.partNumber);
  if (!/^resources\/[0-9a-f-]{36}\.(pdf|png|jpe?g|webp)$/i.test(key)
    || !uploadId || uploadId.length > 512
    || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000) {
    throw badRequest('Invalid multipart part reference');
  }
  const uploadUrl = await createMultipartPartUrl(key, uploadId, partNumber);
  res.json({ partNumber, uploadUrl, expiresIn: 900 });
}));

router.post('/finish-multipart-upload', pinAttemptLimiter, requireUploadPin, asyncHandler(async (req, res) => {
  const key = String(req.body.key || '');
  const uploadId = String(req.body.uploadId || '');
  if (!/^resources\/[0-9a-f-]{36}\.(pdf|png|jpe?g|webp)$/i.test(key) || !uploadId || uploadId.length > 512) {
    throw badRequest('Invalid multipart upload reference');
  }
  await finishMultipartUpload(key, uploadId);
  res.status(204).end();
}));

router.post('/abort-multipart-upload', pinAttemptLimiter, requireUploadPin, asyncHandler(async (req, res) => {
  const key = String(req.body.key || '');
  const uploadId = String(req.body.uploadId || '');
  if (!/^resources\/[0-9a-f-]{36}\.(pdf|png|jpe?g|webp)$/i.test(key) || !uploadId || uploadId.length > 512) {
    throw badRequest('Invalid multipart upload reference');
  }
  await abortMultipartUpload(key, uploadId);
  res.status(204).end();
}));

// POST /api/resources/complete-upload — verify the object and save its metadata.
router.post('/complete-upload', pinAttemptLimiter, requireUploadPin, asyncHandler(async (req, res) => {
  const key = String(req.body.key || '');
  const match = key.match(/^resources\/[0-9a-f-]{36}\.(pdf|png|jpe?g|webp)$/i);
  if (!match) throw badRequest('Invalid upload reference');
  const ext = `.${match[1].toLowerCase()}`;
  const title = requiredText(req.body.title, 'Title', 150);
  const subject = requiredText(req.body.subject, 'Subject', 100);
  const chapter = req.body.chapter ? requiredText(req.body.chapter, 'Chapter', 100) : '';
  const kind = req.body.kind;
  if (kind !== 'Notes' && kind !== 'PYQ') throw badRequest('Type must be Notes or PYQ');
  let year = null;
  if (req.body.year) {
    year = Number(req.body.year);
    if (!Number.isInteger(year) || year < 1990 || year > 2100) throw badRequest('Enter a valid year');
  }
  const fileName = path.basename(requiredText(req.body.fileName, 'File name', 200));
  if (path.extname(fileName).toLowerCase() !== ext) throw badRequest('File name does not match the upload');

  let resource;
  try {
    const uploaded = await inspectDirectUpload(key);
    if (!uploaded.size || uploaded.size > MAX_DIRECT_UPLOAD_BYTES) throw new HttpError(413, 'File must be 50 MB or smaller');
    if (uploaded.contentType !== ALLOWED[ext] || !signatureMatches(uploaded.signature, ext)) {
      throw badRequest(`That file does not look like a real ${ext.slice(1).toUpperCase()}`);
    }
    [resource] = await query(
      `INSERT INTO resources (uploader_id, title, subject, chapter, kind, year, file_name, stored_name, mime_type, size_bytes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id, title, subject, chapter, kind, year, file_name, mime_type, size_bytes, created_at`,
      [req.userId, title, subject, chapter, kind, year, fileName, key, ALLOWED[ext], uploaded.size],
    );
  } catch (err) {
    await deleteUpload(key).catch(() => {});
    throw err;
  }
  await query('INSERT INTO campus_activity (activity_type, actor_id) VALUES (\'files\', $1)', [req.userId]);
  res.status(201).json({ resource: { ...resource, is_mine: true, bookmarked: false } });
}));

// Remove an unfinalized direct upload before falling back to the server upload path.
router.post('/abort-upload', pinAttemptLimiter, requireUploadPin, asyncHandler(async (req, res) => {
  const key = String(req.body.key || '');
  if (!/^resources\/[0-9a-f-]{36}\.(pdf|png|jpe?g|webp)$/i.test(key)) throw badRequest('Invalid upload reference');
  const [existing] = await query('SELECT id FROM resources WHERE stored_name = $1 LIMIT 1', [key]);
  if (!existing) await deleteUpload(key);
  res.status(204).end();
}));

// POST /api/resources  (multipart form fallback: file, title, subject, kind, year)
router.post('/', pinAttemptLimiter, requireUploadPin, upload.single('file'), asyncHandler(async (req, res) => {
  const file = req.file;
  if (!file) throw badRequest('Choose a file to upload');
  try {
    const title = requiredText(req.body.title, 'Title', 150);
    const subject = requiredText(req.body.subject, 'Subject', 100);
    const chapter = req.body.chapter ? requiredText(req.body.chapter, 'Chapter', 100) : '';
    const kind = req.body.kind;
    if (kind !== 'Notes' && kind !== 'PYQ') throw badRequest('Type must be Notes or PYQ');

    let year = null;
    if (req.body.year) {
      year = Number(req.body.year);
      if (!Number.isInteger(year) || year < 1990 || year > 2100) throw badRequest('Enter a valid year');
    }

    const ext = path.extname(file.originalname).toLowerCase();
    if (!(await matchesSignature(file.path, ext))) throw badRequest('That file does not look like a real ' + ext.slice(1).toUpperCase());
    const storedSize = file.size;

    if (['s3', 'b2'].includes(config.uploadStorage)) await storeUpload(file.filename, file.path, ALLOWED[ext], storedSize);

    let resource;
    try {
      [resource] = await query(
        `INSERT INTO resources (uploader_id, title, subject, chapter, kind, year, file_name, stored_name, mime_type, size_bytes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id, title, subject, chapter, kind, year, file_name, mime_type, size_bytes, created_at`,
        [req.userId, title, subject, chapter, kind, year, file.originalname.slice(0, 200), file.filename, ALLOWED[ext], storedSize],
      );
    } catch (err) {
      if (['s3', 'b2'].includes(config.uploadStorage)) await deleteUpload(file.filename).catch(() => {});
      throw err;
    }
    await query('INSERT INTO campus_activity (activity_type, actor_id) VALUES (\'files\', $1)', [req.userId]);
    if (['s3', 'b2'].includes(config.uploadStorage)) await removeFile(file.path);
    res.status(201).json({ resource: { ...resource, is_mine: true, bookmarked: false } });
  } catch (err) {
    await removeFile(file.path); // don't leave orphan files behind when validation fails
    throw err;
  }
}));

// GET /api/resources/:id/download
router.get('/:id/download', asyncHandler(async (req, res) => {
  const [resource] = await query('SELECT file_name, stored_name, mime_type FROM resources WHERE id = $1', [parseId(req.params.id)]);
  if (!resource) throw notFound('File not found');
  const inline = req.query.inline === 'true';
  if (inline && !isPreviewableContentType(resource.mime_type)) throw new HttpError(415, 'This file type cannot be previewed');
  if (!inline) {
    res.once('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        query('INSERT INTO resource_views (user_id, resource_id) VALUES ($1, $2)', [req.userId, parseId(req.params.id)])
          .catch((err) => console.error('Could not record shared file download:', err.message));
      }
    });
  }
  res.set('X-Content-Type-Options', 'nosniff');
  if (req.query.direct === 'true') {
    const url = await createDirectDownloadUrl(resource.stored_name, resource.file_name, {
      inline, contentType: resource.mime_type,
    });
    if (url) return res.json({ url });
  }
  if (await sendUpload(res, resource.stored_name, resource.file_name, { inline, contentType: resource.mime_type })) return;
  if (inline) {
    res.set('Content-Disposition', 'inline');
    res.set('Content-Type', resource.mime_type);
    return res.sendFile(path.join(uploadDir, resource.stored_name));
  }
  res.download(path.join(uploadDir, resource.stored_name), resource.file_name);
}));

// DELETE /api/resources/:id   (only the student who uploaded it)
router.delete('/:id', pinAttemptLimiter, asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const [existing] = await query('SELECT uploader_id, stored_name FROM resources WHERE id = $1', [id]);
  if (!existing) throw notFound('File not found');
  const isUploader = String(existing.uploader_id) === String(req.userId);
  if (!isUploader) {
    if (!config.uploadPin) throw new HttpError(503, 'Admin deletion is disabled until UPLOAD_PIN is configured');
    if (!isValidUploadPin(req.get('X-Upload-PIN'))) throw new HttpError(403, 'The admin upload PIN is incorrect');
  }
  const [resource] = await query('DELETE FROM resources WHERE id = $1 RETURNING stored_name', [id]);
  if (!resource) throw notFound('File not found');
  if (['s3', 'b2'].includes(config.uploadStorage)) {
    await deleteUpload(resource.stored_name).catch((err) => console.error('Could not delete shared upload from object storage:', err.message));
  } else {
    await removeFile(path.join(uploadDir, resource.stored_name));
  }
  res.status(204).end();
}));

// PUT /api/resources/:id/bookmark  -> save it.   DELETE -> un-save it.
router.put('/:id/bookmark', asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const [exists] = await query('SELECT id FROM resources WHERE id = $1', [id]);
  if (!exists) throw notFound('File not found');
  await query('INSERT INTO bookmarks (user_id, resource_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.userId, id]);
  res.json({ bookmarked: true });
}));

router.delete('/:id/bookmark', asyncHandler(async (req, res) => {
  await query('DELETE FROM bookmarks WHERE user_id = $1 AND resource_id = $2', [req.userId, parseId(req.params.id)]);
  res.json({ bookmarked: false });
}));

export default router;
