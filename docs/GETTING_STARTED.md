# CODR: getting started (run it, check it, try the demo)

CODR is a project and task management system for small software agencies (up to 15 people per company), inspired by Jira. This guide takes a fresh checkout to a running system on a Windows computer. What is built, and what is not, is in [`PROJECT_STATUS.md`](PROJECT_STATUS.md).

## 1. What you need
- **Node.js 22.12 or newer** and npm (both apps declare `"node": ">=22.12.0"`).
- **Docker Desktop** (only for the PostgreSQL database).
- PowerShell or Git Bash. The commands below are the same in both.

## 2. Run the system (once per computer)
The API and the web app are two separate apps. Open two terminals.

**Terminal 1: the API and its database** (`apps/api`), as in [`apps/api/README.md`](../apps/api/README.md):
```
npm install --ignore-scripts
npm run db:init-env      # creates apps/api/.env with random database passwords (never printed, never committed)
npm run db:up            # PostgreSQL in Docker, on 127.0.0.1 only
npm run db:migrate       # builds the tables
npm run db:generate      # generates the Prisma client
npm run admin:create -- --email you@example.com --name "Your Name"
                         # asks for YOUR password (hidden, typed twice): the first platform administrator
npm run dev              # the API on http://127.0.0.1:3001
```
**Terminal 2: the web app** (`apps/web`):
```
npm install
npm run dev              # http://localhost:5173
```
- `http://localhost:5173/` is the public landing page; the application is on the same address: `/giris` (sign-in for everybody), `/panel` (a company's workspace), `/platform` (the platform administrator).
- The web app calls the API at `/api/...` on its own address and Vite forwards it to `127.0.0.1:3001` (change it with `API_PROXY_TARGET`). The API accepts a state-changing request (POST, PATCH, DELETE) only when its `Origin` is the API's `APP_ORIGIN` (default `http://localhost:5173`), so keep the web app on that address.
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
npm run typecheck && npm run lint
npm run test:run          # unit tests, no database
# apps/web
npm run typecheck && npm run lint
npm run test:run          # unit tests
npm run build             # production build (tsc + vite build)
```
Last result recorded for these (2026-11-26): API 31 files / 917 tests, web 53 files / 1074 tests, all passing; `tsc` and ESLint clean; build succeeds.

With a database (`*.db.test.ts`, 34 files): **do not use `npm run test:db`**: its `.env` points at the real database and it now refuses to run. A database test may only run against a throw-away database that you approve by name, through the guarded invocation described in [`apps/api/README.md`](../apps/api/README.md) (section «Database tests»). The list of runs to approve is in [`reports/CODR_FINALIZATION_MASTER_PLAN.md`](reports/CODR_FINALIZATION_MASTER_PLAN.md) §6. Run A (31 of the 34 files, 796 tests) passed on 2026-11-26 against a throw-away `codr_test` that the test set-up rebuilt from the migrations and removed afterwards. The two migration trials and the review-link API test (3 files) have **not** been run, and this does not verify the web app against a real API or a production set-up.

## 5. Put it on a server (notes, not a full deployment guide)
- Serve the landing page at `/` and the built web app (`apps/web/dist`) on **one origin** behind a reverse proxy that forwards `/api/` to the API. Use `https` and set `APP_ORIGIN` to that address.
- If the API sits behind a proxy, read the comment above `TRUST_PROXY` in `apps/api/.env.example`: the setting decides which client address the rate limits and the sign-in lock-out see, and it is only safe in the two conditions written there.
- Bind the API to a private interface (`HOST`), keep PostgreSQL private, and give the API the limited `codr_app` role; creating platform administrators needs the admin role and is done on the server with `npm run admin:create`.
- E-mail is a stub (decision D-14). A real mail provider must be added before real use.

## 6. If something does not start
- `Cannot reach PostgreSQL`: start Docker Desktop, then `npm run db:up`.
- The API refuses to start with a configuration error: it names the variable and the rule (never the value). Fix `apps/api/.env`.
- Sign-in works in the API but the browser shows an error: check that the web app runs on `APP_ORIGIN`.
