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

## Deploy it online

The Express server also serves the built React app, so you deploy **one service plus one database**.

1. Push the project to GitHub.
2. Create a hosted PostgreSQL (Neon, Render, Railway and Supabase all have free tiers) and copy its connection string.
3. Create a web service on Render or Railway from your repo:
   - Build command: `npm run setup && npm run build`
   - Start command: `npm run migrate && npm start`
   - Environment variables: `DATABASE_URL`, `JWT_SECRET` (a new random value), `DATABASE_SSL=true`, `CLIENT_ORIGIN` (your site's URL)
4. Open the URL your host gives you.

Run `npm run migrate` after updating the app to create new support-message tables.

**Important:** free hosts usually wipe the disk when the service restarts, so uploaded files would disappear (the database rows would stay). For real use, move file storage to a service such as Cloudflare R2 or AWS S3, or attach a persistent disk. This is the first thing to improve after the MVP.

## Known limits and next steps

These are deliberately left out of the MVP. Each is a good project to learn from:

- **Moderation.** Anyone with an account can share files. Add a "report" button and an admin role before opening it to the whole college. Also think about the copyright of what is uploaded (papers are usually fine; published textbooks are not).
- **Email verification and password reset.** Right now anyone can register with any email. You could limit sign-ups to your college email domain once you verify emails.
- **Sessions.** The login token is kept in `localStorage` and lasts 30 days. Fine for an MVP; move to httpOnly cookies later.
- **Search.** `ILIKE` search is simple and fast enough for thousands of files. Postgres full-text search is the upgrade.
- **Timetable.** Let students share a section's timetable so a class can be copied instead of typed in by everyone.
