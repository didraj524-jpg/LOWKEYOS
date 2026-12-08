# CampusOS

A student productivity and college management platform, built first for students at NIT Agartala.

**Features:** accounts and login, dashboard, weekly timetable, assignment and deadline tracker, personal notes (autosave + search), shared notes and PYQs (file upload, search, filters), bookmarks, private text-only student support conversations with admins.

**Stack:** React (Vite) · Node.js + Express · PostgreSQL · plain JavaScript.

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
│       └── pages/          Auth, Dashboard, Timetable, Deadlines, Notes, Library
└── server/                 Express backend
    ├── db/schema.sql       all database tables
    ├── scripts/migrate.js  creates the tables
    ├── src/
    │   ├── index.js        starts the server
    │   ├── app.js          middleware + route wiring + error handler
    │   ├── config.js, db.js, utils.js
    │   ├── middleware/auth.js   checks the login token
    │   └── routes/         auth, dashboard, timetable, deadlines, notes, resources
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

Open **http://localhost:5173**, create an account, and start using it.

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

All routes except register and login need the header `Authorization: Bearer <token>`.

| Method and path | What it does |
| --- | --- |
| `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` | accounts and sessions |
| `GET /api/dashboard?day=0` | today's classes, next deadlines, counts (day 0 = Monday) |
| `GET/POST /api/timetable`, `PUT/DELETE /api/timetable/:id` | weekly classes |
| `GET/POST /api/deadlines`, `PATCH/DELETE /api/deadlines/:id` | deadlines (`?status=open\|done\|all`) |
| `GET/POST /api/notes`, `GET/PUT/DELETE /api/notes/:id` | personal notes (`?q=` to search) |
| `GET/POST /api/resources`, `DELETE /api/resources/:id` | shared notes and PYQs (`?q=&kind=&saved=true`) |
| `GET /api/resources/:id/download` | download a file |
| `PUT/DELETE /api/resources/:id/bookmark` | save or un-save a file |

## Deploy it without keeping your Mac on

The app can run as one Docker web service (React UI + Express API), use the existing Neon PostgreSQL database, and store shared uploads in Backblaze B2 through its S3-compatible API. Backblaze lists the first 10 GB as free and Class A/B/C API transactions as free; standard free egress covers up to 3x average monthly stored data, then extra egress can cost money. Set storage caps and monitor usage. Render's free web service can sleep when idle, so the first visit after inactivity may take longer. Its local disk is temporary; keep `UPLOAD_STORAGE=s3` so uploaded files survive restarts.

### One-time setup

1. Create a Backblaze B2 bucket and a bucket-scoped S3-compatible application key. Keep the endpoint, key ID, and application key private. Use the endpoint and region shown for your bucket.
2. In Render, create a new Blueprint from this GitHub repository and review `render.yaml`. Fill in the private environment values: `DATABASE_URL` (Neon pooled URL), `UPLOAD_PIN`, `ADMIN_EMAILS`, and the five `OBJECT_STORAGE_*` settings. Render generates a new `JWT_SECRET`.
3. Deploy the service. Wait for `/api/health` to report `{"ok":true}`.
4. Before switching off the old Mac-hosted service, copy existing shared files into B2 from the LOWKEYOS folder on your Mac. Put the B2 variables and `UPLOAD_STORAGE=s3` in `server/.env` (do not commit that file), then run:

   ```bash
   npm run migrate:uploads
   ```

   This copies files referenced by the database. It does not delete local originals. If it reports missing files, those database entries need to be checked before cutover.
5. Test login, notes, a file download, and an upload on the Render URL. Then share that URL; the Mac, local PostgreSQL, and ngrok are no longer needed for the live app.

### Updating the live app

Push changes to the connected GitHub branch and Render redeploys. The container runs `npm run migrate` on startup to apply the SQL schema updates. Keep the existing service running until the new Render deployment and migrated files are verified.

## Known limits and next steps

These are deliberately left out of the MVP. Each is a good project to learn from:

- **Moderation.** Anyone with an account can share files. Add a "report" button and an admin role before opening it to the whole college. Also think about the copyright of what is uploaded (papers are usually fine; published textbooks are not).
- **Email verification and password reset.** Right now anyone can register with any email. You could limit sign-ups to your college email domain once you verify emails.
- **Sessions.** The login token is kept in `localStorage` and lasts 30 days. Fine for an MVP; move to httpOnly cookies later.
- **Search.** `ILIKE` search is simple and fast enough for thousands of files. Postgres full-text search is the upgrade.
- **Timetable.** Let students share a section's timetable so a class can be copied instead of typed in by everyone.
