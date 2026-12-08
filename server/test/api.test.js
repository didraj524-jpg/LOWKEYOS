// End-to-end API tests. They talk to a real PostgreSQL database.
// Run:  npm test   (uses DATABASE_URL from .env — use a separate test database!)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

process.env.NODE_ENV = 'test';
const { app } = await import('../src/app.js');
const { pool } = await import('../src/db.js');

let server;
let base;

before(async () => {
  const schema = await fs.readFile(fileURLToPath(new URL('../db/schema.sql', import.meta.url)), 'utf8');
  await pool.query(schema);
  await pool.query('TRUNCATE users, resources RESTART IDENTITY CASCADE');
  server = app.listen(0);
  base = `http://localhost:${server.address().port}/api`;
});

after(async () => {
  server.close();
  await pool.end();
});

// Tiny helper: call the API and return { status, body }.
const call = async (method, url, { token, json, form } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body;
  if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) body = form;
  const res = await fetch(base + url, { method, headers, body });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed, res, text };
};

const register = async (name, email) => {
  const r = await call('POST', '/auth/register', { json: { name, email, password: 'password123' } });
  assert.equal(r.status, 201);
  return r.body.token;
};

let asha;
let ravi;

test('register, duplicate email, login, me', async () => {
  asha = await register('Asha', 'asha@example.com');
  ravi = await register('Ravi', 'ravi@example.com');

  const dup = await call('POST', '/auth/register', { json: { name: 'A', email: 'ASHA@example.com', password: 'password123' } });
  assert.equal(dup.status, 409);

  const short = await call('POST', '/auth/register', { json: { name: 'A', email: 'a@b.co', password: 'short' } });
  assert.equal(short.status, 400);

  const bad = await call('POST', '/auth/login', { json: { email: 'asha@example.com', password: 'wrong-password' } });
  assert.equal(bad.status, 401);

  const ok = await call('POST', '/auth/login', { json: { email: 'asha@example.com', password: 'password123' } });
  assert.equal(ok.status, 200);
  const me = await call('GET', '/auth/me', { token: ok.body.token });
  assert.equal(me.body.user.name, 'Asha');
  assert.equal(me.body.user.password_hash, undefined);
});

test('protected routes need a token', async () => {
  assert.equal((await call('GET', '/timetable')).status, 401);
  assert.equal((await call('GET', '/notes', { token: 'garbage' })).status, 401);
});

test('timetable CRUD and validation', async () => {
  const slot = { day: 0, start_time: '09:00', end_time: '10:00', subject: 'Data Structures', room: 'LH-2', kind: 'Lecture' };
  const created = await call('POST', '/timetable', { token: asha, json: slot });
  assert.equal(created.status, 201);
  assert.equal(created.body.slot.start_time, '09:00');

  const badTime = await call('POST', '/timetable', { token: asha, json: { ...slot, end_time: '08:00' } });
  assert.equal(badTime.status, 400);

  const id = created.body.slot.id;
  const updated = await call('PUT', `/timetable/${id}`, { token: asha, json: { ...slot, room: 'LH-5' } });
  assert.equal(updated.body.slot.room, 'LH-5');

  // Another student can neither see nor change it.
  assert.equal((await call('GET', '/timetable', { token: ravi })).body.slots.length, 0);
  assert.equal((await call('PUT', `/timetable/${id}`, { token: ravi, json: slot })).status, 404);
  assert.equal((await call('DELETE', `/timetable/${id}`, { token: ravi })).status, 404);

  assert.equal((await call('DELETE', `/timetable/${id}`, { token: asha })).status, 204);
});

test('copy official timetable into a student schedule once, including room and type', async () => {
  await pool.query('TRUNCATE official_timetable_slots RESTART IDENTITY CASCADE');
  await pool.query(
    `INSERT INTO official_timetable_slots (day, start_time, end_time, subject, room, kind)
     VALUES (0, '09:00', '10:00', 'Data Structures', 'LH-2', 'Lecture'),
            (0, '09:00', '10:00', 'Data Structures', 'LH-9', 'Lab'),
            (1, '11:00', '12:00', 'Physics', 'Lab-3', 'Tutorial')`,
  );
  await call('POST', '/timetable', {
    token: asha,
    json: { day: 1, start_time: '11:00', end_time: '12:00', subject: 'Physics', room: 'My room', kind: 'Lecture' },
  });

  assert.equal((await call('POST', '/timetable/clone-official')).status, 401);
  const copied = await call('POST', '/timetable/clone-official', { token: asha, json: {} });
  assert.equal(copied.status, 200);
  assert.equal(copied.body.addedCount, 1);
  assert.equal(copied.body.slots.length, 2);
  const dataStructures = copied.body.slots.find((slot) => slot.subject === 'Data Structures');
  assert.equal(dataStructures.room, 'LH-2');
  assert.equal(dataStructures.kind, 'Lecture');
  const physics = copied.body.slots.find((slot) => slot.subject === 'Physics');
  assert.equal(physics.room, 'My room'); // exact timetable match keeps the student's customized copy

  const repeated = await call('POST', '/timetable/clone-official', { token: asha, json: {} });
  assert.equal(repeated.body.addedCount, 0);
  assert.equal(repeated.body.slots.length, 2);
  assert.equal((await call('GET', '/timetable', { token: ravi })).body.slots.length, 0);
  await pool.query('TRUNCATE official_timetable_slots RESTART IDENTITY CASCADE');
});

test('deadlines: add, order, toggle, filter, delete', async () => {
  const later = await call('POST', '/deadlines', { token: asha, json: { title: 'Later', due_date: '2099-01-02' } });
  const soon = await call('POST', '/deadlines', { token: asha, json: { title: 'Sooner', subject: 'Math', due_date: '2099-01-01' } });
  const none = await call('POST', '/deadlines', { token: asha, json: { title: 'No date' } });
  assert.equal(soon.status, 201);
  assert.equal(soon.body.deadline.due_date, '2099-01-01'); // a plain string, no time zone shift

  assert.equal((await call('POST', '/deadlines', { token: asha, json: { title: '', due_date: 'nope' } })).status, 400);

  const list = await call('GET', '/deadlines', { token: asha });
  assert.deepEqual(list.body.deadlines.map((d) => d.title), ['Sooner', 'Later', 'No date']);

  const done = await call('PATCH', `/deadlines/${soon.body.deadline.id}`, { token: asha, json: { done: true } });
  assert.equal(done.body.deadline.done, true);
  assert.equal((await call('GET', '/deadlines?status=open', { token: asha })).body.deadlines.length, 2);
  assert.equal((await call('GET', '/deadlines?status=done', { token: asha })).body.deadlines.length, 1);

  assert.equal((await call('PATCH', `/deadlines/${later.body.deadline.id}`, { token: ravi, json: { done: true } })).status, 404);
  assert.equal((await call('DELETE', `/deadlines/${none.body.deadline.id}`, { token: asha })).status, 204);
});

test('notes: create, autosave, search, privacy, delete', async () => {
  const created = await call('POST', '/notes', { token: asha, json: { title: 'Linked lists', body: 'Insert at head is O(1)' } });
  assert.equal(created.status, 201);
  const id = created.body.note.id;

  const saved = await call('PUT', `/notes/${id}`, { token: asha, json: { body: 'Insert at head is O(1). 100% sure.' } });
  assert.equal(saved.body.note.title, 'Linked lists'); // title untouched when only body is sent

  assert.equal((await call('GET', '/notes?q=linked', { token: asha })).body.notes.length, 1);
  assert.equal((await call('GET', '/notes?q=100%25', { token: asha })).body.notes.length, 1);
  // "_" and "%" are matched as plain characters, never as SQL wildcards.
  assert.equal((await call('GET', '/notes?q=_', { token: asha })).body.notes.length, 0);
  assert.equal((await call('GET', '/notes?q=%25', { token: asha })).body.notes.length, 1); // only because the body contains a real "%"
  assert.equal((await call('GET', '/notes?q=zzz', { token: asha })).body.notes.length, 0);

  assert.equal((await call('GET', `/notes/${id}`, { token: ravi })).status, 404);
  assert.equal((await call('DELETE', `/notes/${id}`, { token: asha })).status, 204);
});

const pdfForm = (fields, content = '%PDF-1.4 test file') => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', new Blob([content], { type: 'application/pdf' }), 'paper.pdf');
  return form;
};

test('resources: upload, search, bookmark, download, delete', async () => {
  const up = await call('POST', '/resources', {
    token: asha,
    form: pdfForm({ title: 'End-sem 2025', subject: 'Data Structures', kind: 'PYQ', year: '2025' }),
  });
  assert.equal(up.status, 201);
  const id = up.body.resource.id;

  // Validation: wrong kind, fake PDF, wrong extension, no file.
  assert.equal((await call('POST', '/resources', { token: asha, form: pdfForm({ title: 'x', subject: 'y', kind: 'Other' }) })).status, 400);
  assert.equal((await call('POST', '/resources', { token: asha, form: pdfForm({ title: 'x', subject: 'y', kind: 'Notes' }, 'not really a pdf') })).status, 400);
  const exe = new FormData();
  exe.append('title', 'x'); exe.append('subject', 'y'); exe.append('kind', 'Notes');
  exe.append('file', new Blob(['MZ']), 'virus.exe');
  assert.equal((await call('POST', '/resources', { token: asha, form: exe })).status, 400);
  assert.equal((await call('POST', '/resources', { token: asha, json: { title: 'x' } })).status, 400);

  // Everyone can see it; search and filters work.
  const seen = await call('GET', '/resources?q=data', { token: ravi });
  assert.equal(seen.body.resources.length, 1);
  assert.equal(seen.body.resources[0].is_mine, false);
  assert.equal(seen.body.resources[0].uploader_name, 'Asha');
  assert.equal((await call('GET', '/resources?kind=Notes', { token: ravi })).body.resources.length, 0);
  assert.equal((await call('GET', '/resources?q=physics', { token: ravi })).body.resources.length, 0);

  // Bookmarks are per student.
  assert.equal((await call('PUT', `/resources/${id}/bookmark`, { token: ravi })).status, 200);
  assert.equal((await call('PUT', `/resources/${id}/bookmark`, { token: ravi })).status, 200); // idempotent
  assert.equal((await call('GET', '/resources?saved=true', { token: ravi })).body.resources.length, 1);
  assert.equal((await call('GET', '/resources?saved=true', { token: asha })).body.resources.length, 0);
  assert.equal((await call('PUT', '/resources/99999/bookmark', { token: ravi })).status, 404);

  const dash = await call('GET', '/dashboard?day=0', { token: ravi });
  assert.equal(dash.body.counts.saved, 1);

  const inline = await call('GET', `/resources/${id}/download?inline=true`, { token: ravi });
  assert.equal(inline.status, 200);
  assert.equal(inline.res.headers.get('content-disposition'), 'inline');
  assert.equal(inline.res.headers.get('content-type').split(';')[0], 'application/pdf');
  assert.equal(inline.text, '%PDF-1.4 test file');
  const previewViews = await pool.query('SELECT count(*)::int AS count FROM resource_views WHERE resource_id = $1', [id]);
  assert.equal(previewViews.rows[0].count, 0); // previewing is not logged as a download

  const dl = await call('GET', `/resources/${id}/download`, { token: ravi });
  assert.equal(dl.status, 200);
  assert.match(dl.res.headers.get('content-disposition'), /^attachment;/);
  assert.equal(dl.text, '%PDF-1.4 test file');

  // Only the uploader can delete.
  assert.equal((await call('DELETE', `/resources/${id}`, { token: ravi })).status, 404);
  assert.equal((await call('DELETE', `/resources/${id}`, { token: asha })).status, 204);
  assert.equal((await call('GET', `/resources/${id}/download`, { token: ravi })).status, 404);
  assert.equal((await call('GET', '/resources?saved=true', { token: ravi })).body.resources.length, 0);
});

test('board attachments support inline preview and normal download headers', async () => {
  const form = new FormData();
  form.append('category', 'thought');
  form.append('body', 'Attachment preview test');
  form.append('attachment', new Blob(['%PDF-1.4 board test'], { type: 'application/pdf' }), 'board.pdf');
  const created = await call('POST', '/board/posts', { token: asha, form });
  assert.equal(created.status, 201);
  const id = created.body.post.id;

  const inline = await call('GET', `/board/posts/${id}/attachment?inline=true`, { token: ravi });
  assert.equal(inline.status, 200);
  assert.equal(inline.res.headers.get('content-disposition'), 'inline');
  assert.equal(inline.res.headers.get('content-type').split(';')[0], 'application/pdf');
  assert.equal(inline.text, '%PDF-1.4 board test');

  const download = await call('GET', `/board/posts/${id}/attachment`, { token: ravi });
  assert.equal(download.status, 200);
  assert.match(download.res.headers.get('content-disposition'), /^attachment;/);
  assert.equal((await call('DELETE', `/board/posts/${id}`, { token: asha })).status, 204);
});

test('dashboard summarises today, deadlines and counts', async () => {
  await call('POST', '/timetable', { token: ravi, json: { day: 2, start_time: '11:00', end_time: '12:00', subject: 'Physics' } });
  await call('POST', '/timetable', { token: ravi, json: { day: 2, start_time: '09:00', end_time: '10:00', subject: 'Maths' } });
  await call('POST', '/deadlines', { token: ravi, json: { title: 'Overdue one', due_date: '2020-01-01' } });
  await call('POST', '/notes', { token: ravi, json: { title: 'n' } });

  const dash = await call('GET', '/dashboard?day=2', { token: ravi });
  assert.equal(dash.status, 200);
  assert.deepEqual(dash.body.today_slots.map((s) => s.subject), ['Maths', 'Physics']); // sorted by time
  assert.equal(dash.body.counts.open_deadlines, 1);
  assert.equal(dash.body.counts.overdue, 1);
  assert.equal(dash.body.counts.notes, 1);
  assert.equal((await call('GET', '/dashboard?day=9', { token: ravi })).status, 400);
});
