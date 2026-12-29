# CampusOS

A student productivity and college management platform, built first for students at NIT Agartala.

**Features:** accounts and login, admin-verified password recovery, dashboard, weekly timetable, assignment and deadline tracker, personal notes (autosave + search), shared notes and PYQs (file upload, search, filters), subject and exam-period syllabi (text in PostgreSQL, images in private B2 storage, unread change badges), bookmarks, private text-only student support conversations with admins, a public Campus Board, and subject-based Course Q&A with answers and temporary diagrams.

**Stack:** React (Vite) · Node.js + Express · PostgreSQL · plain JavaScript.

Campus Board student attachments are optimized in the browser to at most 300 KB; student PDFs that cannot meet the target get one server-side compression fallback. Students' 5 MB monthly quota counts the optimized attachment size. Admin uploads are exempt from the student attachment cap and monthly quota; image and PDF optimization is best-effort and keeps the original when it cannot reduce size. File previews across CampusOS are saved in account-specific browser storage for reuse across app restarts, with a 100 MB per-account cache limit; signing out clears that account's preview cache.

```
campusos/
├── client/                 React frontend (Vite)
│   └── src/
│       ├── main.jsx        starts React
│       ├── App.jsx         the routes (which URL shows which page)
│       ├── api.js          every call to the backend lives here
│       ├── auth.jsx        login state shared by the whole app
│       ├── format.js       dates, times, file sizes
│       ├── components/     Layout (sidebar), Icon
│       └── pages/          Auth, Dashboard, Timetable, Deadlines, Notes, Library, Board
└── server/                 Express backend
    ├── db/schema.sql       all database tables
    ├── scripts/migrate.js  creates the tables
    ├── src/
    │   ├── index.js        starts the server
    │   ├── app.js          middleware + route wiring + error handler
    │   ├── config.js, db.js, utils.js
    │   ├── middleware/auth.js   checks the login token
    │   └── routes/         auth, dashboard, timetable, deadlines, notes, resources, board
    └── test/api.test.js    end-to-end API tests
```

## Run it on your computer

You need **Node.js 22.9 or newer** and a **PostgreSQL** database.

PDF uploads are optimized with Ghostscript when it is installed. On macOS, install it with `brew install ghostscript`. Scanned PDFs may be downsampled for smaller downloads; the original upload is kept if optimization fails or makes the file larger. Existing uploads are not changed.

**1. Get a database.** Easiest is Docker (`docker compose up -d` in this folder). Without Docker, install PostgreSQL and create a database called `campusos`.

**2. Install everything**

```bash
npm run setup
```

**3. Configure the server**

```bash
cd server
cp .env.example .env      # on Windows: copy .env.example .env
```

Open `server/.env` and set `DATABASE_URL` to match your database, and `JWT_SECRET` to a long random string (the file shows a command that generates one).

**4. Create the tables**

```bash
npm run migrate           # inside the server folder
```

**5. Start both halves** (two terminals)

```bash
# terminal 1, in server/
npm run dev               # API on http://localhost:4000

# terminal 2, in client/
npm run dev               # website on http://localhost:5173
```

Open the live [CampusOS app](https://lowkeyos.onrender.com), create an account, and start using it.

### Install on a phone and use the timetable offline

Open CampusOS in Android Chrome and choose **⋮ → Install app** (or **Add to Home screen**). On iPhone, open it in Safari and choose **Share → Add to Home Screen**. Sign in while connected, then open **Timetable** once so this device saves the latest personal and official schedules. When offline, CampusOS opens the saved timetable in read-only mode; other live-data pages need a connection. Signing out clears the saved timetable from that device.

## Run the tests

```bash
cd server
npm test
```

The tests use the database in your `.env`, **and they wipe the users table**. Create a separate database for testing (for example `campusos_test`) and point `DATABASE_URL` at it while testing.

## How it fits together

1. The browser loads the React app. React calls `/api/...` (in development Vite forwards these to Express).
2. Express checks the login token (`middleware/auth.js`), validates the input, and runs SQL with the `pg` library.
3. Every query for personal data includes `WHERE user_id = <the logged-in user>`, so students can never see or edit each other's timetable, deadlines or notes.
4. Shared files are stored on disk in `server/uploads/` with random names. Their details (title, subject, type, uploader) are rows in the `resources` table.

### API overview

All routes except register, login, and password reset need the header `Authorization: Bearer <token>`.

| Method and path | What it does |
| --- | --- |
| `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` | accounts and sessions |
| `POST /api/auth/forgot-password`, `POST /api/auth/reset-password` | request recovery and set a password with an admin-issued code |
| `GET /api/dashboard?day=0` | today's classes, next deadlines, counts (day 0 = Monday) |
| `GET/POST /api/timetable`, `PUT/DELETE /api/timetable/:id` | weekly classes |
| `GET/POST /api/deadlines`, `PATCH/DELETE /api/deadlines/:id` | deadlines (`?status=open\|done\|all`) |
| `GET/POST /api/notes`, `GET/PUT/DELETE /api/notes/:id` | personal notes (`?q=` to search) |
| `GET/POST /api/resources`, `DELETE /api/resources/:id` | shared notes and PYQs (`?q=&kind=&saved=true`) |
| `GET /api/resources/:id/download` | download a file |
| `PUT/DELETE /api/resources/:id/bookmark` | save or un-save a file |
| `GET /api/syllabi`, `GET /api/syllabi/subjects` | browse syllabi and available subject names |
| `GET /api/syllabi/:id/image`, `GET /api/syllabi/:id/download` | view or download a published syllabus |
| `POST /api/syllabi`, `PUT/DELETE /api/syllabi/:id` | admin-only publish, edit, or delete; images use private B2 storage |
| `GET /api/questions?subject=...`, `GET /api/questions/subjects` | browse Course Q&A by subject |
| `POST /api/questions`, `POST /api/questions/:id/answers` | ask a question or answer one |
| `GET /api/questions/:id/image` | view its temporary diagram inline |
| `PATCH /api/questions/:id/status`, `DELETE /api/questions/:id` | resolve/reopen or delete a question (owners; admins can moderate any) |

Course Q&A images are always re-encoded and resized in the browser before upload, then capped at 500 KB by the server. On Render, images are stored as private B2 objects under the `course-questions/` prefix. They are deleted when resolved or after seven days; question text and answers remain after image deletion. The app retries cleanup while its server process is running. A B2 lifecycle rule scoped only to `course-questions/` can serve as a cleanup safety net while Render's free web service is asleep; B2 processes lifecycle rules periodically, so physical deletion may happen after the seven-day mark.

Syllabus images are re-encoded and resized in the browser before upload and capped at 300 KB by the server. New syllabus images are stored in B2 under `syllabi/`; replacing or deleting a syllabus removes its old image. Syllabus pages load image metadata only; the image bytes are fetched when a student chooses to view or download an image. Syllabi already uploaded before this size limit was introduced keep their existing size until an admin replaces them.

Notes and PYQ files upload directly from the browser to object storage when direct signing is available, so large files do not travel through Render twice. The server issues a five-minute URL for one random object key, verifies the uploaded size and file signature, then saves the database record. PDF compression is not performed on the upload path. Upload progress is shown, with the existing server upload retained as a fallback. For B2, configure bucket CORS to allow `PUT` from the live CampusOS origin. If the existing B2 key is a Master Application Key, create a bucket-scoped S3-compatible application key and set `OBJECT_STORAGE_S3_ACCESS_KEY_ID` and `OBJECT_STORAGE_S3_SECRET_ACCESS_KEY` in Render; these optional keys are used only for signing browser uploads. The current B2 Native API credentials continue to handle other file operations. The S3 endpoint is also allowed by the app's Content Security Policy for this upload request.

## Deploy it without keeping your Mac on

The app can run as one Docker web service (React UI + Express API), use the existing Neon PostgreSQL database, and store shared uploads in Backblaze B2 through its Native API. Render's free web service can sleep when idle, so the first visit after inactivity may take longer. Its local disk is temporary; keep `UPLOAD_STORAGE=b2` so uploaded files survive restarts.

### One-time setup

1. Create a Backblaze B2 bucket and an application key with read/write access. Keep the key ID and application key private.
2. In Render, create a Blueprint from this GitHub repository and review `render.yaml`. Set `DATABASE_URL` (Neon pooled URL), `UPLOAD_PIN`, `ADMIN_EMAILS`, `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_ACCESS_KEY_ID`, and `OBJECT_STORAGE_SECRET_ACCESS_KEY`. Render generates a new `JWT_SECRET`.
3. Deploy the service. Wait for `/api/health` to report `{"ok":true}`.
4. If migrating existing shared files, put the B2 key pair in `server/.env` (do not commit that file) and run:

   ```bash
   npm run migrate:uploads
   ```

   This copies files referenced by the database. It does not delete local originals.
5. Test login, notes, a file download, and an upload on the Render URL. Then share that URL; the Mac, local PostgreSQL, and ngrok are no longer needed for the live app.

### Account recovery

Password recovery uses an admin-verified, single-use code and requires no mail provider. See [the account recovery guide](docs/password-reset.md) for the student and admin steps.

### Updating the live app

Push changes to the connected GitHub branch and Render redeploys. The container runs `npm run migrate` on startup to apply the SQL schema updates. Keep the existing service running until the new Render deployment and migrated files are verified.

## Known limits and next steps

These are deliberately left out of the MVP. Each is a good project to learn from:

- **Moderation.** Anyone with an account can share files. Add a "report" button and an admin role before opening it to the whole college. Also think about the copyright of what is uploaded (papers are usually fine; published textbooks are not).
- **Email verification and password recovery.** New accounts verify their address before registration completes, and students can request password reset codes by email. Legacy accounts without an accessible email can use admin-assisted recovery. On Render Free, configure the HTTPS Google Apps Script mail bridge with `EMAIL_WEBHOOK_URL` and `EMAIL_WEBHOOK_SECRET`; see [docs/email-verification.md](docs/email-verification.md).
- **Sessions.** The login token is kept in `localStorage` and lasts 30 days. Fine for an MVP; move to httpOnly cookies later.
- **Search.** `ILIKE` search is simple and fast enough for thousands of files. Postgres full-text search is the upgrade.
- **Timetable.** Let students share a section's timetable so a class can be copied instead of typed in by everyone.
