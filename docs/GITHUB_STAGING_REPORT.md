# CODR: GitHub staging report

> **Status note (written after the final audit).** This report records the staging audit made before the first commit, and its numbers (531 staged files, 69 untracked files, "not committed") describe that pre-commit state. Afterwards the owner authorized the remaining steps: the six held files (the four identity previews, `serve.js` and `dev/primitives.html`) were added together with `prototypes/README.md`, which identifies them as experimental previews and developer helpers; the `git diff --check` policy moved into `.gitattributes`; and the raw bidirectional characters in three files were replaced by `\u` escapes with identical values. The final state, with the commit hashes, the test results and the GitHub repository, is in `docs/reports/CODR_FINAL_COMPLETION_REPORT.md`.

| | |
|---|---|
| Date | 2026-11-30 (first version, then updated by the final audit pass) |
| Working copy | `CODR-github` (a clean copy prepared for the first upload; branch `main`) |
| Git state | **Staged, not committed, not pushed.** No commits, no remote, no stashes, no tags |
| Author of this report | Claude Code, working under the project owner's instructions |

This document records the review that preceded the first upload of CODR to GitHub, what was put into the Git index, what was left out and why, what was and was not verified, and what remains to be decided. It does not claim that CODR is production ready: it is not (see section 12 and `docs/PROJECT_STATUS.md`).

## 1. Executive summary

- CODR is a multi-tenant project and task management system for small software agencies. The API (Fastify, Prisma, PostgreSQL) and the web app (React, Vite) are implemented for the areas listed as built in `docs/PROJECT_STATUS.md`. **Project Vault, Change Requests and the client's review screens do not exist.**
- The working copy contains **599 files** (8.7 MB). Every one was inventoried, classified and scanned. **531 files (6.2 MB) are staged**, including this report. **69 files are deliberately not staged.** The final audit examined each of them one by one: none is necessary for the product or for a fresh clone, 34 are optional (the owner decides) and 35 are local, temporary, superseded or defective and stay out (section 5, Appendix A).
- **No real secret, key, token, password, private key, database dump, backup or `.env` file was found** in the files to be uploaded. The only environment file staged is `apps/api/.env.example`; its two secret-named settings are commented out and empty. The ignore rules were tested on 49 sensitive path patterns and all 49 are ignored.
- **TypeScript, ESLint, Vitest, the production build and all database tests were NOT run in this session.** No dependencies are installed (`node_modules` does not exist) and installing was not permitted. What was run instead is static: JSON validity, JavaScript and TypeScript syntax, import completeness and declared dependencies (section 7). Results recorded in earlier sessions are quoted separately and labelled as not re-run.
- `git diff --cached --check` reports 111 whitespace messages in 3 files. Before the final audit it reported 113 in 5 files; the audit removed the two that could be fixed (one extra blank line at the end of two web source files). The remaining 111 are Markdown hard line breaks in `README.md` and two Prisma migrations that must keep their raw bytes; they cannot be fixed without changing meaning or a checksum (section 7.1).
- The two lock files are consistent with their `package.json` files, and `README.md` contains no hidden or bidirectional control characters (section 7). One configuration finding needs a decision: the declared Node minimum (22.12.0) is lower than what the locked packages require (section 8, item 15).
- There are no blocking findings. There are decisions for the owner (section 8) and steps before the first commit (section 11).

## 2. Scope and method

**Reviewed:** all 599 files of the working copy, plus this report. "Reviewed" means the following. Every file was listed, sized, classified (section 3) and checked by automated pattern scans. Configuration files, the landing site, the ignore rules, the environment template, the Prisma schema header and the local-database tooling were read in full or in their relevant parts. Large generated or lock files were checked for registries, tokens and local paths instead of being read line by line.

**Classes used:**

| Class | Meaning | Files |
|---|---|---|
| 1 | Necessary for the product: source, runtime and build configuration, public landing | 352 |
| 2 | Necessary for development and testing: tests, test helpers, linters, local database tooling, rollbacks, the environment template | 147 |
| 3 | Useful documentation, including this report and the landing reference screenshots | 32 (31 + this report) |
| 4 | Local, temporary or superseded: **not uploaded** | 59 |
| 5 | Secrets or sensitive: forbidden | 0 present |
| 6 | Incomplete or needing an owner decision: **not staged** | 10 |

The class counts above are those of the first pass. The final audit re-sorted the 69 untracked files into necessary, optional and excluded (section 5, Appendix A).

**Safety rules followed:** no commit, push, reset, checkout or restore; no file deleted; no dependency installed; no database, migration, seed, rollback or Docker command run; no password, token or key printed or written. Free memory was 4.57 GB at the start. No project file content was modified in this session except for the whitespace fix of two files in the final audit (section 3.1); this report was created and then updated. The earlier, owner-approved edits to 12 files are described in section 6.

## 3. Files added to Git staging

- **531 files** are staged (530 reviewed files plus this report), 6.2 MB in the working tree.
- They were added with explicit path lists only. `git add -A` and `git add .` were never used.
- `.gitattributes` makes every text file LF in the repository (`* text=auto eol=lf`). 37 text files are CRLF in the working tree; 36 of them are stored as LF. The 15 files under `apps/api/prisma/migrations/` are stored **byte for byte** (`-text`), because Prisma checksums their raw bytes; one of them (`20261108140000_delivery_checklist`) is CRLF and stays CRLF. The 23 PNG files are stored unchanged.
- Verified after staging: every blob equals its working-tree file (text after CRLF to LF, migrations and PNG exactly), no file content differs from the manifest recorded before staging, and `git diff` between the working tree and the index is empty.

### 3.1 Changes made during the final audit

- `apps/web/src/app/pages/account/ResetPasswordPage.tsx` (7,199 to 7,198 bytes) and `apps/web/src/app/pages/team/TeamPage.tsx` (15,071 to 15,070 bytes): one extra newline at the end of each file was removed. Nothing else in either file changed. Both were staged again by explicit path.
- This report was updated. No other file was changed, added or removed; the number of staged files is still 531.
- `README.md`, the two Prisma migrations and every other file were left exactly as they were (section 7.1 explains why).

## 4. Breakdown by folder

| Area | Files | KB |
|---|---|---|
| Repository root | 3 | 100.7 |
| docs/ | 7 | 168.6 |
| apps/api/src: source and tests | 139 | 1686.2 |
| apps/api/prisma: schema, migrations, rollbacks | 18 | 143.6 |
| apps/api: configuration, local-database tooling, README | 14 | 225.0 |
| apps/web/src: source and tests | 273 | 1450.6 |
| apps/web: configuration, scripts, worker, entry files | 16 | 160.1 |
| prototypes/landing: pages, css, js, i18n, config | 38 | 285.2 |
| prototypes/landing: reference screenshots (PNG) | 23 | 2094.5 |
| **Total** | **531** | **6314.5** |

Sizes are working-tree sizes in KB and do not include this report itself (about 26 KB).

Inside `apps/api/src` (139): root files 8, `auth` 16, `blueprints` 6, `db` 14, `delivery` 25, `http` 7, `invitations` 5, `mail` 6, `members` 5, `plan` 6, `platform` 6, `projects` 7, `routes` 1, `scripts` 4, `stats` 4, `tasks` 13, `test` 6. There are 125 test files in the two apps, 34 of them database tests (`*.db.test.ts`).

Inside `apps/web/src` (273): root files 3, `api` 22, `app` 110, `build` 3, `components` 108, `demo` 1, `dev` 4, `i18n` 12, `styles` 6, `test` 4.

## 5. Files not staged, and why

69 files are not staged. Nothing was deleted: they stay in the working copy. Appendix A lists every one of them with its final disposition.

| Group | Files | Reason |
|---|---|---|
| Working status files | 2 | `status_report.md` calls itself a temporary file (2026-11-06); `FIRST_PROMPT.txt` is an obsolete assistant prompt |
| Historical plans, audits and logs | 10 | Dated working documents or awaiting-approval proposals. Nine were superseded by `docs/PROJECT_STATUS.md`, `docs/decisions.md` and `docs/design-decisions.md`; `docs/CURRENT_TASK.md` (341 KB) also records local database names, local paths and the old repository's Git state. The tenth, `docs/i18n-review.md`, is the translation review sheet of the still-open decision D-09 and is optional (see below) |
| Phase and preparation reports | 9 | Describe the previous repository (staging areas, "no commit"); one of them is a request for approval that documents destructive database commands. The upload manifest is a procedure that goes stale at the first commit |
| Local test runner | 1 | `prototypes/landing/tests/run-all.js` needs 24 test suites and a local tool that are not in the repository; it cannot run from a clone |
| Screenshots | 37 | Early development captures, two defective full-page captures, 390-pixel crops that repeat a section already shown at 1440 pixels, and an intermediate width. 23 PNG files are staged instead |
| Needs a decision: workflow and plan drafts | 4 | `CLAUDE.md` (the assistant's working rules for the owner), `docs/BACKEND_PLAN.md` (header says "plan only"), `docs/RELEASE_PLAN.md` (header says "draft"), `docs/reports/CODR_FINALIZATION_MASTER_PLAN.md` (mixed historical and current) |
| Needs a decision: previews and helpers | 6 | The four identity previews, `serve.js` and `dev/primitives.html` (section 9) |

### Final disposition of the 69 files (final audit)

Each file was examined individually: size, first lines, secret-like text, local paths and database names, references from staged files (by file name) and, for images, dimensions and byte-identity with the staged images. The visual content of the images was reviewed in the earlier phase that fixed the list of 23 staged images; in this pass one more image was opened (`l9e-final-1440-tr.png`).

| Disposition | Files | Meaning |
|---|---|---|
| Necessary, must be added | 0 | Nothing in the product, the build, the tests or the fresh-clone procedure needs any of them |
| Optional | 34 | The owner may add them; none is required for the repository to be complete or runnable |
| Excluded | 35 | Local, temporary, superseded or defective; they stay out of the repository |

**Why none is necessary.** (1) Every relative import and every declared package of the 531 staged files resolves without them (section 7.2). (2) No staged source, build, test or configuration file reads any of them; the only mentions are in documentation, in a comment of `.gitignore` (the landing test runner) and in `apps/web/scripts/assemblePages.mjs` with its test (`serve.js`, which the build never publishes). (3) The fresh-clone procedure of section 10 uses none of them. (4) None of the 32 text files contains a private key, a token, a Bearer literal or the owner's name. `docs/reports/CODR_DB_VERIFICATION_REQUEST.md` holds two placeholder connection strings, and `docs/CURRENT_TASK.md` (61 mentions), `docs/reports/CODR_FINALIZATION_MASTER_PLAN.md` (4) and `docs/reports/CODR_DB_VERIFICATION_REQUEST.md` (4) mention local database names or local paths.

**Worth knowing about the optional files.** Five are referenced from staged documents (`CLAUDE.md`, `docs/BACKEND_PLAN.md`, `docs/RELEASE_PLAN.md`, `docs/reports/CODR_FINALIZATION_MASTER_PLAN.md`, `docs/i18n-review.md`); those references stay dangling until you decide (section 8, item 2). Two images, `l9e-final-1440-ar.png` and `l9e-final-1440-tr.png` (163 KB together), show the FAQ and footer sections at 1440 pixels and have no counterpart in the staged series, which stops at `l9d`; if you add any optional file, those two are the ones I would add. No 390-pixel mobile capture is staged.

**Not present in the working copy at all** (excluded in earlier steps and listed here for completeness): `prototypes/walkthrough/`, `references/` (third-party reference videos of unknown licence), `docs/ui-audit/`, demo-environment files, 25 landing test scripts with local paths, `START_HERE.txt`, `WINDOWS_SETUP.md`, real `.env` files, `.outbox/`, build output and `node_modules/`.

## 6. Security and privacy review (no sensitive values are shown here)

| Check | Result |
|---|---|
| Private keys, cloud, VCS and npm tokens, JWTs, Bearer headers | None found |
| Resend-style keys and Bearer literals | 5 and 6 lines, all made-up values inside tests |
| URLs with a password | 46, all inside tests or docs: 12 placeholders, 31 local or reserved hosts with fixture passwords, 3 negative cases. No real credential |
| Literal values for secret-named settings | 36, all fixtures, test text or translation keys; none unclassified |
| `apps/api/.env.example` | 15 settings. `PROXY_SHARED_SECRET` and `RESEND_API_KEY` are commented out and empty. No secret value. It does not list `DATABASE_URL` (section 8) |
| Environment, key, certificate, dump, backup and database files | None in the working copy |
| `.gitignore` | 95 lines. 49 of 49 probe paths that must stay out of Git are ignored (real `.env` variants, `.dev.vars`, the e-mail outbox, generated Prisma client, `node_modules`, `dist`, dumps, backups, key files, credentials files, demo and local-only folders). `.env.example` is kept by an explicit exception. No file to be uploaded is ignored. Optional hardening patterns are in section 8 |
| `.gitattributes` | Three rules: LF everywhere, LF for shell scripts, raw bytes for Prisma migrations |
| Lock files | `apps/api` 397 packages and `apps/web` 250 packages; every entry resolves from `registry.npmjs.org`; no auth tokens, no local paths, no `file:` or `git+` dependencies; the lock files match `package.json` exactly |
| Local settings | `localhost` and `127.0.0.1` appear only as development defaults (API address, allowed origin, Docker port binding, Vite proxy, the landing's development app address). The production configuration refuses a non-HTTPS origin, and the Pages build refuses a localhost address. No Windows drive paths or user paths appear in any file |
| Personal data | The owner's first name was used as a fictional administrator name in five test files; it was replaced by `Tester` (part of 12 owner-approved edits in total: test fixtures, three documentation notes and three code comments; none touches application logic). About 50 fictional person and company names remain in test fixtures and in the landing's hero mock; it cannot be proven that none matches a real person. No personal e-mail provider address, phone number or user path exists. The IPv4 literals are loopback, private-range or documentation-range addresses, plus four public addresses (6.6.6.6, 7.7.7.7, 8.8.8.8 and 9.9.9.9) that one web test uses as spoofed client-address header values; none identifies a user or a server of this project. A 64-character test secret was replaced by a value derived from a public label |
| Invented domains | Test e-mail and URL domains such as `codr.pages.dev`, `mail.codr-demo.dev` and `codr.app`, and short throwaway domains in validation tests, are not reserved names. No mail is sent to them and they are not secrets |
| Hidden Unicode | No control characters, no byte-order marks. Three files contain raw bidirectional override characters on purpose: `apps/api/src/tasks/files.ts` rejects file names that use the right-to-left override trick, and `files.test.ts` and `detail.db.test.ts` test that rejection. Nine files contain bidirectional isolates, mostly inside Arabic strings. GitHub will show a "hidden Unicode" notice for these files (section 8) |
| Large files | Nothing over 1 MB. The largest are `apps/api/package-lock.json` (189 KB) and the landing screenshots (up to 129 KB) |
| Database content | Three `INSERT` statements in two migrations (copying existing e-mail rows into the new table, a trigger function, an audit-log entry). No seed rows, no `COPY`, no dump |
| Third-party material | The landing uses four Google Fonts families (OFL-licensed to the best of the author's knowledge; to be confirmed on the font pages). No raster images, videos, third-party scripts or analytics. Icons are inline SVG whose origin is not documented in the files |
| Final re-scan of the index (final audit) | The 531 staged blobs (not the working files) were scanned again. Found: no private key; no AWS, GitHub, npm, Slack, Google or Stripe token; no JWT; no Bearer literal of 20 or more characters; no Windows or user-profile path; no occurrence of the owner's name or handle; no tracked `.env`, key, certificate, dump, backup, database, log, outbox, build or `node_modules` path (the only `.env`-like file is `apps/api/.env.example`). The remaining matches were classified by host and value shape with values masked, and the ones not obviously placeholder-like were inspected individually: 5 Resend-style literals, all `re_made_up…`; 45 URL-with-password lines in 15 files (hosts are `127.0.0.1`, `localhost`, `db`, `*.example`, a private `10.x` address or an invalid test host; the passwords are short stub values, word lists, percent-encoding test strings or `invalid`); 31 credential-assignment lines in 21 files (translation keys, form-validation code, and test passwords shaped like three words and a number or like `a1b2c3d4`); 2 long hex strings in tests; and CSS numbers that look like phone numbers. The first pass counted 46 URL lines with a slightly different pattern |

The scans are pattern based and are not proof that no secret exists. A real secret is not expected in this repository, because the real `.env` and platform secrets were never copied into it.

## 7. Verification results

### 7.1 Git

| Check | Result |
|---|---|
| `git status` | 531 staged files (`A`) including this report, 69 untracked files (Git shows them as 57 entries because it collapses folders), no unstaged change |
| `git diff --cached --shortstat` | 530 files, 81,893 insertions, not counting this report |
| `git diff --cached --check` | Exit code 2, 111 messages in 3 files, none introduced by this work. `README.md`: 11 lines (3 to 7, 76, 77, 98, 99, 318 and 335) end in two or four spaces and each is followed by text, so they are intentional Markdown hard line breaks; stripping them would merge lines when rendered. `apps/api/prisma/migrations/20261108140000_delivery_checklist/migration.sql`: 99 lines (CRLF kept raw on purpose, which the check reports as trailing whitespace). `apps/api/prisma/migrations/20261106130000_updated_at_defaults/migration.sql`: 1 line (a blank line at the end of the file). Migration files must not be edited: Prisma stores a checksum of their raw bytes. Before the final audit the check reported 113 messages in 5 files; the two removed ones were extra blank lines at the end of `ResetPasswordPage.tsx` and `TeamPage.tsx` (section 3.1). Optional silencing rules are in section 8, item 5 |
| Line endings | 492 text blobs equal their working files after CRLF to LF; 15 migration blobs and 23 PNG blobs are identical to the working files; no text blob outside the migrations contains a CR; file mode is `100644` everywhere |
| Index content | Exactly the approved list; no `.env`, key, dump, outbox, generated client, `node_modules` or build output |
| Hidden characters in `README.md` | None. The index copy was scanned for every Unicode format, control, line-separator, private-use and non-ASCII space character: no bidirectional controls (U+202A to U+202E, U+2066 to U+2069, U+200E, U+200F, U+061C), no zero-width or joiner characters, no soft hyphen, no variation selector, no tab, no byte-order mark. The mixed Arabic and English text relies on the renderer's own bidirectional algorithm. Of the other staged Markdown files only `docs/design-decisions.md` contains such characters (one isolate pair on line 171, section 8, item 16) |

### 7.2 Static checks (run in this session, no packages installed)

| Check | Result |
|---|---|
| JSON files | 16 of 16 parse |
| JavaScript and `.mjs` files | 15 of 15 pass `node --check` (6 application and configuration scripts, 9 landing scripts) |
| TypeScript files | 228 of 228 `.ts` files parse with Node's built-in type stripper. **This is a syntax check, not a type check.** 129 `.tsx` files could not be parsed this way (JSX is not supported) and are not covered |
| Import completeness | 1,288 relative imports in 366 files: every one resolves to a staged file, except 7 imports of the Prisma client that `prisma generate` creates (ignored by design) and 1 string inside a test fixture. No staged file imports a file that is not staged |
| Declared dependencies | 529 package imports: all are declared in the owning app's `package.json` (one fixture string excepted) |
| Lock files against `package.json` | Consistent. The JSON files were read directly and version ranges were compared with the `semver` library that ships inside npm; npm itself was not run. `apps/api`: 397 locked packages, 11 dependencies and 7 development dependencies. `apps/web`: 250 locked packages, 3 and 16. For each app: the root entry of the lock lists exactly the dependencies, development dependencies, name and engines of `package.json`; every direct dependency is pinned to an exact version and the lock installs exactly that version; all dependency edges inside the lock resolve and satisfy their ranges (API 515 plus 40 peer edges, web 335 plus 32; none unsatisfied); every entry has an integrity hash and a `registry.npmjs.org` tarball URL whose file name matches its name and version; no URL contains credentials |
| Node versions required by the locked packages | **A mismatch.** Both apps declare `"node": ">=22.12.0"` and `docs/GETTING_STARTED.md` says Node 22.12 or newer, but the locked packages need more. API: Node 22.13.0 or newer (nine packages of the ESLint toolchain, all development-only, accept `^20.19.0`, `^22.13.0` or `>=24`). Web: Node 22.22.2 or newer (`react-router`, a runtime dependency, requires `>=22.22.0`; the test environment `jsdom` requires 22.22.2 or newer on the 22 line). `engine-strict` is not set, so npm only warns on older versions, but a developer on the documented minimum can get warnings or failures. Node 26.10.0, installed on this machine, satisfies every package (section 8, item 15) |
| Installed packages in the original project | A read-only comparison of the original project's `node_modules/.package-lock.json` files with the two lock files: for every non-optional package the installed version and integrity hash are identical to the lock (API 335 of 397 entries, web 225 of 250; the rest are optional binaries for other operating systems). This is why section 7.3 can offer a way to run the checks without installing anything |
| Free memory before starting | 4.57 GB, so heavy checks were possible; they were impossible for the reason below |

### 7.3 What can and cannot be run now

Already run in this session without installing anything: the static checks of section 7.2, the lock-file checks, the Git checks and the secret scans.

| Check | Status |
|---|---|
| `tsc` type checks (both apps), ESLint, Vitest unit tests, `npm run build`, `build:pages`, `prisma generate` | **Cannot run in this copy.** There is no `node_modules`, and `typescript`, `eslint`, `vitest`, `vite` and `prisma` are not installed globally either. They need dependencies, and installing was not permitted |
| Database tests (34 files) and migrations | **Not run, and not allowed in this session.** They also need a database |
| Browser tests of the landing and of the signed-in application | **Not run.** They need a running application and a browser |
| The checks above without a network install | **Possible, but only with your approval, and not done.** Export the staged content to a throw-away folder outside the repository, give it a copy of the original project's already installed `node_modules` (their versions and integrity hashes equal the lock files, section 7.2), then run `tsc`, ESLint, the Vitest unit tests (not the database tests) and the builds there. The repository, the original project and every database stay untouched. It was not done because it was not requested and it executes project code |
| The same checks on a clean clone | **Needs dependencies:** run `npm ci` in each app (network access to `registry.npmjs.org`), then the commands of section 10 |

### 7.4 Results recorded earlier (quoted, NOT re-run now)

- `docs/PROJECT_STATUS.md` (2026-11-26): API `tsc` and ESLint clean, 31 unit-test files and 917 tests passed; web `tsc` and ESLint clean, 53 files and 1,074 tests passed; the production build succeeded; 39 landing scenarios passed in Chrome (2026-11-25); database run A (31 of 34 files, 796 tests) passed against a throw-away database.
- A separate local verification of an upload copy on 2026-11-29 (a document that is not part of this repository) recorded 35 API files with 1,205 tests and 56 web files with 1,311 tests passing, and a `build:pages` output of 44 files identical to the original project's. The counts differ from the 2026-11-26 figures because tests were added in between.
- Not verified by anyone: the three remaining database test files (two migration trials and the review-link API test), the review-link migration on any database, the web app against a real API, signed-in pages in a real browser, mail delivery, and any server or production set-up.

## 8. Items needing decisions or future fixes

| # | Item | Why it matters | Suggested action |
|---|---|---|---|
| 1 | The 34 optional untracked files (section 5, Appendix A) | Not staged; five of them are referenced from staged documents (`CLAUDE.md`, `BACKEND_PLAN.md`, `RELEASE_PLAN.md`, `CODR_FINALIZATION_MASTER_PLAN.md`, `i18n-review.md`) | Decide per file: add, add after editing, or keep local |
| 2 | Dangling references | Staged documents point to files that are not in the repository (table below) | Leave for the first commit, then correct in a separate small change |
| 3 | `.env.example` has no `DATABASE_URL` or `DATABASE_ADMIN_URL` entry | The API requires `DATABASE_URL`; only the local helper `db:init-env` adds it | Add documented placeholders to the template |
| 4 | Raw bidirectional override characters in 3 files | GitHub's "hidden Unicode" notice; harmless today | Replace them by `\u202E`-style escapes (identical behaviour); needs approval |
| 5 | Whitespace warnings (section 7.1) | 111 messages in 3 files, all by design | Accept. Optionally add two lines to `.gitattributes` to silence the check for those files (not applied: it changes a staged configuration file and would also hide future mistakes in them): `README.md whitespace=-trailing-space` and `apps/api/prisma/migrations/** whitespace=-trailing-space,cr-at-eol,-blank-at-eof` |
| 6 | Landing: the public `login.html` page, the inactive contact form, draft English and Arabic texts | See section 9 | Decide before any public deployment |
| 7 | Google Fonts are loaded from Google | Visitor addresses reach Google; privacy policy and terms pages are "coming soon" | Self-host the fonts (the licence allows it) or document it |
| 8 | Icon provenance and project licence | Icons are inline SVG with no recorded origin; there is no `LICENSE` file | Confirm the icons are original; choose a licence before the repository is made public |
| 9 | Commit structure | The index already contains everything | Use path-limited commits (section 11) |
| 10 | Commit trailer | Whether commit messages carry a `Co-Authored-By` trailer for the assistant | Owner's choice |
| 11 | Unrun checks (section 7.3) | The build and the test suites are unverified in this session | Run them on a machine where installing packages is allowed |
| 12 | Optional `.gitignore` hardening | Patterns not covered today: `*.der`, `*.p8`, `*.gpg`, `*.kdbx`, `.netrc`, `.aws/`, `.docker/config.json`, `.npmrc.local`, `.htpasswd`, `service_account*.json`, `firebase-adminsdk-*.json`, `*.pcap`, `id_ecdsa*`, `*.env.local`. `.npmrc` files are tracked on purpose and must never receive a token | Add the patterns |
| 13 | `apps/web/src/api/demo` | A browser-only demo store that the application does not use (`PROJECT_STATUS.md`) | Decide whether to remove it later |
| 14 | `rc2-run.ps1` | A local PowerShell script referenced in documentation and tests; kept outside the repository on purpose | Document where it lives |
| 15 | The Node minimum in `package.json` is lower than the locked tools need | `engines.node` says `>=22.12.0`, but the API lock needs 22.13.0 and the web lock needs 22.22.2 (section 7.2); npm only warns, and a developer on Node 22.12 could fail | Raise `engines.node` in both `package.json` files, in both lock roots and in `docs/GETTING_STARTED.md` to the real minimum, or state a recommended version. Not changed: it is a configuration decision |
| 16 | A right-to-left isolate pair (U+2067 and U+2069) in `docs/design-decisions.md` line 171 | It sits inside a sentence that explains the Arabic strings; GitHub may show a hidden-Unicode notice | Leave it, or write the code points as text (`U+2067`, `U+2069`); no effect on meaning |
| 17 | Gaps in the visual record | No 390-pixel mobile landing screenshot is staged, and the FAQ and footer captures of the final series (`l9e-final-1440-ar.png` and `l9e-final-1440-tr.png`, 163 KB together) are not staged | Add those two files, and the mobile captures (0.7 MB) if wanted; they stay untracked until you decide |

References from staged files to files that are not in the repository:

| Missing target | Lines | Files |
|---|---|---|
| `CURRENT_TASK.md` | 12 | 4 |
| `CLAUDE.md` | 7 | 4 |
| `BACKEND_PLAN.md` | 2 | 2 |
| `RELEASE_PLAN.md` | 3 | 3 |
| `CODR_FINALIZATION_MASTER_PLAN.md` | 2 | 2 |
| `MASTER_ROADMAP.md` | 1 | 1 |
| `P2_PLAN.md` | 1 | 1 |
| `i18n-review.md` | 1 | 1 |
| `UI_QUALITY_AUDIT_PHASES_1_2.md` | 1 | 1 |
| `REVIEW_SUMMARY.md` | 1 | 1 |
| `WINDOWS_SETUP.md` | 1 | 1 |
| `rc2-run.ps1` | 7 | 4 |
| `prototypes/walkthrough` | 7 | 3 |
| `docs/ui-audit` | 3 | 3 |
| `prototypes/landing/tests/run-all.js` (a comment in `.gitignore`) | 1 | 1 |

## 9. Status of the landing page and of the identity previews

**Landing (`prototypes/landing`, 38 files staged, plus 23 reference screenshots).** It is a static prototype site: five HTML pages (home, contact, sign-in prototype, "coming soon", 404), 18 stylesheets, 9 scripts, three language files (Turkish, English, Arabic) and two configuration files. It is not a finished production feature. In particular:

- The Cloudflare Pages build (`apps/web`, `npm run build:pages`) publishes exactly these files at `/` next to the application, and points the sign-in buttons to the application's `/giris` page. The build refuses a localhost application address.
- `login.html` is a prototype form that sends nothing and says so ("sign-in is not active yet"). The build still publishes it unchanged, so it stays reachable at `/login.html`, and the build requires it to exist.
- The contact form sends nothing and says so; the contact details file is empty, so the page shows that contact details have not been published.
- The English and Arabic language files are marked `"_draft": true`: the translations have not been reviewed (decision D-09). The marker is not shown to visitors.
- The hero section shows fixed fictional sample data. The 23 PNG files are captures of the final states of the landing sections in Turkish and Arabic at 1440 pixels (plus the hero at 768 pixels). The staged series stops at `l9d`: the captures of the FAQ and footer sections (`l9e-final-1440-ar.png` and `l9e-final-1440-tr.png`) and all 390-pixel mobile captures are optional untracked files (section 5). They appear to be outputs of the landing's own browser test suites (each file is named after the suite that produces it) and were kept as a visual record; nothing reads them. That they are meant as reference images is the owner's confirmation, not something the files state.
- Browser suites for the landing were not re-run after the latest login-page change.
- `serve.js` and `dev/primitives.html` are development helpers and are not staged. The build's own test asserts that they are never published.

**Identity previews (`prototypes/identity-preview`, 4 files, NOT staged).** Four standalone static pages that show three alternative identity directions (named Akis, Muhur and Santiye) with an index page. They load nothing from the landing, are not part of any build, and nothing in the repository refers to them. The roadmap records the Santiye identity as the owner's decision; the other two are alternatives. They are design-exploration material, not a product feature, and are held back pending the owner's decision. If they are added later they should be described exactly that way.

## 10. Running the project from a fresh GitHub clone

These steps come from `docs/GETTING_STARTED.md` and `apps/api/README.md`. **None of them was executed in this session.**

Requirements: Node.js 22.12 or newer with npm, Git, and Docker Desktop (only for the local PostgreSQL database). The documented commands work in PowerShell and in Git Bash.

1. Clone the repository. The two apps are independent npm projects (there is no root `package.json` and no workspace); the Pages build also needs the whole checkout because it reads `prototypes/landing`.
2. API (`apps/api`): install dependencies (the guide uses `npm install --ignore-scripts`; because the lock file is committed, `npm ci` gives the exact tree). Then `npm run db:init-env` (creates a git-ignored `.env` with random database passwords, never printed), `npm run db:up` (PostgreSQL in Docker on 127.0.0.1 only), `npm run db:migrate` (builds the tables of that local database), `npm run db:generate` (creates the Prisma client, which is not stored in Git and is needed before type checks and tests), `npm run admin:create -- --email <address> --name "<name>"` (asks for a password twice), `npm run dev` (http://127.0.0.1:3001).
3. Web (`apps/web`): install dependencies, then `npm run dev` (http://localhost:5173). The public landing is served at `/`; the application is at `/giris`, `/panel` and `/platform`. Vite forwards `/api` to the API; keep the web app on the API's `APP_ORIGIN`.
4. Checks without a database, in each app: `npm run typecheck`, `npm run lint`, `npm run test:run`; in `apps/web` also `npm run build`.
5. Database tests: do **not** use `npm run test:db`. Follow the guarded procedure in `apps/api/README.md`, which runs only against a throw-away database approved by name.
6. Cloudflare Pages: from `apps/web`, `npm run build:pages` writes `dist-pages` (landing at `/`, application on its own routes, `_redirects`, and an API proxy worker). `PROXY_SHARED_SECRET` and a mail provider key belong in the platform's secret settings, never in Git. E-mail is a stub in the current code (decision D-14).

## 11. Remaining steps before the first commit and push

1. Read this report and take or accept the decisions in section 8.
2. Fix the commit structure. The index holds all 531 files, so the planned groups must be committed with explicit paths (or by unstaging and re-staging per group). The planned order is: repository configuration; API; landing; web; documentation; reference screenshots.
3. Choose the commit message convention, including the trailer question (section 8, item 10).
4. Confirm the local Git identity is the GitHub no-reply address. A pre-commit hook in `.git/hooks` (not part of the repository) refuses any other address.
5. Create the private GitHub repository manually, add it as the remote, and push. Nothing of this has been done.
6. After the push, install dependencies on a machine where that is allowed and run `tsc`, ESLint and Vitest; add continuous integration if wanted; run database tests only under the guarded procedure and only with the owner's approval.
7. If the old proxy shared secret was ever used for a real deployment, rotate it; the test constant that replaced it is not a secret.

## 12. Readiness

**Ready for the owner's final review and a first commit, subject to the decisions in section 8. No blocking finding was found:** no secret or sensitive file is staged, the staged set is self-contained for imports and declared dependencies, and the index matches the working tree. The final audit (whitespace, hidden characters, the 69 untracked files, secrets in the index and the lock files) did not change this verdict.

**This is not a statement that CODR is production ready.** Project Vault, Change Requests and the client review screens are not implemented; signed-in pages were never checked in a real browser; three database test files and the review-link migration have not been run; the web app has not been run against a real API; e-mail is a stub; and in this session the type checks, linting, unit tests and build were not executed at all.

## Appendix A. Final disposition of the 69 untracked files

Result: 0 necessary, 34 optional, 35 excluded. Sizes are in KB. Nothing was deleted; every file stays in the working copy.

| File | KB | Disposition | Reason |
|---|---|---|---|
| `CLAUDE.md` | 4.7 | Optional | Assistant working rules and product invariants for the owner's sessions; no secrets; referenced by 4 staged documents; add only if the repository will keep being worked on with Claude Code |
| `docs/BACKEND_PLAN.md` | 14.6 | Optional | Backend plan B0, header says plan only; historical; referenced by 2 staged documents |
| `docs/RELEASE_PLAN.md` | 5.2 | Optional | Release plan RV-01 to RV-05, header says draft for review; referenced by 3 staged documents |
| `docs/reports/CODR_FINALIZATION_MASTER_PLAN.md` | 32.3 | Optional | Closing plan that mixes historical and current statements and mentions local database names 4 times; edit before adding; referenced by 2 staged documents |
| `docs/i18n-review.md` | 47.2 | Optional | Translation review sheet for the open decision D-09 (referenced by `docs/decisions.md`); generated on 2026-11-05 and possibly out of date; contains raw bidirectional isolates by design |
| `prototypes/identity-preview/index.html` | 2.1 | Optional | Index page of the three identity previews; standalone; not part of any build |
| `prototypes/identity-preview/akis.html` | 20.9 | Optional | Standalone design-exploration page (about 20 KB); no secrets; not referenced; not part of any build |
| `prototypes/identity-preview/muhur.html` | 20.2 | Optional | Standalone design-exploration page (about 20 KB); no secrets; not referenced; not part of any build |
| `prototypes/identity-preview/santiye.html` | 20.6 | Optional | Standalone design-exploration page (about 20 KB); no secrets; not referenced; not part of any build |
| `prototypes/landing/serve.js` | 2.6 | Optional | Dependency-free static dev server for the landing; no staged file needs it (the Vite dev server serves the landing); the build never publishes it |
| `prototypes/landing/dev/primitives.html` | 4.8 | Optional | Developer page of UI primitives; the build never publishes it |
| `prototypes/landing/l91-final-390.png` | 34.9 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l92-final-390-ar.png` | 35.7 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l92-final-390-tr.png` | 37.4 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l93-final-390-ar.png` | 22.4 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l93-final-390-tr.png` | 27.0 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l95-final-390-ar.png` | 32.4 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l95-final-390-tr.png` | 47.6 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l97-final-390-ar.png` | 32.5 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l97-final-390-tr.png` | 40.6 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l98-final-390-ar.png` | 33.5 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l98-final-390-tr.png` | 39.1 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l99-final-390-ar.png` | 30.2 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l99-final-390-tr.png` | 41.4 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9b-final-390-ar.png` | 26.8 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9b-final-390-tr.png` | 35.0 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9c-final-390-ar.png` | 34.2 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9c-final-390-tr.png` | 55.6 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9d-final-390-ar.png` | 48.4 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9d-final-390-tr.png` | 54.9 | Optional | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9e-final-1440-ar.png` | 70.3 | Optional | Final-state capture of the FAQ and footer sections at 1440 x 900; no counterpart in the staged series (it stops at l9d); recommended if you add any optional file |
| `prototypes/landing/l9e-final-1440-tr.png` | 93.1 | Optional | Final-state capture of the FAQ and footer sections at 1440 x 900; no counterpart in the staged series (it stops at l9d); recommended if you add any optional file |
| `prototypes/landing/l9e-final-390-ar.png` | 17.6 | Optional | Mobile capture (390 x 844) of the same FAQ and footer sections |
| `prototypes/landing/l9e-final-390-tr.png` | 22.6 | Optional | Mobile capture (390 x 844) of the same FAQ and footer sections |
| `status_report.md` | 18.0 | Excluded | Calls itself a temporary file; early-November status, superseded by `docs/PROJECT_STATUS.md` |
| `FIRST_PROMPT.txt` | 1.1 | Excluded | Obsolete assistant start prompt; refers to files that are not in the repository |
| `docs/CURRENT_TASK.md` | 340.9 | Excluded | 341 KB working log; 61 mentions of local database names and local paths; internal state of the old repository |
| `docs/MASTER_ROADMAP.md` | 25.3 | Excluded | Version 1 of the roadmap; superseded by the staged `docs/MASTER_ROADMAP_v2.md` |
| `docs/P2_PLAN.md` | 18.9 | Excluded | Platform plan P2 that was awaiting approval at the time; superseded by `docs/decisions.md` |
| `docs/PROJECT_AUDIT_2026-11-08.md` | 13.4 | Excluded | Dated audit (2026-11-08); superseded by `docs/PROJECT_STATUS.md` |
| `docs/REVIEW_SUMMARY.md` | 21.3 | Excluded | Dated review summary; superseded by `docs/PROJECT_STATUS.md` |
| `docs/UI_FIX_PLAN.md` | 15.2 | Excluded | UI fix plan against a reference video; historical |
| `docs/UI_QUALITY_AUDIT_PHASES_1_2.md` | 14.4 | Excluded | Audit of phases 1 and 2; historical; mentions a local database name or path once |
| `docs/UI_UX_REFERENCE_AUDIT.md` | 18.7 | Excluded | Audit against a reference video; historical; mentions a local database name or path once |
| `docs/UI_WORKTREE_CLASSIFICATION.md` | 3.1 | Excluded | Classification of the old repository's uncommitted changes (2026-11-10) |
| `docs/reports/C4_1_CHECKPOINT_REPORT2.md` | 15.8 | Excluded | Phase report of the previous repository; historical |
| `docs/reports/C4_2_PREPARATION_REPORT.md` | 46.0 | Excluded | Phase report of the previous repository; historical |
| `docs/reports/C4_3_PREPARATION_REPORT.md` | 24.4 | Excluded | Phase report of the previous repository; historical |
| `docs/reports/C4_4_PREPARATION_REPORT.md` | 27.5 | Excluded | Phase report of the previous repository; historical |
| `docs/reports/C4_IMPLEMENTATION_REPORT.md` | 19.4 | Excluded | Phase report of the previous repository; historical |
| `docs/reports/C7_C8_C9_FINAL_IMPLEMENTATION_REPORT.md` | 26.8 | Excluded | Phase report of the previous repository; historical |
| `docs/reports/CODR_DB_VERIFICATION_REQUEST.md` | 11.9 | Excluded | Approval request about database test runs: local database names, destructive commands and 2 placeholder connection strings |
| `docs/reports/CODR_FINAL_RELEASE_REPORT.md` | 11.8 | Excluded | Interim release report; superseded by `docs/PROJECT_STATUS.md` |
| `docs/reports/GITHUB_UPLOAD_MANIFEST.md` | 6.0 | Excluded | Upload procedure that goes stale at the first commit |
| `prototypes/landing/tests/run-all.js` | 3.5 | Excluded | Needs 24 test suites that are not in the repository, so it cannot run from a clone; mentioned only in a comment of `.gitignore` |
| `prototypes/landing/l3-1440-ar.png` | 90.3 | Excluded | Early full-page capture (1440x1377); superseded by the final series |
| `prototypes/landing/l3-1440-tr.png` | 116.4 | Excluded | Early full-page capture (1440x1429); superseded by the final series |
| `prototypes/landing/l3-390-ar.png` | 69.2 | Excluded | Early full-page capture (390x1807); superseded by the final series |
| `prototypes/landing/l3-focus.png` | 18.3 | Excluded | Early crop of a focus state (900 x 200); superseded by the final series |
| `prototypes/landing/l4-1440-ar.png` | 20.7 | Excluded | Early capture of the navigation bar (1440x260); superseded by the final series |
| `prototypes/landing/l4-1440-tr.png` | 28.2 | Excluded | Early capture of the navigation bar (1440x260); superseded by the final series |
| `prototypes/landing/l4-390-ar-open.png` | 11.6 | Excluded | Early capture of the navigation bar (390x520); superseded by the final series |
| `prototypes/landing/l4-390-closed.png` | 9.0 | Excluded | Early capture of the navigation bar (390x200); superseded by the final series |
| `prototypes/landing/l4-390-open.png` | 13.2 | Excluded | Early capture of the navigation bar (390x520); superseded by the final series |
| `prototypes/landing/l4-768.png` | 15.3 | Excluded | Early capture of the navigation bar (768x200); superseded by the final series |
| `prototypes/landing/l6-1024-ar.png` | 70.1 | Excluded | Intermediate width (1024 x 900) that the final series does not use |
| `prototypes/landing/l6-1024-tr.png` | 85.5 | Excluded | Intermediate width (1024 x 900) that the final series does not use |
| `prototypes/landing/l6-390-ar.png` | 118.6 | Excluded | Defective full-page capture (14450 pixels tall) |
| `prototypes/landing/l6-390-tr.png` | 141.3 | Excluded | Defective full-page capture (14797 pixels tall) |
