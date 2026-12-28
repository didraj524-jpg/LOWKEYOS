import { Router } from 'express';
import { query } from '../db.js';
import { config } from '../config.js';
import { asyncHandler, badRequest, requiredText, parseId } from '../utils.js';

const router = Router();
const isAdmin = (req) => config.adminEmails.includes(String(req.userEmail || '').toLowerCase());

function youtubeId(value) {
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol)) return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    let id;
    if (host === 'youtu.be') id = url.pathname.split('/')[1];
    if (['youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)) {
      id = url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1];
    }
    return /^[\w-]{11}$/.test(id || '') ? id : null;
  } catch { return null; }
}

router.get('/', asyncHandler(async (req, res) => {
  const videos = await query(`SELECT v.id, v.video_id, v.title, v.subject, v.topic, v.collection, v.created_at,
    u.name AS author, (v.user_id = $1) AS is_mine FROM video_links v
    LEFT JOIN users u ON u.id = v.user_id ORDER BY v.created_at DESC`, [req.userId]);
  res.json({ videos });
}));

router.post('/metadata', asyncHandler(async (req, res) => {
  const id = youtubeId(req.body.url);
  if (!id) throw badRequest('Enter a valid YouTube video link.');
  try {
    const endpoint = new URL('https://www.youtube.com/oembed');
    endpoint.searchParams.set('url', `https://www.youtube.com/watch?v=${id}`);
    endpoint.searchParams.set('format', 'json');
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('Metadata unavailable');
    const data = await response.json();
    res.json({ title: String(data.title || '').slice(0, 150), channel: String(data.author_name || '').slice(0, 100) });
  } catch { res.json({ title: '', channel: '' }); }
}));

router.post('/', asyncHandler(async (req, res) => {
  const videoId = youtubeId(req.body.url);
  if (!videoId) throw badRequest('Enter a valid YouTube video link.');
  const title = requiredText(req.body.title, 'Title', 150);
  const subject = requiredText(req.body.subject, 'Subject', 100);
  const topic = requiredText(req.body.topic, 'Topic', 100);
  const collection = isAdmin(req) && req.body.collection === 'admin' ? 'admin' : 'community';
  try {
    const [video] = await query(`INSERT INTO video_links (user_id, video_id, title, subject, topic, collection)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [req.userId, videoId, title, subject, topic, collection]);
    res.status(201).json({ video });
  } catch (error) {
    if (error.code === '23505') throw badRequest('This video is already shared in that topic.');
    throw error;
  }
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  await query('DELETE FROM video_links WHERE id = $1 AND (user_id = $2 OR $3)', [parseId(req.params.id), req.userId, isAdmin(req)]);
  res.status(204).end();
}));

export default router;
