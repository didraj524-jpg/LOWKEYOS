import { randomUUID } from 'node:crypto';
import { sendCampusPush } from './push.js';

const clients = new Map();
const HEARTBEAT_MS = 25_000;

export function publishUpdate(kind, { userId = null } = {}) {
  const message = `event: update\ndata: ${JSON.stringify({ kind })}\n\n`;
  for (const [id, client] of clients) {
    if (userId !== null && String(client.userId) !== String(userId)) continue;
    try { client.res.write(message); }
    catch { clients.delete(id); }
  }
}

export function streamUpdates(req, res) {
  const id = randomUUID();
  res.status(200);
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  clients.set(id, { res, userId: req.userId });
  res.write(': connected\n\n');

  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(': keep-alive\n\n');
  }, HEARTBEAT_MS);

  const close = () => {
    clearInterval(heartbeat);
    clients.delete(id);
  };
  req.on('close', close);
  res.on('close', close);
}

const updateKind = (path) => {
  if (/^\/api\/board(?:\/|$)/.test(path)) return 'board';
  if (/^\/api\/questions(?:\/|$)/.test(path)) return 'questions';
  if (/^\/api\/polls(?:\/|$)/.test(path)) return 'polls';
  if (/^\/api\/syllabi(?:\/|$)/.test(path)) return 'syllabus';
  if (/^\/api\/timetable\/official(?:\/|$)/.test(path)) return 'timetable';
  if (/^\/api\/timetable(?:\/|$)/.test(path)) return 'personal-timetable';
  if (/^\/api\/deadlines\/official(?:\/|$)/.test(path)) return 'deadlines';
  if (/^\/api\/deadlines(?:\/|$)/.test(path)) return 'personal-deadlines';
  if (/^\/api\/resources(?:\/|$)/.test(path)) return 'files';
  if (/^\/api\/support(?:\/|$)/.test(path) || /^\/api\/admin\/support(?:\/|$)/.test(path)) return 'support';
  if (/^\/api\/auth\/register(?:\/|$)/.test(path)) return 'students';
  if (/^\/api\/admin\/students(?:\/|$)/.test(path)) return 'students';
  return null;
};

export function notifySuccessfulWrites(req, res, next) {
  const method = req.method.toUpperCase();
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return next();
  res.once('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 400) return;
    const kind = updateKind(req.originalUrl.split('?')[0]);
    if (!kind) return;
    const privateWrite = kind.startsWith('personal-');
    publishUpdate(kind, { userId: privateWrite ? req.userId : null });
    const path = req.originalUrl.split('?')[0];
    const pushKind = (method === 'PUT' && /^\/api\/syllabi\/\d+$|^\/api\/timetable\/official\/\d+$|^\/api\/deadlines\/official\/\d+$/.test(path))
      ? kind : method === 'POST' && (
      /^\/api\/board\/posts$|^\/api\/board\/posts\/complete-upload$/.test(path) ? 'board' :
      /^\/api\/resources$|^\/api\/resources\/complete-upload$|^\/api\/resources\/finish-multipart-upload$/.test(path) ? 'files' :
      /^\/api\/syllabi$/.test(path) ? 'syllabus' :
      /^\/api\/timetable\/official$/.test(path) ? 'timetable' :
      /^\/api\/deadlines\/official$/.test(path) ? 'deadlines' :
      /^\/api\/polls$/.test(path) ? 'polls' :
      /^\/api\/questions$/.test(path) ? 'questions' : null
    );
    if (pushKind && req.userId) sendCampusPush(pushKind, req.userId).catch(() => console.error('Could not send campus push'));
  });
  next();
}
