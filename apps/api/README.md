# CODR API

Node + TypeScript + Fastify + PostgreSQL + Prisma. Decisions: `docs/decisions.md`; what is built: `docs/PROJECT_STATUS.md`; how to run everything from a clone: `docs/GETTING_STARTED.md`.

## Run it on your computer (Windows, once)

1. Start **Docker Desktop**.
2. In `apps/api`:
   ```
   npm ci --ignore-scripts    # exactly what package-lock.json lists; needs Node ^22.22.2 or ^24.15.0 or >=26.0.0
   npm run db:init-env      # creates .env with random database passwords (never printed, never committed)
   npm run db:up            # starts PostgreSQL in Docker (127.0.0.1 only)
   npm run db:migrate       # builds the tables
   npm run db:generate      # generates the Prisma client (`npm run build` does the same for a production build; it needs no database and no credentials)
   npm run admin:create -- --email you@example.com --name "Your Name"
                            # asks for YOUR password, hidden, typed twice. This is the first platform administrator.
   npm run dev              # the API on http://127.0.0.1:3001
   ```
3. Locally, with no `RESEND_API_KEY`, every e-mail the system «sends» is written as a text file into `apps/api/.outbox/` and nothing leaves your computer. Open the file to read the activation / reset link. The files contain live links: never share the folder. In production the e-mails go through ONE provider (see `.env.example`): the Gmail API over HTTPS with OAuth2 (`MAIL_PROVIDER=gmail-api`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `MAIL_FROM`; `npm run mail:check` tests them) or Resend (`RESEND_API_KEY` and `MAIL_FROM`, the sender's domain verified first). With `MAIL_ENABLED=false` e-mail is off on purpose: nothing is sent and no mail setting is required. With e-mail enabled the server refuses to start in production without a provider.

## Checks

```
npm run db:generate       # first, once: the type check and the tests import the generated Prisma client (needs no database)
npm run typecheck && npm run lint
npm run test:run       # unit tests (no database needed)
npm run test:db        # DO NOT use as is since RC-1.0: it loads .env (which points at `codr`) and now fails closed. See «Database tests» below
```

## Database tests (RC-1.0: guarded, owner-approved runs only)

Every database test set-up starts with a **target guard** (`src/test/dbTargetGuard.ts`, tried without a database in `dbTargetGuard.test.ts`). It fails **before any connection** unless the run was approved for exactly the throw-away databases it will create, so a database test can never reach `codr`, `codr_demo` or `codr_w2`. `.env` points at `codr`, so `npm run test:db` (which loads it) now **fails closed**: do not use it. Unit tests (`npm run test:run`) need no database and no approval.

An approved run (the owner names the databases and gives the passwords for THAT run; nothing is read from `.env`; no `--env-file`):

```
# PowerShell, from apps/api, Docker PostgreSQL running (npm run db:up)
$env:CODR_DB_TEST_TARGET = 'codr_rc1_migration'   # exactly one database, approved for this run
$env:DATABASE_ADMIN_URL  = 'postgresql://codr_admin:<ADMIN_PASSWORD>@127.0.0.1:5432/postgres'
$env:DATABASE_URL        = 'postgresql://codr_app:<APP_PASSWORD>@127.0.0.1:5432/postgres'
node node_modules/vitest/vitest.mjs run --config vitest.db.config.ts src/db/reviewLinkMigration.db.test.ts
```

This example shows the format for a single database. It does not approve `codr_rc1_migration`, `codr_test`, `codr_ua3_migration`, or any other database. Each throw-away database needs its own explicit approval from the owner, given separately, before any test is run on it.

- `CODR_DB_TEST_TARGET` = the throw-away databases approved for the run, comma separated: `codr_test` (the main suite, rebuilt from the migrations), `codr_ua3_migration` (UA-3 migration trial), `codr_rc1_migration` (RC-1 migration trial). A test that would create a database that is not named makes the run fail on purpose.
- Both URLs must point at the **maintenance** database `postgres` (never at a real database or at `codr_test`), on `127.0.0.1`, `localhost` or `::1`, port `5432`, with no query string. The test database name is put in by the set-up.
- Only one trial: name only its database and select its file, e.g. `CODR_DB_TEST_TARGET=codr_rc1_migration` with `src/db/reviewLinkMigration.db.test.ts` (the main suite is then not built).
- `prisma migrate deploy` inside the set-up inherits only the operating system's variables and the one admin URL (an allow-list), never `DATABASE_URL`.
- Two connections, two variables (RC-1 review F2/F3). `TEST_MAINTENANCE_URL` is an **internal hand-off**: you never set it, the set-up does, copying the approved `DATABASE_ADMIN_URL` (on `postgres`) into it. A migration trial connects with that variable only (never with `DATABASE_URL`, `DATABASE_ADMIN_URL` or `.env` itself) and refuses if it is missing, invalid or different from the approved URL: a refusal, never a fallback. «Separate» means a separate channel, not a separate credential. `TEST_DATABASE_ADMIN_URL` / `TEST_DATABASE_URL` (the admin and application roles ON `codr_test`) exist only when `codr_test` was built, and a value left over in the shell is deleted, so a trial-only run can never point an ordinary database test at `postgres`. Every `CREATE` / `DROP DATABASE` is preceded by a check that the connection really is on `postgres` and that the name is an approved throw-away one.
- The RC-1 trial **creates `codr_rc1_migration` only if it does not exist and drops only the database this run created** (owner's rule, 2026-11-21). If a database of that name is already there, the run stops at once: it does not connect to it, change it or drop it. What it creates carries a comment `RC-1 migration trial, created by run <id> at <time>` and its oid is remembered; before the `DROP` the oid and the comment are read again and must match, otherwise nothing is dropped and the run fails loudly. The run prints `RC-1 trial [run <id>]: …` lines saying whether it created, dropped or left the database. (The UA-3 trial, `emailMigration.db.test.ts`, still uses the older `DROP DATABASE IF EXISTS` pattern; it is not part of the RC-1 run.)
- `reviewLink.shadowing.db.test.ts` grants `TEMPORARY` on `codr_test` to `codr_app` for its own duration only (the real database and `codr_test` take it away from PUBLIC, so as set up `codr_app` cannot create temporary objects at all) and revokes it in `afterAll`.

### Cleaning a leftover trial database

If a run is interrupted, or fails before its clean-up, `codr_rc1_migration` may remain. The next run will refuse to start (it never drops a database it did not create), which is the intended behaviour. To check, touching nothing else (the owner runs this; it only reads, and connects to the maintenance database `postgres` only; container name from `docker compose ps`, normally `codr-api-db-1`):

```
# is it there, and who made it? (names, oid and comment only; read-only)
docker exec codr-api-db-1 psql -U codr_admin -d postgres -Atc "select datname, oid, shobj_description(oid,'pg_database') from pg_database where datname = 'codr_rc1_migration'"
```

Only a database whose comment starts with `RC-1 migration trial, created by run` can be a leftover of this trial.

The trial distinguishes two cases. First, it deletes the database created by the current run, but only after checking that its name, OID, and comment match the values recorded when it was created.

Second, an earlier run may have been interrupted and left its database behind. No later run or script deletes that leftover. Deleting it requires the owner's explicit approval. Before approving, the owner must compare its name, OID, and comment with the output of the original run (`RC-1 trial [run <id>]: created ... has oid ...`).

This page intentionally provides no deletion command. If the comment does not match the marker above, do not delete the database.

### The RC-2 review-link API test: a database of its own for each run

`src/delivery/reviewLink.api.db.test.ts` (the team routes of the client review links, over real HTTP on real PostgreSQL) does **not** use `codr_test` or `dbGlobalSetup.ts`, and **`npm run test:db` does not pick it up**: `vitest.db.config.ts` excludes it. It runs alone, through its own configuration `vitest.rc2.config.ts` (one test file, `envDir: false`, its own set-up `src/test/dbRunSetup.ts`, tried without a database in `dbRunSetup.test.ts` and `vitestConfigs.test.ts`), on a throw-away database whose name is new for every run: `codr_rc2_run_<32 hex digits>` (45 characters, e.g. `codr_rc2_run_a1b2c3d4e5f60718293a4b5c6d7e8f90`).

- **Approval.** `CODR_DB_TEST_TARGET` must be exactly that one name. A list, any other pattern, or one of `codr`, `codr_demo`, `codr_w2`, `codr_rc1_migration`, `codr_test` makes the run fail **before any connection exists**. `DATABASE_ADMIN_URL` / `DATABASE_URL` are checked by the same `checkUrl` as the other guarded runs (local host, port 5432, no query string, database `postgres`).
- **Create-only.** The set-up first checks `pg_database`: a database of that name that is already there stops the run (it is not connected to, changed or dropped). Otherwise it issues one plain `CREATE DATABASE` (no `IF NOT EXISTS`), reads the new database's oid, and writes a marker as its comment: `CODR RC-2 throw-away run database <name> | run <nonce> | created <time>`. It then applies the migrations with `prisma migrate deploy`, run from the API's own folder, whose environment is an allow-list holding that one database address (never `DATABASE_URL`, never `.env`), and exports `TEST_DATABASE_ADMIN_URL` / `TEST_DATABASE_URL` for that database only. Right after the approval the set-up **deletes `DATABASE_URL` and `DATABASE_ADMIN_URL`** (the addresses of the maintenance database, with the admin password in one of them) from the process environment, because the test workers inherit it: they see only the run database's addresses and its name. Errors that leave the set-up are cleaned of any address or password.
- **Drop-own.** The only `DROP DATABASE` (`... WITH (FORCE)`, never `IF EXISTS`) is preceded by one read of the name, oid and comment, and all three must equal what this run created; no other step of the program sits between the read and the `DROP`. PostgreSQL has no conditional `DROP DATABASE`, so the read and the `DROP` are two statements, not one atomic check: what covers the instant between them is that the name is a random 128-bit one that only this run knows. A difference, or a database that is not there, drops nothing and fails loudly. A failure **after** the `CREATE` (a migration error, for example) runs the same checked clean-up before the error reaches the caller. Creation and clean-up take turns, so a clean-up can never overlap a build.
- **The test file checks where it is.** Before its first test it asserts that both its connections report `current_database()` equal to `CODR_DB_TEST_TARGET` (the run pattern) and that the application connection is `codr_app`. It reads only `TEST_DATABASE_ADMIN_URL`, `TEST_DATABASE_URL` and `CODR_DB_TEST_TARGET`, and contains no `CREATE`/`DROP DATABASE`.
- **How a run is started.** The owner runs `rc2-run.ps1` (kept outside the repository; no npm script starts this test, on purpose). It makes the unique name, checks that `vitest.rc2.config.ts` still has exactly the three lines it expects (the one `include`, the `dbRunSetup.ts` `globalSetup`, `envDir: false`, no wildcard, no main-suite set-up), shows the name, asks for `RUN` (exactly those three capital letters; anything else, `run` included, cancels), and then runs, from `apps/api`:

  ```
  node node_modules/vitest/vitest.mjs run --config vitest.rc2.config.ts src/delivery/reviewLink.api.db.test.ts
  ```

  with `CODR_DB_TEST_TARGET`, `DATABASE_ADMIN_URL` and `DATABASE_URL` set for that process only (restored afterwards). Typed by hand without them, the same command refuses before any connection. The script writes and deletes nothing on disk, and never uses `--env-file`.

If a run is killed before its clean-up, `codr_rc2_run_<id>` may remain. It is harmless (the next run uses another name), and no run or script ever removes it: deleting it is a manual decision only, made by the owner under the rules below. To list such leftovers, read-only (the owner runs this; it touches only the maintenance database):

```
# list leftovers: names, oid and comment only (read-only; the owner runs this; it touches only the maintenance database)
docker exec codr-api-db-1 psql -U codr_admin -d postgres -Atc "select datname, oid, shobj_description(oid,'pg_database') from pg_database where datname like 'codr\_rc2\_run\_%'"
```

Only a database whose comment starts with `CODR RC-2 throw-away run database <that same name>` can be a leftover of an RC-2 run.

No later run or script deletes a leftover database. Deletion requires the owner's explicit approval. Before approving, the owner must compare the database name, OID, and comment with the output of the same run that created it: the `Database of THIS run` line and the OID and comment recorded by the setup.

If any value does not match, do not delete the database. This page intentionally provides no deletion command.

A database with a non-empty comment that does not match the marker belongs to somebody else and must never be deleted.

A database with no comment cannot be identified as ours from the database itself. The missing comment does not prove ownership. Treat it as ours only if its exact name matches the name printed on the `Database of THIS run` line by `rc2-run.ps1` during that same run.

Even if the name matches, deletion requires the owner's explicit approval for that exact database. If ownership cannot be established, leave the database untouched.

## What the API offers

| Who | Endpoint |
|---|---|
| everyone | `GET /health` |
| anyone with an account (UA-1) | `POST /auth/sign-in` — ONE door for Owner, PM, Developer and platform administrator: body `{ email, password }` only; the server finds the account kind and answers the usual «who you are» plus `space` (`company` \| `platform`). Same cookie and session as the doors below; the same e-mail in both tables never signs anybody in by guesswork (see `src/auth/service.ts`). The two older doors below stay until the web app has moved to this one. |
| a member | `POST /auth/login` · `GET /auth/session` · `POST /auth/logout` · `POST /auth/change-password` |
| a platform administrator | `POST /platform/auth/login` (same session / logout / change-password routes) |
| a person with a link | `GET /auth/invitation?token=` · `POST /auth/activate` · `POST /auth/password-reset/confirm` |
| anyone who forgot their password | `POST /auth/password-reset/request` · `POST /platform/auth/password-reset/request` (always answers 202) |
| a platform administrator | `GET /platform/overview` · `GET/POST /platform/companies` · `GET/PATCH /platform/companies/:id` · `POST /platform/companies/:id/status` · `POST /platform/companies/:id/resend-invitation` · `GET /platform/audit` (only the actions listed in `PLATFORM_AUDIT_ACTIONS`, `src/platform/companies.ts`: companies, the accounts of their people, invitations and sign-ins; what happens inside a company's work is never listed, and an `action` filter outside that list answers an empty page) |
| a company Owner/Admin or PM (a developer gets 403, D-44) | `GET /members` (the people of their own company + seats used / cap) |
| a company Owner/Admin | `POST /members` (invite a PM or developer; 15-seat ceiling enforced by the database) · `POST /members/:id/resend-invitation` · `POST /members/:id/disable` · `POST /members/:id/enable` |
| a company Owner/Admin or PM | `GET /clients` · `POST /clients` · `PATCH /clients/:id` (the agency's customers: internal records, never accounts) · `POST /projects` (a PM becomes the manager of what they create; only the Owner/Admin names another manager) |
| any member of a company | `GET /projects?status=open\|draft\|active\|archived\|all` · `GET /projects/:id` — only the projects they may see: the Owner/Admin all, a PM those they manage or belong to, a developer those they belong to; any other project is «not found» (404) |
| the Owner/Admin or the project's manager | `PATCH /projects/:id` · `POST /projects/:id/archive` · `POST /projects/:id/reopen` · `POST /projects/:id/members` · `DELETE /projects/:id/members/:userId` (nothing is ever deleted: projects are archived) |
| a company Owner/Admin or PM | `GET /blueprints` · `GET /blueprints/:key` — the fixed catalogue of ready-made templates (website, e-commerce, dashboard) with a full preview; the same for every company, in the company's language (Arabic gets English until reviewed) |
| any member who may see the project | `GET /projects/:id/plan` — the project's modules and tasks |
| a company Owner/Admin or PM | `GET /modules` — the fixed catalogue of SINGLE modules (the 13 modules of the three templates + 6 more), each with its tasks |
| the project's manager or the Owner/Admin (draft projects only) | `POST /projects/:id/modules` `{ catalogueKey }` or `{ name, description? }` · `PATCH /projects/:id/modules/:moduleId` · `POST …/modules/:moduleId/move` `{ direction }` · `DELETE …/modules/:moduleId` · `POST …/modules/:moduleId/tasks` · `PATCH /projects/:id/tasks/:taskId` (title, description, priority, area, criteria, **assigneeId** = who the task is given to, by hand, a member of the project team) · `POST …/tasks/:taskId/move` · `DELETE …/tasks/:taskId` · `PUT …/tasks/:taskId/dependencies` `{ dependsOn }` (same project, no loops, at most 10). Every call answers with the whole plan; one transaction with a project row lock; audited. A published or archived plan answers `plan_locked` / `archived`. |
| the project's manager or the Owner/Admin | `GET /projects/:id/publish-check` (what is still missing) · `POST /projects/:id/publish` — only a complete plan (a module, a task in every module, acceptance criteria and an assignee on every task): the project becomes active, a numbered immutable version is stored, the plan is locked |
| any member who may see the project | `GET /projects/:id/tasks` — the BOARD of a published plan: every task with status, module, assignee, what it waits for and `moves` (what THIS person may do with it right now); `state`: `not_published` (no tasks yet) · `open` · `closed` (archived: view only) |
| the task's assignee, or the project's manager / the Owner/Admin | `POST /projects/:id/tasks/:taskId/status` `{ to, reason? }` — only five moves exist: `todo ⇄ in_progress`, `in_progress → in_review` (the ASSIGNEE only), `in_review → done` (manager/Owner only, records who and when), `in_review → in_progress` (manager/Owner only, a `reason` is REQUIRED). A task cannot start while what it depends on is not done; nothing moves unless the project is active. One transaction, the task row locked, compare-and-set, audited as `task.status_changed`; answers with the whole board |
| anybody who sees the project (D-17) | `GET /projects/:id/tasks/:taskId` — the task in full: facts, dependencies, the immutable timeline (moves with their reason, comments, files added/removed) and what THIS person may do · `POST …/comments` `{ body }` (≤ 2000 chars; only while the project is active) · `GET …/attachments/:fileId` (always `Content-Disposition: attachment`, `nosniff`, CSP `sandbox`) |
| the assignee, or the project's manager / the Owner/Admin | `POST …/attachments` — RAW bytes (`application/octet-stream`), name in `X-File-Name` (URL-encoded); ≤ 5 MB, ≤ 10 per task; png/jpg/gif/webp/pdf/txt/md/csv/json only, content verified by magic bytes; stored in the database · `DELETE …/attachments/:fileId` (uploader or manager) |
| every member | `GET /my/tasks` — the tasks given to me in ACTIVE projects (D-35) |
| every member | `GET /overview` — the numbers of the overview, counted in the database over the ACTIVE projects this person sees: tasks by status, done ÷ total (`null` when there is no task, never a made-up 0 %), the four technical areas, tasks waiting for review (+ the oldest), overdue projects (due date passed with unfinished tasks) and «mine»; plus `health` (every active project with its own done ÷ total, least finished first, ≤ 8) and `activity` (the latest 8 moves/comments/files) for the dashboards (D-38, D-39), and `week` (tasks approved in the last 7 days against the 7 days before: a real count, D-41) |
| every member | `GET /overview/approvals?period=day\|week\|month` — tasks APPROVED in the window, counted per bucket (24 hourly, 7 daily or 30 daily buckets, oldest first, empty ones as 0), in the same scope as `GET /overview` (D-17). Answers `{ period, total, buckets: [{ at, approved }] }`; at most 10 000 approvals are counted per window; an unknown `period` is `400 validation_failed` |
| Owner/Admin and PM (`review.queue`; a developer gets 403) | `GET /review-queue` — tasks waiting in review, oldest first: Owner all active projects, PM only the ones they manage (D-36) |
| the project's manager or the Owner/Admin | `POST /projects/:id/blueprint` `{ blueprintKey }` — COPIES a template into the plan; only a DRAFT project with an EMPTY plan (`plan_not_empty` / `plan_locked` / `archived`), one transaction with a row lock, audited; the template never changes |

Rules every client must follow:

- Requests that change data must send the header `Origin: <the web app's address>` (the browser does this by itself) and, once signed in, `X-CSRF-Token` (returned by login / `GET /auth/session`).
- The session is an `HttpOnly` cookie: the page cannot read it, so send requests with `credentials: 'include'`.
- E-mail links look like `<web app>/activate#token=…` and `<web app>/reset-password#token=…`: the page must read the token from the part after `#`, send it in a POST body, and remove it from the address bar.
- Errors always look like `{ "error": { "code": "…", "message": "…", "fields"?: [{ "field": "…", "code": "…" }] } }`; the field codes are the same ones the web app already translates (`required`, `invalid_email`, `seat_cap_range`, `date_order`, `invalid_date`, `email_unavailable` — ONE answer for every clash of an e-mail address, which never says who holds it —, …).

## Request logs

The log line of a request says the method, the path, the host, the caller's address, the request id, the status and the timing. In the query string only `status`, `period`, `limit`, `before`, `action` and `companyId` keep their value; every other value (a link token, a password, whatever a client adds) is written as `[redacted]`, a bare word or an oddly named parameter is hidden whole, and a `#fragment` is never logged (`src/http/logging.ts`, tried without a database in `logging.test.ts`). Headers, cookies and bodies are never copied into the log line.

The path is logged as it is, so no route may carry a secret in its path or its query: the review-link token is planned to travel in a header or the body (`docs/CLIENT_REVIEW_PLAN.md`, RC-5). Fastify's default 404 handler writes the raw URL into the log itself, which no serializer can reach, so `app.ts` replaces it (`setNotFoundHandler`) and `app.test.ts` guards that.
