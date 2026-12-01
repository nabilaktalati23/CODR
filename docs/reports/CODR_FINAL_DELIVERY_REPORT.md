# CODR: final delivery report (demo version)

Date: 2026-12-01. This report is short on purpose: it covers only what changed since `CODR_FINAL_COMPLETION_REPORT.md`, which stays the record of the first release. Nothing here is committed yet.

## 1. Verdict

**The demo version is ready to present**, with one condition: it must be started the documented way (section 5), on the default ports, with the browser at `http://localhost:5173`. Sign-in, the session, navigation and the main work flow were exercised for real, in a browser and over HTTP, against a real database. It is **not** production ready (section 7).

## 2. What was fixed

| Problem | Cause (proved) | Fix |
|---|---|---|
| `403 bad_origin` on sign-in | The API accepts a state-changing request only when its `Origin` is exactly `APP_ORIGIN` (default `http://localhost:5173`), which is correct. A browser at any other origin is refused: `127.0.0.1`, another port, or no `Origin` header. The likely real cause is **Vite moving silently to port 5174 when 5173 is taken** (it printed "Port 5173 is in use, trying another one" and every sign-in through 5174 got 403). Vite also listens on `::1` only here, so the app must be opened as `localhost` | `apps/web/vite.config.ts`: `strictPort: true` (a busy port now stops the server with `Port 5173 is already in use`, tested: exit 1, nothing on 5174). `apps/api/src/auth/plugin.ts`: a server-side warning `origin refused` with the origin that arrived and the one configured (the answer to the client is unchanged). `apps/api/.env.example` and `docs/GETTING_STARTED.md` say what `APP_ORIGIN` must be. **The Origin protection was not weakened**: still one exact origin, no CORS, no allow-list |
| `500` on the sign-in doors | The earlier 500s came from the **database being unreachable on purpose** in the isolated test (`Can't reach database server`); with a real database no request of the whole scenario returned 500 and the API log has no warning or error entry | None needed in the code. Open point: a database outage is a 500, not a 503 (section 6) |
| Node range | `>=22.12.0` was lower than the locked tools need | `engines.node` is now `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0` in both apps (4 JSON lines, no package changed) |
| Instructions | Wrong Node range, missing `db:generate`, stale numbers, dead links | `README.md`, `docs/GETTING_STARTED.md`, `apps/api/README.md`, `docs/PROJECT_STATUS.md` |

## 3. The isolated environment (nothing existing was touched)

A new Docker container `codr-delivery-pg` (PostgreSQL 17, port `127.0.0.1:55432`, its own volume `codr-delivery-pgdata`) with a new database `codr_delivery`; random passwords kept in a local file outside the repository. The migrations were applied and one platform administrator was created **on that database only** (the connection string was checked before each command). The databases `codr`, `codr_demo` and `codr_w2` and the container `codr-api-db-1` were not used: its status and start time are identical before and after. Demo accounts and passwords are in a local file (`DEMO_ACCOUNTS.txt` in the delivery folder), never in Git.

## 4. Tests and results

| Test | Result |
|---|---|
| Real sign-in through the web app's proxy: platform administrator, **Owner**, **Developer** | 200 each, with cookie, CSRF token and role; the wrong password gives 401; sign-out gives 204 and the session then gives 401 |
| Company creation, activation link from the mail outbox, activation of Owner and Developer | 201 and 200; the link carries a 43-character token |
| Authorization | The developer is refused (403) for inviting people, for the platform area and for approving a task |
| Work flow: project, member, module, task with acceptance criteria and assignee, publish, move to in progress and to in review, approve | All 200 or 201; the overview shows 1 of 1 task done, 100 percent; the review queue showed the task before approval |
| Origin protection (4 attempts: `127.0.0.1`, port 5174, no `Origin`, foreign origin) | 403 `bad_origin` each, and each is now logged with the origin that arrived and the one expected |
| **In a real browser** (headless Edge): the sign-in form, sign-in as Owner (lands on `/panel`) and as Developer (lands on `/panel/gorevlerim`), the pages of the menu (6 for the Owner, 4 for the Developer), reload | Every page opened with no failed `/api` call and no console error after sign-in; the session survived the reload; the owner-only pages are absent from the developer's menu. A screenshot of the Owner's overview was checked |
| Affected checks after the code change: API `tsc` (0), ESLint of `plugin.ts` (0 problems), API unit tests (35 files, 1,205 passed, 1 skipped), web `tsc` for `vite.config.ts` (0), ESLint of `vite.config.ts` (0), `git diff --check` (0) | All pass. The earlier full results are not repeated |

## 5. How to run the demo

**Requirements:** Git (access to the private repository), Docker Desktop, Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`, free ports 5173, 3001 and 55432. The full steps from a clone are in `docs/GETTING_STARTED.md` (section 2).

**This machine, in one command** (helper scripts outside the repository, in the delivery folder of the system temporary directory): run `start-demo.ps1` in PowerShell. It starts the database container, the API on `127.0.0.1:3001` and the web app on `http://localhost:5173`, then open **`http://localhost:5173/giris`**. The accounts are in `DEMO_ACCOUNTS.txt` next to it: the Owner (a company), the Developer, and the platform administrator (who creates companies). Stop with `stop-demo.ps1`; `docker stop codr-delivery-pg` stops the database (the data stays in the volume).

**Suggested demo path:** platform administrator creates a company (the activation link is a text file in the `outbox` folder) → Owner signs in, invites a developer and creates a project → the developer moves the task to review → the Owner approves it and watches the overview change.

## 6. What is not finished

- **A database outage is a 500**, not a 503, and there is no readiness route; the answer shows no detail.
- The two older sign-in doors (`/auth/login`, `/platform/auth/login`) still exist beside the unified one.
- A comment in `apps/web/src/api/members.ts` says everybody may read the member list; the API (correctly, by design) refuses developers. The comment is stale.
- Before sign-in the page asks for a session once and gets 401; the browser logs that as a console error. It is expected.
- Not exercised in this pass: releases and the delivery centre beyond opening it, clients, review links, languages EN and AR in the browser, a mail provider (e-mail is a text file), Cloudflare Pages.
- The demo runs from a clean clone in a temporary folder. The fixes of this pass are in the working tree of the repository, **not committed**; until they are committed and pushed, GitHub still has the version without them.
- 63 files stay untracked; the recommendation is in section 8.

## 7. What stops it from being production ready

No Project Vault, Change Requests or client review screens; no deployment guide, CI, backups or monitoring; e-mail is a stub (no verified sender domain, nothing reached a real mailbox); three high advisories in the Prisma command-line tool without a clean fix and nine moderate ones in development tools; unreviewed English and Arabic texts; no third-party security review; no LICENSE; nothing was run on Linux or macOS.

## 8. Untracked files (63): recommendation

| Recommendation | Files |
|---|---|
| **Add** (1): needed | `docs/RELEASE_PLAN.md`: cited by `apps/api/prisma/schema.prisma` and by the first line of the `releases` migration, which must not be edited |
| **Add** (23): previews | The 23 final landing screenshots (`l9e-final-1440-ar/tr` and the 21 mobile captures `l91…l9e-final-390-*`), about 0.9 MB |
| **Keep out** (39) | Working and historical documents, reports and plans, `CLAUDE.md`, `docs/CURRENT_TASK.md`, `docs/i18n-review.md` (stale), `status_report.md`, `FIRST_PROMPT.txt`, `prototypes/landing/tests/run-all.js` (cannot run from a clone) and the 14 early or defective screenshots |

The migration checksum is not affected: `docs/RELEASE_PLAN.md` is a separate file, and the migration files are byte-identical to the original (checked in the earlier pass).
