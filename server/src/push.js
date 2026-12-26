import { createECDH, createHmac } from 'node:crypto';
import * as webpush from 'web-push';
import { config } from './config.js';
import { query } from './db.js';

// Keep the key stable across restarts. Explicit VAPID keys can be supplied in production.
const privateKey = process.env.VAPID_PRIVATE_KEY || createHmac('sha256', config.jwtSecret)
  .update('campusos-web-push-v1').digest('base64url');
const curve = createECDH('prime256v1');
curve.setPrivateKey(Buffer.from(privateKey, 'base64url'));
export const pushPublicKey = curve.getPublicKey().toString('base64url');
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@campusos.app', pushPublicKey, privateKey);

const messages = {
  board: 'New activity on Campus Board', files: 'New notes or PYQs are available',
  syllabus: 'A syllabus was updated', timetable: 'The official timetable changed',
  deadlines: 'An official deadline changed', polls: 'A campus poll changed',
  questions: 'New activity in Course Q&A',
};
const paths = { board: '/board', files: '/library', syllabus: '/syllabus', timetable: '/timetable', deadlines: '/deadlines', polls: '/polls', questions: '/questions' };

export async function sendCampusPush(kind, actorId) {
  if (!messages[kind]) return;
  const subscriptions = await query('SELECT endpoint, subscription FROM push_subscriptions WHERE user_id <> $1', [actorId]);
  const payload = JSON.stringify({ title: 'CampusOS', body: messages[kind], url: paths[kind], tag: `campusos-${kind}` });
  // Limit concurrent outbound requests on small hosting instances.
  for (let i = 0; i < subscriptions.length; i += 20) {
    await Promise.all(subscriptions.slice(i, i + 20).map(async ({ endpoint, subscription }) => {
      try { await webpush.sendNotification(subscription, payload, { TTL: 3600 }); }
      catch (error) {
        if ([404, 410].includes(error.statusCode)) await query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
        else console.error('Push delivery failed:', error.statusCode || 'connection error');
      }
    }));
  }
}
