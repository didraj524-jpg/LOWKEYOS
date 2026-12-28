import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { requireAuth } from './middleware/auth.js';
import { HttpError } from './utils.js';
import authRoutes from './routes/auth.js';
import dashboardRoutes from './routes/dashboard.js';
import timetableRoutes from './routes/timetable.js';
import deadlineRoutes from './routes/deadlines.js';
import noteRoutes from './routes/notes.js';
import resourceRoutes from './routes/resources.js';
import supportRoutes from './routes/support.js';
import adminRoutes from './routes/admin.js';
import boardRoutes from './routes/board.js';
import pollRoutes from './routes/polls.js';
import notificationRoutes from './routes/notifications.js';
import questionRoutes from './routes/questions.js';
import syllabusRoutes from './routes/syllabi.js';
import videoRoutes from './routes/videos.js';
import eventRoutes from './routes/events.js';
import { notifySuccessfulWrites } from './liveUpdates.js';
import { requireAdmin } from './middleware/requireAdmin.js';

export const app = express();
let objectStorageOrigin = '';
try { objectStorageOrigin = new URL(config.objectStorage.endpoint).origin; } catch {}

// Hosts like Render sit behind a proxy; this lets rate limiting see the real client IP.
app.set('trust proxy', 1);

app.use(helmet({
  referrerPolicy: { policy: 'no-referrer' },
  contentSecurityPolicy: {
    directives: {
      'connect-src': ["'self'", ...(objectStorageOrigin ? [objectStorageOrigin] : [])],
      'img-src': ["'self'", 'data:', 'blob:', 'https://i.ytimg.com'],
      'frame-src': ["'self'", 'blob:'],
      'media-src': ["'self'", 'blob:'],
    },
  },
}));
// In development the React dev server is cross-origin; production serves the UI and API from one origin.
if (process.env.NODE_ENV !== 'production') app.use(cors({ origin: config.clientOrigin }));
app.use(express.json({ limit: '200kb' }));

app.get('/api/health', (req, res) => res.json({ ok: true }));

// Long-lived updates are authenticated separately; successful writes below
// publish small invalidation hints without polling PostgreSQL.
app.use('/api/events', requireAuth, eventRoutes);
app.use('/api', notifySuccessfulWrites);

// Limit login/register attempts so passwords can't be guessed quickly.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 10000 : 50,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again in a few minutes.' },
});

app.use('/api/auth', authLimiter, authRoutes);

// Everything below needs a logged-in student.
app.use('/api/dashboard', requireAuth, dashboardRoutes);
app.use('/api/timetable', requireAuth, timetableRoutes);
app.use('/api/deadlines', requireAuth, deadlineRoutes);
app.use('/api/notes', requireAuth, noteRoutes);
app.use('/api/resources', requireAuth, resourceRoutes);
app.use('/api/support', requireAuth, supportRoutes);
app.use('/api/board', requireAuth, boardRoutes);
app.use('/api/questions', requireAuth, questionRoutes);
app.use('/api/syllabi', requireAuth, syllabusRoutes);
app.use('/api/videos', requireAuth, videoRoutes);
app.use('/api/polls', requireAuth, pollRoutes);
app.use('/api/notifications', requireAuth, notificationRoutes);
app.use('/api/admin', requireAuth, requireAdmin, adminRoutes);

app.use('/api', (req, res, next) => next(new HttpError(404, 'Not found')));

// In production the same server also serves the built React app (client/dist).
const clientDist = path.resolve(fileURLToPath(new URL('../../client/dist', import.meta.url)));
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

// Central error handler: every thrown error ends up here and becomes a JSON reply.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File is too large (50 MB maximum)' });
  if (err.name === 'MulterError') return res.status(400).json({ error: err.message });
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server' });
});
