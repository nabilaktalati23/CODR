# CODR: getting started (run it, check it, try the demo)

CODR is a project and task management system for small software agencies (up to 15 people per company), inspired by Jira. This guide takes a fresh checkout to a running system on a Windows computer. What is built, and what is not, is in [`PROJECT_STATUS.md`](PROJECT_STATUS.md).

## 1. What you need
- **Git**, and access to the repository (it is private).
- **Node.js** and npm: version **22.22.2 or newer on the 22 line, or 24.15.0 or newer, or 26.0.0 or newer**. This is what both apps declare (`"node": "^22.22.2 || ^24.15.0 || >=26.0.0"`). The locked development tools refuse the other versions (22.12 to 22.21, 23.x, 24.0 to 24.14, 25.x). Check with `node --version`. The first release was checked on Node 26.10.0.
- **Docker Desktop**, only for the PostgreSQL database (`docker --version`).
- Three free ports: **5432** (the database, bound to `127.0.0.1` only), **3001** (the API) and **5173** (the web app). If another PostgreSQL already uses 5432, stop it first.
- PowerShell or Git Bash. The commands below are the same in both.

## 2. From a fresh clone to a running system (once per computer)
```
git clone https://github.com/nabilaktalati23/CODR.git
cd CODR
```
The API and the web app are two separate apps (there is no `package.json` at the root): each has its own `npm ci`. Open two terminals.

**Terminal 1: the API and its database** (`apps/api`), as in [`apps/api/README.md`](../apps/api/README.md):
```
cd apps/api
npm ci --ignore-scripts  # installs exactly what package-lock.json lists; no package script runs
npm run db:generate      # generates the Prisma client (no database needed); type check, lint and unit tests need it too
npm run db:init-env      # creates apps/api/.env with random database passwords (never printed, never committed)
npm run db:up            # PostgreSQL in Docker, on 127.0.0.1 only (Docker Desktop must be running)
npm run db:migrate       # builds the tables
npm run admin:create -- --email you@example.com --name "Your Name"
                         # asks for YOUR password (hidden, typed twice): the first platform administrator
npm run dev              # the API on http://127.0.0.1:3001
```
**Terminal 2: the web app** (`apps/web`):
```
cd apps/web
npm ci --ignore-scripts
npm run dev              # http://localhost:5173
```
**Check that both run:**
- `curl http://127.0.0.1:3001/health` answers `{"status":"ok"}`. It only says that the API process is up; it does not ask the database.
- `curl http://localhost:5173/api/health` answers the same: the web app forwards `/api/...` to the API.
- Open `http://localhost:5173/` (the public landing page), then `http://localhost:5173/giris` and sign in with the administrator you created. You land on `/platform`.
- Stop each program with `Ctrl+C`. `npm run db:down` stops and removes the database container but **keeps its data** (the Docker volume); never add `-v` to that Docker command, it deletes the data.

**Good to know:**
- The application's pages are `/giris` (sign-in for everybody), `/panel` (a company's workspace) and `/platform` (the platform administrator). In `npm run dev` the «Giriş Yap» buttons of the landing page open the prototype page `/login.html`, which signs nobody in: go to `/giris` directly. (The Pages build points those buttons to `/giris`.)
- Use `http://localhost:5173` in the browser, not `127.0.0.1:5173`. The API accepts a state-changing request (POST, PATCH, DELETE) only when its `Origin` is the API's `APP_ORIGIN` (default `http://localhost:5173`); any other address gets `403 bad_origin`.
- The web app calls the API at `/api/...` on its own address and Vite forwards it to `127.0.0.1:3001` (change it with `API_PROXY_TARGET`).
- The web app has **no** environment file. The API's `.env` is created by `db:init-env`, is ignored by Git, and must never be shared.

## 3. Try it: the demo is the product itself
There is **no pre-seeded demo data and no demo account shipped** (account credentials never go into Git). You build a demo company in a few minutes through the screens:
1. Sign in at `/giris` with the platform administrator you created. You land on `/platform`.
2. Create a company (name, owner name and e-mail, seat cap up to 15, subscription dates, language). The owner is **invited**.
3. No mail provider is configured: every e-mail the system «sends» is a text file in `apps/api/.outbox/`. Open the owner's file, follow the activation link, choose a password. (The folder holds live links: do not share it.)
4. As the company owner (`/panel`): invite a project manager and a developer (their links are also in `.outbox/`), add a client, create a project, pick a Blueprint (or build the plan by hand), publish the plan.
5. As the developer: move tasks (to do, in progress, review). As the project manager: approve or send back with a reason.
6. In the project's delivery centre: add the delivery requirements, tick them, then prepare a release draft and publish it (only the project's own manager can publish, and only when the project is ready). Open the release passport.
7. Switch the language (Turkish, English, Arabic; Arabic is right-to-left).

## 4. Check it
Without a database (safe, nothing is connected to):
```
# apps/api
npm run db:generate       # first, once: the type check and the unit tests import the generated Prisma client
npm run typecheck && npm run lint
npm run test:run          # unit tests, no database
# apps/web
npm run typecheck && npm run lint
npm run test:run          # unit tests
npm run build             # production build (tsc + vite build)
```
Last result, on a fresh clone of the pushed repository (2026-12-01, Node 26.10.0): API 35 files / 1,205 tests (1 skipped: a Windows-only file-permission test), web 56 files / 1,311 tests, all passing; `tsc` and ESLint clean; both builds succeed. Without `db:generate` the API's type check fails (222 errors) and 8 test files fail: run it first.

With a database (`*.db.test.ts`, 34 files): **do not use `npm run test:db`**: its `.env` points at the real database and it now refuses to run. A database test may only run against a throw-away database that you approve by name, through the guarded invocation described in [`apps/api/README.md`](../apps/api/README.md) (section «Database tests»), which also names the databases that may be approved. The guard accepts only port 5432 on `127.0.0.1`, `localhost` or `::1`: if your Docker database already owns `127.0.0.1:5432`, a second throw-away server has to publish `[::1]:5432`. All 34 files passed on 2026-11-30 against a brand-new throw-away server (33 files with 820 tests, plus the review-link API test with 56 tests), which the test set-up rebuilt from the migrations. This does not verify the web app against a real API or a production set-up.

## 5. Put it on a server (notes, not a full deployment guide)
- Serve the landing page at `/` and the built web app (`apps/web/dist`) on **one origin** behind a reverse proxy that forwards `/api/` to the API. Use `https` and set `APP_ORIGIN` to that address.
- If the API sits behind a proxy, read the comment above `TRUST_PROXY` in `apps/api/.env.example`: the setting decides which client address the rate limits and the sign-in lock-out see, and it is only safe in the two conditions written there.
- Bind the API to a private interface (`HOST`), keep PostgreSQL private, and give the API the limited `codr_app` role; creating platform administrators needs the admin role and is done on the server with `npm run admin:create`.
- E-mail is a stub (decision D-14). A real mail provider must be added before real use.
- **Cloudflare Pages:** in `apps/web`, `npm run build:pages` writes `dist-pages` (the landing page at `/`, the application, and an API proxy worker `_worker.js`). `CODR_APP_URL` (build time, default `/`, the same origin) decides where the landing page's sign-in buttons point. The worker reads `API_ORIGIN` (the API's address) and `PROXY_SHARED_SECRET` (a secret: only in the platform's secret settings and in the API's, never in Git; see `apps/api/.env.example`).

## 6. If something does not start
- `npm ci` prints `EBADENGINE`, or lint or the tests fail strangely: your Node.js is outside the range in section 1. Install a supported version.
- `Cannot find module '../generated/prisma/client.js'`, or many TypeScript errors in `apps/api`: run `npm run db:generate`.
- `npm run db:up` fails because the port is taken: another program uses 5432. Stop it, or stop the other PostgreSQL.
- The API refuses to start with a configuration error: it names the variable and the rule (never the value). Fix `apps/api/.env`. Without a `.env` it stops with `DATABASE_URL: ... undefined`: run `npm run db:init-env`.
- Sign-in answers `500 Something went wrong on our side`: the API's terminal says why. If it says it cannot reach the database server, start Docker Desktop and run `npm run db:up`. (`Cannot reach PostgreSQL` is the message of the database tests, not of the API.)
- Sign-in answers `403 bad_origin`: the browser's address is not `APP_ORIGIN`. Open the app at `http://localhost:5173` (not `127.0.0.1`, not another port); the API log line `origin refused` shows the origin that arrived and the one that is configured. If `npm run dev` stops with `Port 5173 is already in use`, another program owns that port: stop it (Vite does not move to another port on purpose, because every sign-in from another port would be refused).
- Sign-in works in the API but the browser shows an error: check that the web app runs on `APP_ORIGIN`.
