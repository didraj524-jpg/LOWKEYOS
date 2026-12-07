import { Router } from 'express';
import { query } from '../db.js';
import { asyncHandler, badRequest, notFound, parseId, optionalText } from '../utils.js';

const router = Router();

// Escape % and _ so a search for "100%" is treated as plain text, not a wildcard.
export const likePattern = (text) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

const MAX_BODY = 50000;

const readNote = (body, { partial = false } = {}) => {
  const out = {};
  if (!partial || 'title' in body) out.title = optionalText(body.title, 'Title', 150) || 'Untitled note';
  if (!partial || 'body' in body) {
    if (body.body !== undefined && typeof body.body !== 'string') throw badRequest('Note text must be text');
    if ((body.body || '').length > MAX_BODY) throw badRequest('Note is too long');
    out.body = body.body || '';
  }
  return out;
};

// GET /api/notes?q=search   -> list with a short preview of each note
router.get('/', asyncHandler(async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const values = [req.userId];
  let search = '';
  if (q) {
    values.push(likePattern(q));
    search = 'AND (title ILIKE $2 OR body ILIKE $2)';
  }
  const notes = await query(
    `SELECT id, title, left(body, 140) AS preview, updated_at
       FROM notes WHERE user_id = $1 ${search} ORDER BY updated_at DESC`,
    values,
  );
  res.json({ notes });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const [note] = await query(
    'SELECT id, title, body, updated_at FROM notes WHERE id = $1 AND user_id = $2',
    [parseId(req.params.id), req.userId],
  );
  if (!note) throw notFound('Note not found');
  res.json({ note });
}));

router.post('/', asyncHandler(async (req, res) => {
  const n = readNote(req.body);
  const [note] = await query(
    'INSERT INTO notes (user_id, title, body) VALUES ($1, $2, $3) RETURNING id, title, body, updated_at',
    [req.userId, n.title, n.body],
  );
  res.status(201).json({ note });
}));

// PUT changes title and/or body (the editor autosaves with this).
router.put('/:id', asyncHandler(async (req, res) => {
  const id = parseId(req.params.id);
  const n = readNote(req.body, { partial: true });
  const [note] = await query(
    `UPDATE notes
        SET title = COALESCE($3, title), body = COALESCE($4, body), updated_at = now()
      WHERE id = $1 AND user_id = $2 RETURNING id, title, body, updated_at`,
    [id, req.userId, n.title ?? null, n.body ?? null],
  );
  if (!note) throw notFound('Note not found');
  res.json({ note });
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const rows = await query('DELETE FROM notes WHERE id = $1 AND user_id = $2 RETURNING id', [parseId(req.params.id), req.userId]);
  if (!rows.length) throw notFound('Note not found');
  res.status(204).end();
}));

export default router;
