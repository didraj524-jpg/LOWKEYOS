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
import { requireAdmin } from '../middleware/requireAdmin.js';

const router = Router();
const MAX_IMAGE_BYTES = 300 * 1024;
const MAX_PDF_BYTES = 50 * 1024 * 1024;
const uploadDir = path.resolve(config.uploadDir);
const imageDir = path.join(uploadDir, 'syllabi');
await fs.mkdir(imageDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: imageDir,
    filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.upload`),
  }),
  limits: { fileSize: MAX_PDF_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.pdf', '.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
      return cb(new HttpError(400, 'Choose a PDF, PNG, JPG or WEBP syllabus file'));
    }
    cb(null, true);
  },
});
const parseSyllabusImage = (req, res, next) => upload.single('file')(req, res, (err) => {
  if (err?.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, 'Syllabus PDFs must be 50 MB or smaller.'));
  next(err);
});

const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many syllabus changes. Please wait a little and try again.' },
});
const removeTempFile = (filePath) => fs.unlink(filePath).catch(() => {});

function localImagePath(key) {
  if (!String(key).startsWith('syllabi/')) throw new Error('Invalid syllabus image key');
  return path.join(imageDir, path.basename(key));
}

async function imageTypeFor(file) {
  const handle = await fs.open(file.path, 'r');
  try {
    const bytes = Buffer.alloc(12);
    await handle.read(bytes, 0, bytes.length, 0);
    if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
    if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
    if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
    throw badRequest('That file does not appear to be a valid PNG, JPG or WEBP image');
  } finally {
    await handle.close();
  }
}

async function saveImage(file) {
  const fileType = await imageTypeFor(file);
  if (fileType !== 'application/pdf' && file.size > MAX_IMAGE_BYTES) throw new HttpError(413, 'Syllabus images must be 300 KB or smaller.');
  const extension = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' }[fileType];
  const key = `syllabi/${crypto.randomUUID()}${extension}`;
  if (['s3', 'b2'].includes(config.uploadStorage)) {
    await storeUpload(key, file.path, fileType, file.size);
    await removeTempFile(file.path);
  } else {
    await fs.rename(file.path, localImagePath(key));
  }
  return {
    key,
    name: path.basename(file.originalname).slice(0, 200) || `syllabus${extension}`,
    type: fileType,
    bytes: file.size,
  };
}

async function removeImage(key) {
  if (['s3', 'b2'].includes(config.uploadStorage)) await deleteUpload(key);
  else await fs.unlink(localImagePath(key)).catch((err) => { if (err.code !== 'ENOENT') throw err; });
}

function examType(value) {
  if (!['midterm', 'endterm'].includes(value)) throw badRequest('Choose Midterm or Endterm');
  return value;
}

function responseEntry(entry) {
  return {
    ...entry,
    has_image: Boolean(entry.file_key && entry.file_type !== 'application/pdf'),
    has_pdf: Boolean(entry.file_key && entry.file_type === 'application/pdf'),
    file_key: undefined,
  };
}

const entryColumns = `id, subject, exam_type, content_text, file_key, file_name, file_type,
                      file_bytes, created_by, created_at, updated_at`;

router.get('/subjects', asyncHandler(async (req, res) => {
  const rows = await query(
    `SELECT DISTINCT subject FROM (
       SELECT subject FROM resources
       UNION ALL SELECT subject FROM official_timetable_slots
       UNION ALL SELECT subject FROM timetable_slots
       UNION ALL SELECT subject FROM course_questions
       UNION ALL SELECT subject FROM syllabus_entries
       UNION ALL SELECT subject FROM official_deadlines
       UNION ALL SELECT subject FROM deadlines WHERE user_id = $1
     ) subjects
     WHERE NULLIF(btrim(subject), '') IS NOT NULL
     ORDER BY subject ASC LIMIT 200`,
    [req.userId],
  );
  res.json({ subjects: rows.map((row) => row.subject) });
}));

router.get('/', asyncHandler(async (_req, res) => {
  const entries = await query(
    `SELECT ${entryColumns} FROM syllabus_entries
      ORDER BY lower(subject), CASE exam_type WHEN 'midterm' THEN 0 ELSE 1 END, updated_at DESC`,
  );
  res.json({ syllabi: entries.map(responseEntry) });
}));

router.get('/:id/image', asyncHandler(async (req, res) => {
  const [entry] = await query(
    'SELECT file_key, file_name, file_type FROM syllabus_entries WHERE id = $1',
    [parseId(req.params.id)],
  );
  if (!entry?.file_key) throw notFound('Syllabus image not found');
  if (req.query.direct === 'true') {
    const url = await createDirectDownloadUrl(entry.file_key, entry.file_name, { inline: true, contentType: entry.file_type });
    if (url) return res.json({ url });
  }
  if (await sendUpload(res, entry.file_key, entry.file_name, { inline: true, contentType: entry.file_type })) return;
  res.type(entry.file_type).set('Content-Disposition', 'inline');
  res.sendFile(localImagePath(entry.file_key));
}));

router.get('/:id/download', asyncHandler(async (req, res) => {
  const [entry] = await query(
    `SELECT subject, exam_type, content_text, file_key, file_name, file_type
       FROM syllabus_entries WHERE id = $1`,
    [parseId(req.params.id)],
  );
  if (!entry) throw notFound('Syllabus not found');
  const subjectPart = entry.subject.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'subject';
  const termPart = entry.exam_type === 'midterm' ? 'Midterm' : 'Endterm';
  if (entry.content_text !== null) {
    res.type('text/plain').attachment(`${subjectPart}-${termPart}-Syllabus.txt`);
    return res.send(entry.content_text);
  }
  const downloadName = entry.file_name || `${subjectPart}-${termPart}-Syllabus`;
  if (req.query.direct === 'true') {
    const url = await createDirectDownloadUrl(entry.file_key, downloadName, { contentType: entry.file_type });
    if (url) return res.json({ url });
  }
  if (await sendUpload(res, entry.file_key, downloadName, { contentType: entry.file_type })) return;
  res.download(localImagePath(entry.file_key), downloadName);
}));

router.post('/', requireAdmin, writeLimiter, parseSyllabusImage, asyncHandler(async (req, res) => {
  const subject = requiredText(req.body?.subject, 'Subject', 100);
  const type = examType(req.body?.exam_type);
  const format = req.body?.format;
  let saved = null;
  try {
    let contentText = null;
    if (format === 'text') {
      if (req.file) throw badRequest('Remove the selected image or choose image format');
      contentText = requiredText(req.body?.content_text, 'Syllabus text', 30000);
    } else if (format === 'image' || format === 'pdf') {
      if (!req.file) throw badRequest('Choose a syllabus file');
      const detected = await imageTypeFor(req.file);
      if ((format === 'pdf') !== (detected === 'application/pdf')) throw badRequest('File does not match the selected format');
      saved = await saveImage(req.file);
    } else {
      throw badRequest('Choose text or image format');
    }

    const [entry] = await query(
      `INSERT INTO syllabus_entries
         (subject, exam_type, content_text, file_key, file_name, file_type, file_bytes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING ${entryColumns}`,
      [subject, type, contentText, saved?.key || null, saved?.name || null,
        saved?.type || null, saved?.bytes || null, req.userId],
    );
    await query("INSERT INTO campus_activity (activity_type, actor_id) VALUES ('syllabus', $1)", [req.userId]);
    res.status(201).json({ syllabus: responseEntry(entry) });
  } catch (err) {
    if (saved) await removeImage(saved.key).catch(() => {});
    if (req.file) await removeTempFile(req.file.path);
    if (err.code === '23505') throw new HttpError(409, 'A syllabus for this subject and exam already exists. Edit the existing one instead.');
    throw err;
  }
}));

router.put('/:id', requireAdmin, writeLimiter, parseSyllabusImage, asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const [current] = await query(`SELECT ${entryColumns} FROM syllabus_entries WHERE id = $1`, [id]);
  if (!current) {
    if (req.file) await removeTempFile(req.file.path);
    throw notFound('Syllabus not found');
  }

  const subject = requiredText(req.body?.subject, 'Subject', 100);
  const type = examType(req.body?.exam_type);
  const format = req.body?.format;
  let saved = null;
  try {
    let contentText = null;
    let file = null;
    if (format === 'text') {
      if (req.file) throw badRequest('Remove the selected image or choose image format');
      contentText = requiredText(req.body?.content_text, 'Syllabus text', 30000);
    } else if (format === 'image' || format === 'pdf') {
      if (req.file) {
        const detected = await imageTypeFor(req.file);
        if ((format === 'pdf') !== (detected === 'application/pdf')) throw badRequest('File does not match the selected format');
        saved = await saveImage(req.file);
      }
      file = saved || (current.file_key && (format === 'pdf') === (current.file_type === 'application/pdf') ? {
        key: current.file_key, name: current.file_name, type: current.file_type, bytes: current.file_bytes,
      } : null);
      if (!file) throw badRequest('Choose a syllabus image');
    } else {
      throw badRequest('Choose text or image format');
    }

    const [entry] = await query(
      `UPDATE syllabus_entries
          SET subject = $2, exam_type = $3, content_text = $4,
              file_key = $5, file_name = $6, file_type = $7, file_bytes = $8, updated_at = now()
        WHERE id = $1 RETURNING ${entryColumns}`,
      [id, subject, type, contentText, file?.key || null, file?.name || null,
        file?.type || null, file?.bytes || null],
    );
    if (current.file_key && current.file_key !== entry.file_key) {
      await removeImage(current.file_key).catch((err) => console.error('Could not delete the replaced syllabus image:', err.message));
    }
    await query("INSERT INTO campus_activity (activity_type, actor_id) VALUES ('syllabus', $1)", [req.userId]);
    res.json({ syllabus: responseEntry(entry) });
  } catch (err) {
    if (saved) await removeImage(saved.key).catch(() => {});
    else if (req.file) await removeTempFile(req.file.path);
    if (err.code === '23505') throw new HttpError(409, 'A syllabus for this subject and exam already exists.');
    throw err;
  }
}));

router.delete('/:id', requireAdmin, writeLimiter, asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const [entry] = await query('SELECT file_key FROM syllabus_entries WHERE id = $1', [id]);
  if (!entry) throw notFound('Syllabus not found');
  if (entry.file_key) await removeImage(entry.file_key);
  await query('DELETE FROM syllabus_entries WHERE id = $1', [id]);
  await query("INSERT INTO campus_activity (activity_type, actor_id) VALUES ('syllabus', $1)", [req.userId]);
  res.status(204).end();
}));

export default router;
