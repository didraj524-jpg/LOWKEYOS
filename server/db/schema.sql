-- CampusOS database schema (PostgreSQL)
-- Safe to run more than once: every statement uses IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  name          TEXT        NOT NULL,
  email         TEXT        NOT NULL UNIQUE,
  password_hash TEXT        NOT NULL,
  banned_at     TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Add ban support to databases created before this column existed.
ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_at TIMESTAMPTZ;
-- Incremented after a password reset to invalidate existing JWT sessions.
ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_version INTEGER NOT NULL DEFAULT 0;
-- Only allow email-based password resets for addresses whose ownership was confirmed.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
-- Last authenticated app activity, used for the admin roster's last-active indicator.
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

-- Pending sign-ups are not added to users until their email code is verified.
CREATE TABLE IF NOT EXISTS pending_email_verifications (
  email         TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  code_hash     TEXT NOT NULL,
  attempts      SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at    TIMESTAMPTZ NOT NULL,
  last_sent_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pending_email_verifications_expiry_idx ON pending_email_verifications (expires_at);

-- Password reset requests are confirmed through a short-lived email code.
CREATE TABLE IF NOT EXISTS pending_password_resets (
  email         TEXT PRIMARY KEY REFERENCES users(email) ON DELETE CASCADE,
  code_hash     TEXT NOT NULL,
  attempts      SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at    TIMESTAMPTZ NOT NULL,
  last_sent_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pending_password_resets_expiry_idx ON pending_password_resets (expires_at);

-- Manual account recovery requests are verified by an admin out of band.
CREATE TABLE IF NOT EXISTS account_recovery_requests (
  id                       BIGSERIAL PRIMARY KEY,
  user_id                  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message                  TEXT NOT NULL DEFAULT '' CHECK (char_length(message) <= 600),
  status                   TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'completed', 'replaced')),
  recovery_code_hash       TEXT,
  recovery_code_expires_at TIMESTAMPTZ,
  recovery_code_used_at    TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at              TIMESTAMPTZ,
  reviewed_by              INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS account_recovery_one_pending_per_user_idx
  ON account_recovery_requests (user_id) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS account_recovery_one_active_code_per_user_idx
  ON account_recovery_requests (user_id) WHERE status = 'approved' AND recovery_code_used_at IS NULL;
CREATE INDEX IF NOT EXISTS account_recovery_recent_idx ON account_recovery_requests (created_at DESC);

-- One row per class in a student's weekly timetable. day: 0 = Monday ... 6 = Sunday.
CREATE TABLE IF NOT EXISTS timetable_slots (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        SMALLINT NOT NULL CHECK (day BETWEEN 0 AND 6),
  start_time TIME     NOT NULL,
  end_time   TIME     NOT NULL,
  subject    TEXT     NOT NULL,
  room       TEXT     NOT NULL DEFAULT '',
  kind       TEXT     NOT NULL DEFAULT 'Lecture',
  CHECK (end_time > start_time)
);
CREATE INDEX IF NOT EXISTS timetable_user_day_idx ON timetable_slots (user_id, day, start_time);


-- One official weekly timetable shared by all logged-in students; edits are admin-only.
CREATE TABLE IF NOT EXISTS official_timetable_slots (
  id         SERIAL PRIMARY KEY,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  day        SMALLINT NOT NULL CHECK (day BETWEEN 0 AND 6),
  start_time TIME     NOT NULL,
  end_time   TIME     NOT NULL,
  subject    TEXT     NOT NULL,
  room       TEXT     NOT NULL DEFAULT '',
  kind       TEXT     NOT NULL DEFAULT 'Lecture',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_time > start_time)
);
CREATE INDEX IF NOT EXISTS official_timetable_day_idx ON official_timetable_slots (day, start_time);

CREATE TABLE IF NOT EXISTS deadlines (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT        NOT NULL,
  subject    TEXT        NOT NULL DEFAULT '',
  due_date   DATE,
  done       BOOLEAN     NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS deadlines_user_idx ON deadlines (user_id, done, due_date);


-- Admin-published deadlines shared by the class; completion is stored per student.
CREATE TABLE IF NOT EXISTS official_deadlines (
  id         SERIAL PRIMARY KEY,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title      TEXT        NOT NULL,
  subject    TEXT        NOT NULL DEFAULT '',
  due_date   DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS official_deadlines_due_idx ON official_deadlines (due_date, id);

CREATE TABLE IF NOT EXISTS official_deadline_completions (
  user_id              INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  official_deadline_id INTEGER NOT NULL REFERENCES official_deadlines(id) ON DELETE CASCADE,
  done                 BOOLEAN NOT NULL DEFAULT false,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, official_deadline_id)
);

-- Private notes. Only the owner can see them.
CREATE TABLE IF NOT EXISTS notes (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT        NOT NULL DEFAULT 'Untitled note',
  body       TEXT        NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notes_user_idx ON notes (user_id, updated_at DESC);

-- Shared notes and previous year question papers. Visible to every logged-in student.
CREATE TABLE IF NOT EXISTS resources (
  id            SERIAL PRIMARY KEY,
  uploader_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title         TEXT        NOT NULL,
  subject       TEXT        NOT NULL,
  kind          TEXT        NOT NULL CHECK (kind IN ('Notes', 'PYQ')),
  year          SMALLINT,
  file_name     TEXT        NOT NULL,   -- original name, shown to users
  stored_name   TEXT        NOT NULL,   -- random name on disk
  mime_type     TEXT        NOT NULL,
  size_bytes    INTEGER     NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE resources ADD COLUMN IF NOT EXISTS chapter TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS resources_subject_idx ON resources (subject);


-- Audit successful downloads of shared notes and PYQs for admin review.
CREATE TABLE IF NOT EXISTS resource_views (
  id         BIGSERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  viewed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS resource_views_viewed_at_idx ON resource_views (viewed_at DESC);
CREATE INDEX IF NOT EXISTS resource_views_user_idx ON resource_views (user_id, viewed_at DESC);

-- A student saving a shared resource. The pair (user, resource) is unique.
CREATE TABLE IF NOT EXISTS bookmarks (
  user_id     INTEGER     NOT NULL REFERENCES users(id)     ON DELETE CASCADE,
  resource_id INTEGER     NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, resource_id)
);

-- Private text-only support conversations between each student and admins.
CREATE TABLE IF NOT EXISTS support_threads (
  student_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  admin_read_at TIMESTAMPTZ,
  student_read_at TIMESTAMPTZ
);
ALTER TABLE support_threads ADD COLUMN IF NOT EXISTS admin_read_at TIMESTAMPTZ;
ALTER TABLE support_threads ADD COLUMN IF NOT EXISTS student_read_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS support_threads_status_updated_idx ON support_threads (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS support_messages (
  id          BIGSERIAL PRIMARY KEY,
  student_id  INTEGER NOT NULL REFERENCES support_threads(student_id) ON DELETE CASCADE,
  sender_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('student', 'admin')),
  body        TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_messages_thread_idx ON support_messages (student_id, id);

-- Public Campus Board. Hidden posts stay in the database for moderation/audit.
CREATE TABLE IF NOT EXISTS campus_posts (
  id               BIGSERIAL PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category         TEXT NOT NULL CHECK (category IN ('thought', 'question', 'idea', 'issue')),
  body             TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'hidden')),
  attachment_key   TEXT,
  attachment_name  TEXT,
  attachment_type  TEXT,
  attachment_bytes BIGINT CHECK (attachment_bytes IS NULL OR attachment_bytes >= 0),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campus_posts_feed_idx ON campus_posts (status, created_at DESC);

CREATE TABLE IF NOT EXISTS campus_comments (
  id         BIGSERIAL PRIMARY KEY,
  post_id    BIGINT NOT NULL REFERENCES campus_posts(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campus_comments_post_idx ON campus_comments (post_id, created_at);

CREATE TABLE IF NOT EXISTS campus_post_likes (
  post_id    BIGINT NOT NULL REFERENCES campus_posts(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS campus_comment_likes (
  comment_id BIGINT NOT NULL REFERENCES campus_comments(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (comment_id, user_id)
);

-- Monthly attachment allowance is tracked separately so hiding a post doesn't restore quota.
CREATE TABLE IF NOT EXISTS campus_upload_usage (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month_start DATE NOT NULL,
  bytes_used  BIGINT NOT NULL DEFAULT 0 CHECK (bytes_used >= 0),
  PRIMARY KEY (user_id, month_start)
);

-- Admin-created polls. Votes are unique per account and cascade with their poll.
CREATE TABLE IF NOT EXISTS campus_polls (
  id BIGSERIAL PRIMARY KEY,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  question TEXT NOT NULL CHECK (char_length(btrim(question)) BETWEEN 1 AND 240),
  show_voters BOOLEAN NOT NULL DEFAULT false,
  closes_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campus_polls_recent_idx ON campus_polls (created_at DESC);

CREATE TABLE IF NOT EXISTS campus_poll_options (
  id BIGSERIAL PRIMARY KEY,
  poll_id BIGINT NOT NULL REFERENCES campus_polls(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  position SMALLINT NOT NULL,
  UNIQUE (poll_id, position),
  UNIQUE (id, poll_id)
);

CREATE TABLE IF NOT EXISTS campus_poll_votes (
  poll_id BIGINT NOT NULL REFERENCES campus_polls(id) ON DELETE CASCADE,
  option_id BIGINT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, user_id),
  FOREIGN KEY (option_id, poll_id) REFERENCES campus_poll_options(id, poll_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS campus_poll_votes_option_idx ON campus_poll_votes (option_id);

-- Shared activity shown as per-user unread badges in the sidebar.
CREATE TABLE IF NOT EXISTS campus_activity (
  id BIGSERIAL PRIMARY KEY,
  activity_type TEXT NOT NULL CHECK (activity_type IN ('files', 'timetable', 'polls', 'board')),
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campus_activity_type_recent_idx ON campus_activity (activity_type, created_at DESC);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscription JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions (user_id);

CREATE TABLE IF NOT EXISTS campus_activity_reads (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  activity_type TEXT NOT NULL CHECK (activity_type IN ('files', 'timetable', 'polls', 'board')),
  read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, activity_type)
);

CREATE TABLE IF NOT EXISTS resource_reads (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, resource_id)
);

-- Expand the activity types as new shared sections gain badges.
ALTER TABLE campus_activity DROP CONSTRAINT IF EXISTS campus_activity_activity_type_check;
ALTER TABLE campus_activity ADD CONSTRAINT campus_activity_activity_type_check
  CHECK (activity_type IN ('files', 'timetable', 'polls', 'board', 'deadlines', 'students', 'syllabus'));
ALTER TABLE campus_activity_reads DROP CONSTRAINT IF EXISTS campus_activity_reads_activity_type_check;
ALTER TABLE campus_activity_reads ADD CONSTRAINT campus_activity_reads_activity_type_check
  CHECK (activity_type IN ('files', 'timetable', 'polls', 'board', 'deadlines', 'students', 'syllabus'));

-- Start existing accounts with a clean badge when notifications first ship.
INSERT INTO campus_activity_reads (user_id, activity_type)
SELECT u.id, kinds.activity_type
  FROM users u
 CROSS JOIN unnest(ARRAY['files', 'timetable', 'polls', 'board', 'deadlines', 'students', 'syllabus']::text[]) AS kinds(activity_type)
ON CONFLICT (user_id, activity_type) DO NOTHING;

-- Subject-based Course Q&A with optional, short-lived diagrams in object storage.
CREATE TABLE IF NOT EXISTS course_questions (
  id               BIGSERIAL PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject          TEXT NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 100),
  body             TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'deleted')),
  resolved_at      TIMESTAMPTZ,
  image_key        TEXT,
  image_name       TEXT,
  image_type       TEXT CHECK (image_type IS NULL OR image_type IN ('image/webp', 'image/jpeg')),
  image_bytes      INTEGER CHECK (image_bytes IS NULL OR image_bytes BETWEEN 1 AND 512000),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS course_questions_feed_idx ON course_questions (subject, status, created_at DESC);
CREATE INDEX IF NOT EXISTS course_questions_image_expiry_idx ON course_questions (created_at)
  WHERE image_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS course_question_answers (
  id          BIGSERIAL PRIMARY KEY,
  question_id BIGINT NOT NULL REFERENCES course_questions(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS course_question_answers_question_idx
  ON course_question_answers (question_id, created_at);

-- Admin-published course syllabi. Text lives in Neon; image objects live in B2.
CREATE TABLE IF NOT EXISTS syllabus_entries (
  id          BIGSERIAL PRIMARY KEY,
  subject     TEXT NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 100),
  exam_type   TEXT NOT NULL CHECK (exam_type IN ('midterm', 'endterm')),
  content_text TEXT,
  file_key    TEXT,
  file_name   TEXT,
  file_type   TEXT CHECK (file_type IS NULL OR file_type IN ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  file_bytes  INTEGER CHECK (file_bytes IS NULL OR file_bytes BETWEEN 1 AND 52428800),
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (content_text IS NOT NULL AND file_key IS NULL AND file_name IS NULL AND file_type IS NULL AND file_bytes IS NULL)
    OR
    (content_text IS NULL AND file_key IS NOT NULL AND file_name IS NOT NULL AND file_type IS NOT NULL AND file_bytes IS NOT NULL)
  )
);
ALTER TABLE syllabus_entries DROP CONSTRAINT IF EXISTS syllabus_entries_file_type_check;
ALTER TABLE syllabus_entries ADD CONSTRAINT syllabus_entries_file_type_check
  CHECK (file_type IS NULL OR file_type IN ('image/png', 'image/jpeg', 'image/webp', 'application/pdf'));
ALTER TABLE syllabus_entries DROP CONSTRAINT IF EXISTS syllabus_entries_file_bytes_check;
ALTER TABLE syllabus_entries ADD CONSTRAINT syllabus_entries_file_bytes_check
  CHECK (file_bytes IS NULL OR file_bytes BETWEEN 1 AND 52428800);
CREATE UNIQUE INDEX IF NOT EXISTS syllabus_entries_subject_exam_unique_idx
  ON syllabus_entries (lower(subject), exam_type);
CREATE INDEX IF NOT EXISTS syllabus_entries_subject_idx
  ON syllabus_entries (lower(subject), exam_type, updated_at DESC);

CREATE TABLE IF NOT EXISTS video_links (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  video_id TEXT NOT NULL,
  title TEXT NOT NULL,
  subject TEXT NOT NULL,
  topic TEXT NOT NULL,
  collection TEXT NOT NULL CHECK (collection IN ('community', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (video_id, subject, topic, collection)
);
