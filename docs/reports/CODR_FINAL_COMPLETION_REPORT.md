# CODR: final completion report

| | |
|---|---|
| Date | 2026-11-30 |
| Repository | the upload repository folder `CODR-github`, branch `main` |
| Local state | **Complete: 11 commits made and verified; a 12th commit records the push result in this report.** |
| GitHub state | **Pushed.** Private repository `https://github.com/nabilaktalati23/CODR`, branch `main`, no force push. GitHub `main` equals the local `HEAD`, and all 11 commits are there (section 8) |
| Production readiness | **Not claimed.** See section 9 |

## 1. Summary

- The staged set was reconciled, checked and committed as **10 logical, path-limited commits** (538 files, 82,930 inserted lines) with the author and committer identity `nabilaktalati23` and its GitHub no-reply address, the pre-commit hook active, no hook bypassed. The 11th commit is the first version of this report; a 12th commit (this update) records the push.
- The tree of the last commit (`725133bf71100fd4a7d70c6b8a1328cd9314cb75`) is **identical** to the tree of the index that was tested.
- **All checks that could be run were run and passed:** Prisma client generation, API and web type checks, ESLint, 2,516 unit tests, the production build and Pages build, and **876 database tests on a brand-new, isolated PostgreSQL server** that was deleted afterwards (section 5 and 6). No test failed. One test is skipped by design on Windows.
- No existing database, migration file or container was touched. The 15 migration files are byte-identical to before.
- No real secret, credential, local path, environment file or generated artifact is in the index (section 4).
- **GitHub: pushed.** The private repository `nabilaktalati23/CODR` already existed (empty, created earlier by the owner), so none was created and no duplicate exists. The first authentication attempt failed (section 8); after installing the official GitHub CLI and signing in with its device flow, `git push -u origin main` succeeded without force. GitHub `main` equals the local `HEAD`, the 11 commits are all there, the tree hash is identical and the repository is **Private**. A LICENSE was not added, as instructed.

## 2. Commits

| # | Commit | Subject | Files | Inserted lines |
|---|---|---|---|---|
| 1 | `baed6afc794ea946dd5556ffc966d9d5ab7a60f5` | chore: add ignore rules, Git attributes and the project README | 3 | 1,013 |
| 2 | `f6cb9cc9abcbc434f9d534257d630162d3ecbc21` | chore(api): add the API configuration and local database tooling | 14 | 5,936 |
| 3 | `e38d26e8146005c84905171d18629cb2f38c5447` | feat(api): add the Prisma schema, migrations and rollbacks | 18 | 2,558 |
| 4 | `b3be9098f67866ae871ddbabddc857b2b8aea834` | feat(api): add the Fastify API source and its tests | 139 | 27,670 |
| 5 | `70d1245a830f2e289b57c33a7b61f3bc3573e3bb` | chore(web): add the web configuration, build scripts and Pages worker | 16 | 4,338 |
| 6 | `8cbca478d82a04c1c50391e253aef92f7b5e8192` | feat(web): add the React web application source and its tests | 273 | 33,257 |
| 7 | `0a0cdbb539dba9477cdb3720a2cf391ebbbc1aea` | feat(landing): add the static landing prototype | 38 | 6,003 |
| 8 | `5ab9371f170cf3f8be34f72bc40ae601b1a48117` | docs(landing): add the landing reference screenshots | 23 | 0 |
| 9 | `bb24952dd5c948a6429a0288a472ee0d554985da` | chore(prototypes): add experimental previews and developer helpers | 7 | 696 |
| 10 | `18d9434fbef118d47621e4da642da01dab6a6d1f` | docs: add the roadmap, decisions, project status and guides | 7 | 1,459 |
| 11 | `57a1dbdbb5f59cf52c3989a5156c7b86f8fa238c` | docs(reports): add the final completion report | 1 | 239 |

The 10 commits add **538 files** and 82,930 lines (the 23 screenshots are binary and add no counted lines). Every commit was checked after it was made: the files it contains are exactly the path list of its group, no more and no fewer, and its message ends with the trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. The 12th commit (this update, which records the push) is the only one that does not appear in the table, because a commit cannot contain its own hash; `git log -1` shows it.

Method: the index already held every file, so each commit used `git commit --pathspec-from-file` with the group's list (a path-limited commit). The method was first tried in a throw-away repository. `git fsck` reports no problem. The migration blobs in the history equal the blobs recorded before this work began.

**Git identity.** Local `user.name` is `nabilaktalati23` and `user.email` is `340771960+nabilaktalati23@users.noreply.github.com`. The repository's pre-commit hook refuses any author or committer address that is not a GitHub no-reply address; it ran for all 10 commits. The public GitHub profile `nabilaktalati23` has the numeric id 340771960, which matches the no-reply address.

## 3. Files included and excluded

**Included: 538 files in the 10 commits, plus this report.**

| Area | Files |
|---|---|
| Repository root (`.gitignore`, `.gitattributes`, `README.md`) | 3 |
| `apps/api`: configuration and local database tooling | 14 |
| `apps/api/prisma`: schema, 14 migrations, lock file, 2 rollbacks | 18 |
| `apps/api/src`: source and tests (69 test files, 34 of them database tests) | 139 |
| `apps/web`: configuration, build scripts, Pages worker, entry files | 16 |
| `apps/web/src`: source and tests | 273 |
| `prototypes/landing`: pages, css, js, i18n, config | 38 |
| `prototypes/landing`: 23 reference screenshots | 23 |
| `prototypes`: README, 4 identity previews, `serve.js`, `dev/primitives.html` | 7 |
| `docs`: roadmap v2, decisions, design decisions, project status, getting started, client review plan, staging report | 7 |

**The six approved files** (`prototypes/identity-preview/akis.html`, `index.html`, `muhur.html`, `santiye.html`, `prototypes/landing/serve.js`, `prototypes/landing/dev/primitives.html`) are in commit 9 together with `prototypes/README.md`. That README states, file by file, that the four identity pages are **experimental design previews** (not an implemented theme, not part of any build, not used by the application; the chooser page still says no direction was approved, which predates the recorded decision) and that `serve.js` and `primitives.html` are **developer helpers** that the Pages build never publishes; the build output was checked and contains none of them. `serve.js` listens on `127.0.0.1` only and serves only files inside its own folder. Its only change is one blank line that held two spaces.

**Excluded: 63 files stay untracked in the working folder.** Nothing was deleted and nothing was silently dropped. The four draft or workflow documents identified earlier are excluded as instructed. Secrets, environment files, backups, dumps, generated output and machine-specific files are not in the folder at all (section 4).

| File | KB | Reason |
|---|---|---|
| `CLAUDE.md` | 4.7 | Draft or workflow document: excluded as instructed (not necessary for the repository). Assistant working rules and product invariants for the owner's sessions; no secrets; referenced by 4 staged documents; add only if the repository will keep being worked on with Claude Code |
| `FIRST_PROMPT.txt` | 1.1 | Obsolete assistant start prompt; refers to files that are not in the repository |
| `docs/BACKEND_PLAN.md` | 14.6 | Draft or workflow document: excluded as instructed (not necessary for the repository). Backend plan B0, header says plan only; historical; referenced by 2 staged documents |
| `docs/CURRENT_TASK.md` | 340.9 | 341 KB working log; 61 mentions of local database names and local paths; internal state of the old repository |
| `docs/MASTER_ROADMAP.md` | 25.3 | Version 1 of the roadmap; superseded by the staged `docs/MASTER_ROADMAP_v2.md` |
| `docs/P2_PLAN.md` | 18.9 | Platform plan P2 that was awaiting approval at the time; superseded by `docs/decisions.md` |
| `docs/PROJECT_AUDIT_2026-11-08.md` | 13.4 | Dated audit (2026-11-08); superseded by `docs/PROJECT_STATUS.md` |
| `docs/RELEASE_PLAN.md` | 5.2 | Draft or workflow document: excluded as instructed (not necessary for the repository). Release plan RV-01 to RV-05, header says draft for review; referenced by 3 staged documents |
| `docs/REVIEW_SUMMARY.md` | 21.3 | Dated review summary; superseded by `docs/PROJECT_STATUS.md` |
| `docs/UI_FIX_PLAN.md` | 15.2 | UI fix plan against a reference video; historical |
| `docs/UI_QUALITY_AUDIT_PHASES_1_2.md` | 14.4 | Audit of phases 1 and 2; historical; mentions a local database name or path once |
| `docs/UI_UX_REFERENCE_AUDIT.md` | 18.7 | Audit against a reference video; historical; mentions a local database name or path once |
| `docs/UI_WORKTREE_CLASSIFICATION.md` | 3.1 | Classification of the old repository's uncommitted changes (2026-11-10) |
| `docs/i18n-review.md` | 47.2 | Stale: the sheet lists 376 keys, the landing texts now have 432; excluded (open decision D-09 stays in `docs/decisions.md`). Generated on 2026-11-05 |
| `docs/reports/C4_1_CHECKPOINT_REPORT2.md` | 15.8 | Phase report of the previous repository; historical |
| `docs/reports/C4_2_PREPARATION_REPORT.md` | 46.0 | Phase report of the previous repository; historical |
| `docs/reports/C4_3_PREPARATION_REPORT.md` | 24.4 | Phase report of the previous repository; historical |
| `docs/reports/C4_4_PREPARATION_REPORT.md` | 27.5 | Phase report of the previous repository; historical |
| `docs/reports/C4_IMPLEMENTATION_REPORT.md` | 19.4 | Phase report of the previous repository; historical |
| `docs/reports/C7_C8_C9_FINAL_IMPLEMENTATION_REPORT.md` | 26.8 | Phase report of the previous repository; historical |
| `docs/reports/CODR_DB_VERIFICATION_REQUEST.md` | 11.9 | Approval request about database test runs: local database names, destructive commands and 2 placeholder connection strings |
| `docs/reports/CODR_FINALIZATION_MASTER_PLAN.md` | 32.3 | Draft or workflow document: excluded as instructed (not necessary for the repository). Closing plan that mixes historical and current statements and mentions local database names 4 times; edit before adding; referenced by 2 staged documents |
| `docs/reports/CODR_FINAL_RELEASE_REPORT.md` | 11.8 | Interim release report; superseded by `docs/PROJECT_STATUS.md` |
| `docs/reports/GITHUB_UPLOAD_MANIFEST.md` | 6.0 | Upload procedure that goes stale at the first commit |
| `prototypes/landing/l3-1440-ar.png` | 90.3 | Early full-page capture (1440x1377); superseded by the final series |
| `prototypes/landing/l3-1440-tr.png` | 116.4 | Early full-page capture (1440x1429); superseded by the final series |
| `prototypes/landing/l3-390-ar.png` | 69.2 | Early full-page capture (390x1807); superseded by the final series |
| `prototypes/landing/l3-focus.png` | 18.3 | Early crop of a focus state (900 x 200); superseded by the final series |
| `prototypes/landing/l4-1440-ar.png` | 20.7 | Early capture of the navigation bar (1440x260); superseded by the final series |
| `prototypes/landing/l4-1440-tr.png` | 28.2 | Early capture of the navigation bar (1440x260); superseded by the final series |
| `prototypes/landing/l4-390-ar-open.png` | 11.6 | Early capture of the navigation bar (390x520); superseded by the final series |
| `prototypes/landing/l4-390-closed.png` | 9.0 | Early capture of the navigation bar (390x200); superseded by the final series |
| `prototypes/landing/l4-390-open.png` | 13.2 | Early capture of the navigation bar (390x520); superseded by the final series |
| `prototypes/landing/l4-768.png` | 15.3 | Early capture of the navigation bar (768x200); superseded by the final series |
| `prototypes/landing/l6-1024-ar.png` | 70.1 | Intermediate width (1024 x 900) that the final series does not use |
| `prototypes/landing/l6-1024-tr.png` | 85.5 | Intermediate width (1024 x 900) that the final series does not use |
| `prototypes/landing/l6-390-ar.png` | 118.6 | Defective full-page capture (14450 pixels tall) |
| `prototypes/landing/l6-390-tr.png` | 141.3 | Defective full-page capture (14797 pixels tall) |
| `prototypes/landing/l91-final-390.png` | 34.9 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l92-final-390-ar.png` | 35.7 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l92-final-390-tr.png` | 37.4 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l93-final-390-ar.png` | 22.4 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l93-final-390-tr.png` | 27.0 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l95-final-390-ar.png` | 32.4 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l95-final-390-tr.png` | 47.6 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l97-final-390-ar.png` | 32.5 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l97-final-390-tr.png` | 40.6 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l98-final-390-ar.png` | 33.5 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l98-final-390-tr.png` | 39.1 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l99-final-390-ar.png` | 30.2 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l99-final-390-tr.png` | 41.4 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9b-final-390-ar.png` | 26.8 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9b-final-390-tr.png` | 35.0 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9c-final-390-ar.png` | 34.2 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9c-final-390-tr.png` | 55.6 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9d-final-390-ar.png` | 48.4 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9d-final-390-tr.png` | 54.9 | Mobile capture (390 x 844), final state; the same series is staged at 1440 pixels; no mobile capture is staged |
| `prototypes/landing/l9e-final-1440-ar.png` | 70.3 | Final-state capture of the FAQ and footer sections at 1440 x 900; no counterpart in the staged series (it stops at l9d); recommended if you add any optional file |
| `prototypes/landing/l9e-final-1440-tr.png` | 93.1 | Final-state capture of the FAQ and footer sections at 1440 x 900; no counterpart in the staged series (it stops at l9d); recommended if you add any optional file |
| `prototypes/landing/l9e-final-390-ar.png` | 17.6 | Mobile capture (390 x 844) of the same FAQ and footer sections |
| `prototypes/landing/l9e-final-390-tr.png` | 22.6 | Mobile capture (390 x 844) of the same FAQ and footer sections |
| `prototypes/landing/tests/run-all.js` | 3.5 | Needs 24 test suites that are not in the repository, so it cannot run from a clone; mentioned only in a comment of `.gitignore` |
| `status_report.md` | 18.0 | Calls itself a temporary file; early-November status, superseded by `docs/PROJECT_STATUS.md` |

## 4. Security findings

The exact final index was scanned again (the committed tree equals it) by reading the blobs, not the working files. No value was printed.

| Check | Result |
|---|---|
| Tracked paths with a forbidden name (`.env`, key, certificate, dump, backup, database, log, outbox, build output, `node_modules`, generated client) | None. The only `.env`-like path is `apps/api/.env.example` |
| Private keys; AWS, GitHub, npm, Slack, Google and Stripe tokens; JWTs; Bearer literals of 20 or more characters | None |
| Windows or user-profile paths; the owner's name or handle | None |
| Resend-style literals | 5 lines, all `re_made_up…` test values |
| URL-with-password lines | 45 lines in 15 files: local, private or reserved hosts with stub or word-list passwords in tests and documentation |
| Credential assignments with a literal | 31 lines in 21 files: translation keys, form-validation code and test passwords |
| Long hex strings | 2, both in tests (one is a fixed fake fixture) |
| IPv4 literals | Loopback, private, documentation ranges, and four public addresses used as spoofed header values in one web test |
| E-mail domains | Reserved `.example`, `.test` and `.invalid` names, plus short invented domains in validation tests; no real person address |
| `apps/api/.env.example` | The two secret-named settings are commented out and empty; no secret value |
| Ignore rules | 49 of 49 probe paths for sensitive files are ignored |
| Hidden characters in `README.md` | None |

The scan is pattern based and is not proof that no secret exists. The real `.env` and platform secrets were never copied into this repository.

### Whitespace and Unicode review

All **111** findings of `git diff --cached --check` were reviewed one by one (they were first 113; two ordinary-source findings were fixed earlier in the audit).

| Findings | File | Review | Action |
|---|---|---|---|
| 11 | `README.md` lines 3 to 7, 76, 77, 98, 99, 318, 335 | Ten end in two spaces, one in four; each is followed by text, so each is an intentional Markdown hard line break | Kept. The check no longer reports them (the rule below) |
| 99 | `apps/api/prisma/migrations/20261108140000_delivery_checklist/migration.sql` | Every flagged line is a CRLF line ending (99 CRLF, no lone CR or LF, no space or tab) | Not touched: Prisma stores a checksum of the raw bytes |
| 1 | `apps/api/prisma/migrations/20261106130000_updated_at_defaults/migration.sql` | A blank line at the end of the file | Not touched, same reason |

**Resolution:** `.gitattributes` now states the policy (`README.md whitespace=-trailing-space`, and `apps/api/prisma/migrations/** whitespace=cr-at-eol,-blank-at-eof`). It changes no byte of any file; afterwards `git diff --cached --check` exits 0 on the whole index. The 15 migration blobs were compared before and after: identical. In `prototypes/landing/serve.js` one blank line holding two spaces was emptied; the two stray blank lines at the end of `ResetPasswordPage.tsx` and `TeamPage.tsx` had already been removed.

**Unicode.** `README.md` contains no bidirectional control character, no zero-width character, no unusual space and no byte-order mark, so there was nothing to change there. Eleven staged text files contain bidirectional controls: **three** had raw override characters (U+202A to U+202E) in code, in the regex that rejects dangerous file names in `apps/api/src/tasks/files.ts` and in two tests that use such a name (`files.test.ts`, `detail.db.test.ts`). They were **not stripped**: each was replaced by the same character written as an escape (`\u202E` and so on). The regex gives the identical verdict for all 65,536 code units (it rejects 44), and the test strings evaluate to identical values; the two tests passed afterwards. The other eight files hold right-to-left **isolates** (U+2066 to U+2069) or marks inside Arabic text or in a sentence that explains them; they are deliberate and were left unchanged.

## 5. Test and build results

**Environment.** Windows 11 Pro 10.0.26200, Node v26.10.0, npm 11.19.1, Git 2.55.0, Docker 29.9.2 with `postgres:17-alpine` (PostgreSQL 17.11). Free RAM was 2.17 GB at the start (above the 2 GB limit) and 2.34 to 3.33 GB before each suite; suites ran one after the other, never together, with at most two test workers.

**Method.** The checks ran on a throw-away export of the **exact index** (`git checkout-index`, outside the repository, in a short path because long paths are disabled on this machine). It was byte-identical to the index (538 of 538 files), and the tree of the commits equals the tested index. No package was installed from the network: the already installed `node_modules` of the original project were copied in; their versions and integrity hashes equal the two lock files for every non-optional package (API 335 of 397 entries, web 225 of 250; the rest are optional binaries for other systems). Exit codes were captured directly from each command.

| # | Check | Command | Exit | Result |
|---|---|---|---|---|
| 1 | Prisma client | `prisma generate` (opens no connection) | 0 | Prisma Client 7.10.1 generated |
| 2 | API type check | `tsc -p tsconfig.json --noEmit` | 0 | no output |
| 3 | API lint | `eslint .` | 0 | no output |
| 4 | API unit tests | `vitest run --maxWorkers=2` | 0 | 35 files, **1,205 passed**, 1 skipped, 27 s |
| 5 | Web type check | `tsc -p tsconfig.app.json --noEmit` and `tsc -p tsconfig.node.json --noEmit` | 0 and 0 | no output |
| 6 | Web lint | `eslint .` | 0 | no output |
| 7 | Web unit tests | `vitest run --maxWorkers=2` | 0 | 56 files, **1,311 passed**, 141 s |
| 8 | Production build and Pages | `npm run build:pages` | 0 | 269 modules; `dist-pages` has 44 files; the identity previews, `serve.js`, `primitives.html`, screenshots and the test runner are not in the output |
| 9 | Database tests, main suite | `vitest run --config vitest.db.config.ts` | 0 | 33 files, **820 passed**, 673 s |
| 10 | Database test RC-2 | `vitest run --config vitest.rc2.config.ts` on its own file | 0 | 1 file, **56 passed**, 21 s |

Totals: **3,392 tests passed, 0 failed, 1 skipped.** The skipped test (`apps/api/src/mail/mail.test.ts`) is `it.skipIf(process.platform === 'win32')`, a check of POSIX file permissions that cannot apply on Windows. The unit and database counts equal the figures recorded earlier (API 35 files and 1,205 tests, web 56 files and 1,311 tests). The database runs cover all **34** database test files; before this report, three of them (the two migration trials and the review-link API test) had never been run, and the review-link migration had not been applied to any database.

Messages that are not failures: jsdom prints "Not implemented: navigation to another Document" in some web tests; the `pg` library prints a deprecation warning (`client.query()` called while another query runs; removed in `pg@9`), which is a limitation to fix before upgrading `pg`.

## 6. Database safety

| Rule | What was done |
|---|---|
| Only a newly created, isolated temporary database | A **new container** `codr-final-tmp-pg` (image `postgres:17-alpine`) with its own anonymous volume, published only on `[::1]:5432`. The test guard of the project accepts only `127.0.0.1`, `localhost` or `::1` on port 5432, and the port on `127.0.0.1` belongs to the existing container, so the IPv6 loopback address was the only way to reach a different server |
| Never an existing CODR, Demo or W2 database | Before any test, a host-side check proved which server answered: its databases were only `codr` and `postgres` (the existing server holds the Demo databases), the application role `codr_app` is not a superuser and does not bypass row-level security. The run was set to abort otherwise |
| No migration against an existing database | `prisma migrate deploy` ran only inside the suites, on the databases they create on the temporary server (`codr_test`, the two migration trials, and one `codr_rc2_run_<32 hex digits>` database). The migration files were not edited |
| Approval by name | `CODR_DB_TEST_TARGET` named exactly the throw-away databases (`codr_test`, `codr_ua3_migration`, `codr_rc1_migration` for the main suite; one random name for RC-2). No `.env` was read |
| Passwords | Random 128-bit values made in memory for this run only, never printed or written to a file; they died with the container. Test output was scanned: no connection string appears in it |
| Cleanup | The suites dropped the databases they created (after the runs the server held only `codr` and `postgres`); then the container was removed with its volume (`docker rm -fv`); no temporary container remains |
| The existing container | `codr-api-db-1` was **not stopped, restarted, connected to or changed**: its status (`Up 2 days (healthy)`), its start time (2026-11-28T08:58:32Z), the volume list and the container list are identical before and after |
| Existing data | Preserved. Nothing was dropped, truncated or written outside the temporary server |

## 7. Other checks of this pass

- **Lock files** are consistent with their `package.json` files (exact pins, 647 locked packages, every one from `registry.npmjs.org` with an integrity hash, no credential in any URL). A finding that needs a decision: `engines.node` says `>=22.12.0`, but the locked tools need Node 22.13.0 (API) and 22.22.2 (web, because of `react-router` and `jsdom`). npm only warns; the value was not changed.
- **Static checks:** 16 JSON files parse, 15 JavaScript files pass `node --check`, 228 TypeScript files parse; the type check above covers types for both apps.
- **Staging report** `docs/GITHUB_STAGING_REPORT.md` is committed as the record of the audit that came before the first commit. Its numbers (531 staged, 69 untracked) describe that earlier state; a note at its top points to this report.

## 8. GitHub

**Result: pushed to a private repository.** URL: https://github.com/nabilaktalati23/CODR

| Step | Result |
|---|---|
| Account | `nabilaktalati23`, numeric id 340771960, the id inside the commit e-mail address |
| Tooling | The GitHub CLI was not installed. The official package `GitHub.cli` 2.106.0 (publisher GitHub, Inc.) was installed with `winget`, which verified the installer hash. It is logged in as `nabilaktalati23` and can be removed with `gh auth logout` |
| First failure | Two earlier attempts through Git Credential Manager (the editor helper, then a browser sign-in) ended at their time limits. The browser flow of that tool redirects to a temporary server on the loopback address (`127.0.0.1:49301` in the owner's case). The attempt had been stopped by its 170-second limit before the owner finished signing in, so the later redirect found nothing listening and the browser showed `ERR_CONNECTION_REFUSED`. Nothing was stored and nothing was left listening |
| Authentication | `gh auth login --web`, the **device flow**: a one-time code typed by the owner at `github.com/login/device`. It uses no local server, so the 49301 problem cannot occur. No token, code or secret was sent to the chat. The token is kept in the Windows credential store; its scopes are `repo`, `read:org` and `gist`. The global Git configuration was not changed |
| Repository | `nabilaktalati23/CODR` **already existed** when checked with the authenticated account: **Private** and empty (no branch, no commit), and the only repository of the account. It had been created earlier by the owner. **No repository was created by this work and no duplicate exists** |
| Remote | `origin` is `https://github.com/nabilaktalati23/CODR.git` (no credential in the URL); `main` tracks `origin/main`, 0 commits ahead and 0 behind |
| Push | `git push -u origin main`, **no force**, with the `gh` credential helper supplied for that one command only. Exit code 0, `[new branch] main -> main` |
| GitHub `main` against local `HEAD` | Both `57a1dbdbb5f59cf52c3989a5156c7b86f8fa238c` (the 11th commit): equal |
| Commits on GitHub | 11, the identical list in the same order as `git log` |
| Files on GitHub | 539 blobs, tree not truncated; the tree hash `7845741cce310a6992a741d81c2d1ab6da4d299f` equals the local one |
| Visibility | **PRIVATE** (`isPrivate: true`), default branch `main` |

The 12th commit (this update) was pushed after this text was written, also without force. To check it at any time: `git ls-remote origin main` must print the same hash as `git rev-parse HEAD`.

## 9. Remaining limitations

- **Not production ready.** Project Vault, Change Requests and the client's review screens do not exist (`docs/PROJECT_STATUS.md`). E-mail is a stub plus the Resend provider and was never sent to a real mailbox.
- **Not verified in any form:** the signed-in application in a real browser against a real API, the landing's browser scenarios after the latest login-page change (the 39 scenarios of 2026-11-25 were not re-run), mail delivery, any deployment (Cloudflare Pages, Railway), accessibility, load, security testing by a third party.
- **Platform:** every test ran on Windows. The tests were not run on Linux or macOS and no fresh `git clone` followed by `npm ci` was executed; the tested tree equals the committed tree, and the lock files are consistent, but a clean-clone run is still worth doing on the build machine.
- **Decisions waiting for the owner:** the `engines.node` value (section 7); the optional files that stay untracked, in particular `l9e-final-1440-ar.png` and `l9e-final-1440-tr.png` (the FAQ and footer captures, which complete the staged screenshot series) and the 390-pixel mobile captures; the four draft or workflow documents (excluded as instructed); the translation review sheet (stale, regenerate it if the D-09 review is to continue); the landing's `login.html` prototype is published by the Pages build; Google Fonts are loaded from Google by the landing and by the identity previews; the icons have no recorded origin; no LICENSE (not added, as instructed).
- **Code notes:** the `pg` deprecation warning; the browser-only demo store `apps/web/src/api/demo` is not used by the application; the `rc2-run.ps1` script that starts the RC-2 test is kept outside the repository (the commands it runs are in `apps/api/README.md`).
- **Housekeeping:** the 63 untracked files remain in the working folder; the temporary export and the copy of `node_modules` outside the repository were deleted after the run. The GitHub CLI (version 2.106.0) was installed on this machine and is signed in as `nabilaktalati23`; run `gh auth logout` to sign out.

## 10. How to repeat the checks

On a machine that may install packages, from a clean clone: `npm ci` in `apps/api` and in `apps/web`; in `apps/api` run `npm run db:generate`, `npm run typecheck`, `npm run lint`, `npm run test:run`; in `apps/web` run `npm run typecheck`, `npm run lint`, `npm run test:run`, `npm run build:pages`. For the database tests follow only the guarded procedure of `apps/api/README.md` against a throw-away server (never `npm run test:db`, which now refuses to run).
