# CODR: project status (what is built, what is not, how it was checked)

Written 2026-11-26 from the code and from tests that were actually run. How to run the system: [`GETTING_STARTED.md`](GETTING_STARTED.md). The full closing record: [`reports/CODR_FINALIZATION_MASTER_PLAN.md`](reports/CODR_FINALIZATION_MASTER_PLAN.md).

## 1. The product in one paragraph
A multi-tenant project and task management system for small software agencies (up to 15 people per company). The platform administrator (outside every company) manages companies and their subscriptions (dates and status are tracked by hand: there is no payment processing). Inside a company there are an Owner/Admin, project managers and developers. An external client has no account. No AI/LLM is used anywhere in the product.

## 2. Built, and covered by tests that run without a database
| Area | What exists |
|---|---|
| Sign-in and roles | ONE sign-in door for every role (`POST /auth/sign-in`); Argon2id passwords with one length rule; server-side sessions (hashed token, idle and absolute expiry); CSRF and Origin checks; rate limit and sign-in lock-out; backend-enforced permissions per role |
| Multi-tenant isolation | Every company's rows are isolated by row-level security in PostgreSQL; the platform administrator sees companies, never what is inside them |
| Platform | Companies (create with the owner invited, edit, freeze, expire, re-activate), seat cap of 15, closed audit-log view, `admin:create` command |
| Members | Invite, resend, disable, enable within the seat cap; developers do not see the people list |
| Projects and plans | Clients, projects, project team, Blueprint catalogue and cloning, plan editor (modules, tasks, dependencies), publish and lock |
| Tasks | Status workflow with manager approval and no self-approval, Kanban board, task page (timeline, comments, files), «my tasks», review queue |
| Dashboards | Role dashboards from real counts, approvals trend per day, week and month |
| Delivery readiness | A requirement checklist per project; readiness is computed from real tasks and requirements, with no manual override |
| Releases | Draft, publish as a frozen numbered snapshot (v1.N), the release passport (on screen, print, save as PDF through the browser) |
| Review links (team side) | Create, list and revoke the link of a published release (256-bit token, only its hash stored, shown once) |
| Interface | Turkish, English and Arabic (right-to-left); the English and Arabic texts are machine drafts that no native speaker has reviewed (decision D-09) |
| Safety nets | Request logs never hold a query-string value or a token; every database test refuses to touch `codr`, `codr_demo` or `codr_w2` |

## 3. NOT implemented
These are part of the product vision (see the roadmap, phase P5) but **do not exist in the code**. They must not be presented as delivered:
- **Project Vault** (the institutional memory: requirements log, decisions, passports and approvals as a read-only archive view). Nothing exists in the API, the database or the web app.
- **Change Requests** (in-scope and out-of-scope requests, their estimates, client decision, linked tasks, the next release). Nothing exists.
- **The client's review screens** and the routes the client uses to open and decide on a link (the external review page, the decision panel, the expired/revoked/decided states). The database layer (the table, its rules and the two public SQL functions) and the team-side API are written; there is **no** client page and **no** public route.
- The team-side screens that manage review links, and the project archive pages of the Vault.
- A real mail provider (e-mail is written to a folder), and a server-generated PDF.

Partly built: when a person who created review links is disabled or leaves a team, their open links should be revoked. The function exists (`revokeOpenLinksCreatedBy`) but nothing calls it yet. It has no live effect today because no public route can use a link.

## 4. Checked, and not checked
| Check | Result |
|---|---|
| API: `tsc`, ESLint | clean |
| API: unit tests (no database) | 31 files, 917 tests passed (1 skipped: a Windows-only file-permission test) |
| API: every commit built on its own | seven commits checked one by one: `tsc`, ESLint and the unit tests pass on each |
| Web: `tsc`, ESLint | clean |
| Web: unit tests | 53 files, 1074 tests passed |
| Web: production build | succeeds (one 654 kB bundle; code splitting not done) |
| Public pages in a real browser (Chrome, TR/EN/AR) | 39 scenarios passed (checked on 2026-11-25) |
| Database tests, run A (31 of the 34 `*.db.test.ts` files) | **796 tests passed, 0 failed, 0 skipped** on 2026-11-26. The first run had 795 passed and 1 failed (a wrong assertion in one test, corrected); the second run passed all. They ran against the throw-away database `codr_test`, rebuilt from the migrations by the test set-up and removed by the test harness afterwards. This covers the migrations applied to an empty database, row-level security, the triggers and the SQL functions **in that test environment only** |
| **Database tests NOT run** (3 of the 34 files) | The UA-3 e-mail migration trial, the RC-1 review-links migration trial and the review-link API test. Also not verified: the web app against a real API, a signed-in browser pass, and any server or production set-up |
| **Signed-in pages in a real browser** | **NOT checked** (they need the API and a database) |
| Web against the real API | Contract compared statically (68 calls, none without a route); not run together |
| Landing page browser suites | updated for the login page change, **not re-run** |

## 5. Known issues and open decisions
- The closed audit list is enforced by the application only: the database policy would let the platform role read every audit row (only `listAudit` reads it today).
- The two old sign-in doors (`/auth/login`, `/platform/auth/login`) still exist beside the unified one; the web app does not use them.
- `TRUST_PROXY` must be set correctly behind a proxy (see `apps/api/.env.example`).
- The audit list contains one action nothing writes (`deny`); the web app lists the same one.
- A browser-only demo store remains in `apps/web/src/api/demo` and is not used by the application.
- Open owner decisions: D-09 (language review), whether to remove the old sign-in doors, whether the Vault, Change Requests and the client review screens are built later.
