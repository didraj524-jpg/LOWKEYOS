/**
 * End-to-end API tests backed by a real PostgreSQL database.
 *
 * Run:
 *   npm test
 *
 * IMPORTANT:
 * Use a dedicated test database because these tests reset database tables.
 */
// BY LAKSHYA ;3
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';

process.env.NODE_ENV = 'test';

const { app } = await import('../src/app.js');
const { pool } = await import('../src/db.js');

let server;
let base;

before(async () => {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      'DATABASE_URL is required. Configure a dedicated test database.',
    );
  }

  const schemaPath = fileURLToPath(
    new URL('../db/schema.sql', import.meta.url),
  );

  const schema = await fs.readFile(schemaPath, 'utf8');

  await pool.query(schema);
  await pool.query(
    'TRUNCATE users, resources RESTART IDENTITY CASCADE',
  );

  server = app.listen(0);

  await once(server, 'listening');

  const address = server.address();

  if (!address || typeof address === 'string') {
    throw new Error('Unable to determine test server address.');
  }

  base = `http://127.0.0.1:${address.port}/api`;
});

after(async () => {
  try {
    if (server?.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    }
  } finally {
    await pool.end();
  }
});

/**
 * API request helper.
 * Supports JSON and FormData requests.
 */
const call = async (method, url, options = {}) => {
  const { token, json, form } = options;

  const headers = {};
  let body;

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  if (json !== undefined && form !== undefined) {
    throw new TypeError('Provide either json or form, not both.');
  }

  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  } else if (form !== undefined) {
    body = form;
  }

  const response = await fetch(`${base}${url}`, {
    method,
    headers,
    body,
  });

  const text = await response.text();

  let parsed = null;

  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  return {
    status: response.status,
    body: parsed,
    headers: response.headers,
    res: response,
    text,
  };
};

/**
 * Register a test user and return their authentication token.
 */
const register = async (name, email) => {
  const response = await call('POST', '/auth/register', {
    json: {
      name,
      email,
      password: 'password123',
    },
  });

  assert.equal(response.status, 202, `Registration failed for ${email}`);
  const verified = await call('POST', '/auth/verify-email', {
    json: { email, code: '123456' },
  });
  assert.equal(verified.status, 201, `Email verification failed for ${email}`);
  assert.ok(verified.body?.token, 'Verified registration should contain an auth token');
  return verified.body.token;
};

let asha;
let ravi;

// --------------------------------------------------
// AUTHENTICATION TESTS
// --------------------------------------------------

test('register, duplicate email, login, and current user', async () => {
  asha = await register('Asha', 'asha@example.com');
  ravi = await register('Ravi', 'ravi@example.com');

  const duplicate = await call('POST', '/auth/register', {
    json: {
      name: 'A',
      email: 'ASHA@example.com',
      password: 'password123',
    },
  });

  assert.equal(duplicate.status, 409);

  const shortPassword = await call('POST', '/auth/register', {
    json: {
      name: 'A',
      email: 'a@b.co',
      password: 'short',
    },
  });

  assert.equal(shortPassword.status, 400);

  const invalidLogin = await call('POST', '/auth/login', {
    json: {
      email: 'asha@example.com',
      password: 'wrong-password',
    },
  });

  assert.equal(invalidLogin.status, 401);

  const login = await call('POST', '/auth/login', {
    json: {
      email: 'asha@example.com',
      password: 'password123',
    },
  });

  assert.equal(login.status, 200);

  const me = await call('GET', '/auth/me', {
    token: login.body.token,
  });

  assert.equal(me.body.user.name, 'Asha');
  assert.equal(me.body.user.password_hash, undefined);
});

// --------------------------------------------------
// AUTHORIZATION TESTS
// --------------------------------------------------

test('protected routes require authentication', async () => {
  const timetable = await call('GET', '/timetable');

  assert.equal(timetable.status, 401);

  const notes = await call('GET', '/notes', {
    token: 'invalid-token',
  });

  assert.equal(notes.status, 401);
});

// --------------------------------------------------
// TIMETABLE TESTS
// --------------------------------------------------

test('timetable CRUD and validation', async () => {
  const slot = {
    day: 0,
    start_time: '09:00',
    end_time: '10:00',
    subject: 'Data Structures',
    room: 'LH-2',
    kind: 'Lecture',
  };

  const created = await call('POST', '/timetable', {
    token: asha,
    json: slot,
  });

  assert.equal(created.status, 201);
  assert.equal(created.body.slot.start_time, '09:00');

  const invalidTime = await call('POST', '/timetable', {
    token: asha,
    json: {
      ...slot,
      end_time: '08:00',
    },
  });

  assert.equal(invalidTime.status, 400);

  const id = created.body.slot.id;

  const updated = await call('PUT', `/timetable/${id}`, {
    token: asha,
    json: {
      ...slot,
      room: 'LH-5',
    },
  });

  assert.equal(updated.body.slot.room, 'LH-5');

  const raviSlots = await call('GET', '/timetable', {
    token: ravi,
  });

  assert.equal(raviSlots.body.slots.length, 0);

  const unauthorizedUpdate = await call(
    'PUT',
    `/timetable/${id}`,
    {
      token: ravi,
      json: slot,
    },
  );

  assert.equal(unauthorizedUpdate.status, 404);

  const unauthorizedDelete = await call(
    'DELETE',
    `/timetable/${id}`,
    {
      token: ravi,
    },
  );

  assert.equal(unauthorizedDelete.status, 404);

  const deleted = await call('DELETE', `/timetable/${id}`, {
    token: asha,
  });

  assert.equal(deleted.status, 204);
});

// --------------------------------------------------
// OFFICIAL TIMETABLE CLONING
// --------------------------------------------------

test('clone official timetable without creating duplicates', async () => {
  await pool.query(
    'TRUNCATE official_timetable_slots RESTART IDENTITY CASCADE',
  );

  await pool.query(
    `INSERT INTO official_timetable_slots
      (day, start_time, end_time, subject, room, kind)
     VALUES
      (0, '09:00', '10:00', 'Data Structures', 'LH-2', 'Lecture'),
      (0, '09:00', '10:00', 'Data Structures', 'LH-9', 'Lab'),
      (1, '11:00', '12:00', 'Physics', 'Lab-3', 'Tutorial')`,
  );

  await call('POST', '/timetable', {
    token: asha,
    json: {
      day: 1,
      start_time: '11:00',
      end_time: '12:00',
      subject: 'Physics',
      room: 'My room',
      kind: 'Lecture',
    },
  });

  const unauthorized = await call(
    'POST',
    '/timetable/clone-official',
  );

  assert.equal(unauthorized.status, 401);

  const copied = await call(
    'POST',
    '/timetable/clone-official',
    {
      token: asha,
      json: {},
    },
  );

  assert.equal(copied.status, 200);
  assert.equal(copied.body.addedCount, 1);
  assert.equal(copied.body.slots.length, 2);

  const dataStructures = copied.body.slots.find(
    (slot) => slot.subject === 'Data Structures',
  );

  assert.equal(dataStructures.room, 'LH-2');
  assert.equal(dataStructures.kind, 'Lecture');

  const physics = copied.body.slots.find(
    (slot) => slot.subject === 'Physics',
  );

  assert.equal(physics.room, 'My room');

  const repeated = await call(
    'POST',
    '/timetable/clone-official',
    {
      token: asha,
      json: {},
    },
  );

  assert.equal(repeated.body.addedCount, 0);
  assert.equal(repeated.body.slots.length, 2);

  const raviSlots = await call('GET', '/timetable', {
    token: ravi,
  });

  assert.equal(raviSlots.body.slots.length, 0);

  await pool.query(
    'TRUNCATE official_timetable_slots RESTART IDENTITY CASCADE',
  );
});

// --------------------------------------------------
// DEADLINE TESTS
// --------------------------------------------------

test('deadlines: create, sort, toggle, filter, and delete', async () => {
  const later = await call('POST', '/deadlines', {
    token: asha,
    json: {
      title: 'Later',
      due_date: '2099-01-02',
    },
  });

  const sooner = await call('POST', '/deadlines', {
    token: asha,
    json: {
      title: 'Sooner',
      subject: 'Math',
      due_date: '2099-01-01',
    },
  });

  const noDate = await call('POST', '/deadlines', {
    token: asha,
    json: {
      title: 'No date',
    },
  });

  assert.equal(sooner.status, 201);
  assert.equal(sooner.body.deadline.due_date, '2099-01-01');

  const invalid = await call('POST', '/deadlines', {
    token: asha,
    json: {
      title: '',
      due_date: 'nope',
    },
  });

  assert.equal(invalid.status, 400);

  const list = await call('GET', '/deadlines', {
    token: asha,
  });

  assert.deepEqual(
    list.body.deadlines.map((deadline) => deadline.title),
    ['Sooner', 'Later', 'No date'],
  );

  const completed = await call(
    'PATCH',
    `/deadlines/${sooner.body.deadline.id}`,
    {
      token: asha,
      json: {
        done: true,
      },
    },
  );

  assert.equal(completed.body.deadline.done, true);

  const open = await call('GET', '/deadlines?status=open', {
    token: asha,
  });

  assert.equal(open.body.deadlines.length, 2);

  const done = await call('GET', '/deadlines?status=done', {
    token: asha,
  });

  assert.equal(done.body.deadlines.length, 1);

  const forbidden = await call(
    'PATCH',
    `/deadlines/${later.body.deadline.id}`,
    {
      token: ravi,
      json: {
        done: true,
      },
    },
  );

  assert.equal(forbidden.status, 404);

  const deleted = await call(
    'DELETE',
    `/deadlines/${noDate.body.deadline.id}`,
    {
      token: asha,
    },
  );

  assert.equal(deleted.status, 204);
});

// --------------------------------------------------
// NOTES TESTS
// --------------------------------------------------

test('notes: create, update, search, privacy, and delete', async () => {
  const created = await call('POST', '/notes', {
    token: asha,
    json: {
      title: 'Linked lists',
      body: 'Insert at head is O(1)',
    },
  });

  assert.equal(created.status, 201);

  const id = created.body.note.id;

  const saved = await call('PUT', `/notes/${id}`, {
    token: asha,
    json: {
      body: 'Insert at head is O(1). 100% sure.',
    },
  });

  assert.equal(saved.body.note.title, 'Linked lists');

  const linkedSearch = await call('GET', '/notes?q=linked', {
    token: asha,
  });

  assert.equal(linkedSearch.body.notes.length, 1);

  const percentSearch = await call('GET', '/notes?q=100%25', {
    token: asha,
  });

  assert.equal(percentSearch.body.notes.length, 1);

  const underscoreSearch = await call('GET', '/notes?q=_', {
    token: asha,
  });

  assert.equal(underscoreSearch.body.notes.length, 0);

  const literalPercentSearch = await call('GET', '/notes?q=%25', {
    token: asha,
  });

  assert.equal(literalPercentSearch.body.notes.length, 1);

  const missingSearch = await call('GET', '/notes?q=zzz', {
    token: asha,
  });

  assert.equal(missingSearch.body.notes.length, 0);

  const privateNote = await call('GET', `/notes/${id}`, {
    token: ravi,
  });

  assert.equal(privateNote.status, 404);

  const deleted = await call('DELETE', `/notes/${id}`, {
    token: asha,
  });

  assert.equal(deleted.status, 204);
});

// --------------------------------------------------
// FILE UPLOAD HELPER
// --------------------------------------------------

const pdfForm = (fields, content = '%PDF-1.4 test file') => {
  const form = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    form.append(key, String(value));
  }

  form.append(
    'file',
    new Blob([content], {
      type: 'application/pdf',
    }),
    'paper.pdf',
  );

  return form;
};

// --------------------------------------------------
// RESOURCE TESTS
// --------------------------------------------------

test('resources: upload, search, bookmark, download, and delete', async () => {
  const upload = await call('POST', '/resources', {
    token: asha,
    form: pdfForm({
      title: 'End-sem 2025',
      subject: 'Data Structures',
      kind: 'PYQ',
      year: '2025',
    }),
  });

  assert.equal(upload.status, 201);

  const id = upload.body.resource.id;

  const invalidKind = await call('POST', '/resources', {
    token: asha,
    form: pdfForm({
      title: 'x',
      subject: 'y',
      kind: 'Other',
    }),
  });

  assert.equal(invalidKind.status, 400);

  const fakePdf = await call('POST', '/resources', {
    token: asha,
    form: pdfForm(
      {
        title: 'x',
        subject: 'y',
        kind: 'Notes',
      },
      'not really a pdf',
    ),
  });

  assert.equal(fakePdf.status, 400);

  const executable = new FormData();

  executable.append('title', 'x');
  executable.append('subject', 'y');
  executable.append('kind', 'Notes');

  executable.append(
    'file',
    new Blob(['MZ']),
    'virus.exe',
  );

  const invalidFile = await call('POST', '/resources', {
    token: asha,
    form: executable,
  });

  assert.equal(invalidFile.status, 400);

  const missingFile = await call('POST', '/resources', {
    token: asha,
    json: {
      title: 'x',
    },
  });

  assert.equal(missingFile.status, 400);

  const visible = await call('GET', '/resources?q=data', {
    token: ravi,
  });

  assert.equal(visible.body.resources.length, 1);
  assert.equal(visible.body.resources[0].is_mine, false);
  assert.equal(visible.body.resources[0].uploader_name, 'Asha');

  const wrongKind = await call('GET', '/resources?kind=Notes', {
    token: ravi,
  });

  assert.equal(wrongKind.body.resources.length, 0);

  const missingSearch = await call('GET', '/resources?q=physics', {
    token: ravi,
  });

  assert.equal(missingSearch.body.resources.length, 0);

  const bookmark = await call(
    'PUT',
    `/resources/${id}/bookmark`,
    {
      token: ravi,
    },
  );

  assert.equal(bookmark.status, 200);

  const repeatedBookmark = await call(
    'PUT',
    `/resources/${id}/bookmark`,
    {
      token: ravi,
    },
  );

  assert.equal(repeatedBookmark.status, 200);

  const savedResources = await call(
    'GET',
    '/resources?saved=true',
    {
      token: ravi,
    },
  );

  assert.equal(savedResources.body.resources.length, 1);

  const ashaSaved = await call(
    'GET',
    '/resources?saved=true',
    {
      token: asha,
    },
  );

  assert.equal(ashaSaved.body.resources.length, 0);

  const missingBookmark = await call(
    'PUT',
    '/resources/99999/bookmark',
    {
      token: ravi,
    },
  );

  assert.equal(missingBookmark.status, 404);

  const dashboard = await call('GET', '/dashboard?day=0', {
    token: ravi,
  });

  assert.equal(dashboard.body.counts.saved, 1);

  const preview = await call(
    'GET',
    `/resources/${id}/download?inline=true`,
    {
      token: ravi,
    },
  );

  assert.equal(preview.status, 200);
  assert.equal(
    preview.headers.get('content-disposition'),
    'inline',
  );

  assert.equal(
    preview.headers.get('content-type').split(';')[0],
    'application/pdf',
  );

  assert.equal(preview.text, '%PDF-1.4 test file');

  const previewViews = await pool.query(
    `SELECT count(*)::int AS count
     FROM resource_views
     WHERE resource_id = $1`,
    [id],
  );

  assert.equal(previewViews.rows[0].count, 0);

  const download = await call(
    'GET',
    `/resources/${id}/download`,
    {
      token: ravi,
    },
  );

  assert.equal(download.status, 200);

  assert.match(
    download.headers.get('content-disposition'),
    /^attachment;/,
  );

  assert.equal(download.text, '%PDF-1.4 test file');

  const forbiddenDelete = await call(
    'DELETE',
    `/resources/${id}`,
    {
      token: ravi,
    },
  );

  assert.equal(forbiddenDelete.status, 404);

  const deleted = await call(
    'DELETE',
    `/resources/${id}`,
    {
      token: asha,
    },
  );

  assert.equal(deleted.status, 204);

  const missingDownload = await call(
    'GET',
    `/resources/${id}/download`,
    {
      token: ravi,
    },
  );

  assert.equal(missingDownload.status, 404);

  const emptySaved = await call(
    'GET',
    '/resources?saved=true',
    {
      token: ravi,
    },
  );

  assert.equal(emptySaved.body.resources.length, 0);
});

// --------------------------------------------------
// BOARD ATTACHMENT TESTS
// --------------------------------------------------

test('board attachments support inline preview and downloads', async () => {
  const form = new FormData();

  form.append('category', 'thought');
  form.append('body', 'Attachment preview test');

  form.append(
    'attachment',
    new Blob(['%PDF-1.4 board test'], {
      type: 'application/pdf',
    }),
    'board.pdf',
  );

  const created = await call('POST', '/board/posts', {
    token: asha,
    form,
  });

  assert.equal(created.status, 201);

  const id = created.body.post.id;

  const preview = await call(
    'GET',
    `/board/posts/${id}/attachment?inline=true`,
    {
      token: ravi,
    },
  );

  assert.equal(preview.status, 200);

  assert.equal(
    preview.headers.get('content-disposition'),
    'inline',
  );

  assert.equal(
    preview.headers.get('content-type').split(';')[0],
    'application/pdf',
  );

  assert.equal(preview.text, '%PDF-1.4 board test');

  const download = await call(
    'GET',
    `/board/posts/${id}/attachment`,
    {
      token: ravi,
    },
  );

  assert.equal(download.status, 200);

  assert.match(
    download.headers.get('content-disposition'),
    /^attachment;/,
  );

  const deleted = await call(
    'DELETE',
    `/board/posts/${id}`,
    {
      token: asha,
    },
  );

  assert.equal(deleted.status, 204);
});

// --------------------------------------------------
// DASHBOARD TESTS
// --------------------------------------------------

test('dashboard summarizes timetable, deadlines, and counts', async () => {
  await call('POST', '/timetable', {
    token: ravi,
    json: {
      day: 2,
      start_time: '11:00',
      end_time: '12:00',
      subject: 'Physics',
    },
  });

  await call('POST', '/timetable', {
    token: ravi,
    json: {
      day: 2,
      start_time: '09:00',
      end_time: '10:00',
      subject: 'Maths',
    },
  });

  await call('POST', '/deadlines', {
    token: ravi,
    json: {
      title: 'Overdue one',
      due_date: '2020-01-01',
    },
  });

  await call('POST', '/notes', {
    token: ravi,
    json: {
      title: 'n',
    },
  });

  const dashboard = await call('GET', '/dashboard?day=2', {
    token: ravi,
  });

  assert.equal(dashboard.status, 200);

  assert.deepEqual(
    dashboard.body.today_slots.map((slot) => slot.subject),
    ['Maths', 'Physics'],
  );

  assert.equal(dashboard.body.counts.open_deadlines, 1);
  assert.equal(dashboard.body.counts.overdue, 1);
  assert.equal(dashboard.body.counts.notes, 1);

  const invalidDay = await call('GET', '/dashboard?day=9', {
    token: ravi,
  });

  assert.equal(invalidDay.status, 400);
});
