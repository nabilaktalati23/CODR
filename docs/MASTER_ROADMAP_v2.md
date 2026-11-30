# CODR — MASTER ROADMAP (v2.0)

**Date:** 2026-11-04 · **Coexists with:** docs/MASTER_ROADMAP.md v1.0 (kept unchanged)
**Sources:** README.md v1.0 (product source of truth) · CLAUDE.md (workflow rules) · docs/CURRENT_TASK.md · WINDOWS_SETUP.md · owner decisions (Şantiye identity, 6-phase order, TR/EN/AR).
**Status:** PLANNING ONLY. Nothing here is implemented or tested unless the Session Log says so with evidence.
**Languages:** product UI = Turkish (`tr-TR`, default) + EN + AR · owner communication = Arabic (Shami) · this file = English for Claude Code.
**Repository note:** `references/`, `prototypes/walkthrough/` and `docs/ui-audit/` are local-only materials and are **not part of the GitHub copy**. Mentions of them below are historical and point to nothing in this repository.

---

## 0. How Claude Code uses this file (binding)

1. **One component per session.** Pick the next `Not started` ID whose dependencies are `Approved`. Never start two IDs together.
2. **Before any work**, reply with the task header (§0.2) and wait for the owner's explicit "approved / ابدأ <ID>".
3. **Read the minimum.** Open `docs/CURRENT_TASK.md`, the relevant section of this file, and only the files listed in the component's *Scope*. No whole-repo scans, no `node_modules`, no generated output (`prototypes/walkthrough/*/out`, `stills`, `frames`).
4. **Smallest diff.** Edit only files in *Scope*. Anything else → explain why and ask first. Package installs, schema migrations, renames, destructive ops → always ask.
5. **Verify for real.** Run the listed checks. Browser QA at 390 / 768 / 1024 / 1440 when a browser tool exists. Anything not executed is reported as `Not tested` with the reason.
6. **Stop.** Deliver the report (§0.3), update `docs/CURRENT_TASK.md`, wait. After owner approval → one git commit for that component → only then the next ID.
7. **Honesty.** *(Updated by owner decision 2026-11-04 — see `docs/design-decisions.md` §2: the landing page carries NO "Demo / demo data" badge or wording; its visuals show the product UI as finished, with illustrative sample content that is never presented as real customers or results.)* A decorative button is never a "done" feature. No claims of supervisor approval, performance numbers or passed tests without evidence; when the page is presented, say plainly that the backend is not built yet.
8. **Approved means approved for that component only.** "حلو" about a screenshot ≠ approval of behavior. Re-editing an approved component sets it back to `Needs changes`.

### 0.1 Status legend
`Not started` · `Planning` · `Awaiting approval` · `Implementing` · `Testing` · `Needs changes` · `Approved` · `Blocked` · `Frozen (LATER)`

### 0.2 Task header (send before work)
```text
Task ID:        <e.g. L3>
Goal:           <one testable sentence>
Depends on:     <IDs, all Approved?>
Read:           <exact paths>
Edit:           <exact paths>
Exclusions:     <what will NOT be touched>
Approach:       <3–6 short steps>
Acceptance:     <from this file>
Checks:         <commands + browser actions>
Status:         PLAN ONLY — awaiting approval
```

### 0.3 Completion report (send after work, then STOP)
```text
[CODR TASK REPORT]
ID / Outcome:   <ID> — <one sentence>
Changed files:  <paths>
Verified:       <exact commands and browser actions actually executed>
Not verified:   <what and why>
Visuals:        <desktop/mobile screenshot paths>
Risks:          <brief>
Status:         Awaiting owner approval — STOP
Next proposed:  <ID> (DO NOT START)
```

---

## 1. Binding product constraints

| # | Constraint | Source |
|---|---|---|
| 1 | Small software agencies, max **15 employees**, enforced server-side | README §1.4 |
| 2 | **Multi-tenant** platform (owner decision D-11=B, 2026-11-06): shared app + DB, companies isolated by `company_id`, mandatory isolation tests; **Platform Admin** console; no marketplace, no payment/billing processing | README §1.4, docs/decisions.md |
| 3 | Roles: **Owner/Admin**, **PM/Team Leader** (one role), **Developer** | README §2 |
| 4 | External client has **no account**: scoped, expiring, revocable link to **one Release or one Change Request** | README §2.4, §3.5 |
| 5 | **No AI/LLM inside CODR MVP** | README §1.4 |
| 6 | Only PM approves tasks. `İncelemede` ≠ Done. Developer cannot self-approve | README §3.2 |
| 7 | `%100 görev` ≠ `Teslime hazır` (separate Delivery Checklist) | README §3.4 |
| 8 | Client decision bound to an **immutable Release snapshot**. CR approval ≠ approval of the next release | README §3.4–3.6 |
| 9 | Permissions enforced on the **backend** (middleware + service + ownership + scope + negative tests). Hiding UI is never enough | README §2.5 |
| 10 | Messages, Leave Requests, Presence = **LATER**. They never block or precede the core path | README §4 |
| 11 | Full academic implementation requires **owner confirmation of supervisor approval** (currently UNCONFIRMED). UI prototypes are allowed if labeled Demo | README §1.5 |
| 12 | Core chain: **Auth → Project → Task → PM Review → Readiness → Release → Client → Change Request → Vault** | README §3 |

---

## 2. Design system — Şantiye (owner-approved)

To be recorded formally in `docs/design-decisions.md` at task **P0-1** before any UI code.

| Group | Decision |
|---|---|
| Mode | **Light only. No dark mode.** `color-scheme: light`; no `prefers-color-scheme: dark` rules |
| Core colors | Petrol `#0E3B3F` (primary ink/structure) · Orange `#FF6A13` (single accent: primary CTA, active, focus) · Concrete Gray `#E7EAE8` (surfaces/borders) · Background `#F8F9F7` |
| Derived scale | Petrol tints/shades, Orange hover/pressed/soft-bg, neutral steps between `#F8F9F7` and `#0E3B3F` — generated in P0-1, contrast-checked (WCAG AA for text) |
| Semantic | ok / warn / bad / info + soft backgrounds; area colors Frontend / Backend / Veritabanı / Test — defined in P0-1, never conflicting with Orange's accent role |
| Shape | Geometric, near-sharp corners (radius 0–4px), 1px Petrol/Concrete borders, flat offset shadow, orange corner-notch motif, subtle grid backdrop |
| Typography | Arabic: **IBM Plex Sans Arabic** (`:lang(ar)`). Latin display/body/mono: default = existing kit (Bricolage Grotesque / Nunito Sans / IBM Plex Mono) — **confirm in D-02** |
| Spacing / grid | 8px base · 12-col grid · breakpoints 390 / 768 / 1024 / 1440 |
| Motion | Fast and functional: ~120–240ms, ease-out, `transform`/`opacity` only, every motion tied to a purpose (feedback, state change, orientation). Full `prefers-reduced-motion` fallback. Proposed values, finalized in P0-1 |
| Turkish rules | `lang="tr"`, locale-aware uppercase (İ/ı), `tr-TR` dates/numbers via `Intl` |
| Existing visual reference | `prototypes/walkthrough/stage-b0/` (local only, not in the GitHub copy; kit.css, pages.css, 10 screens) — reference only, not copied blindly |

---

## 3. i18n architecture (cross-cutting)

- Files `tr.json` (source of truth), `en.json`, `ar.json`; keys namespaced (`nav.*`, `hero.*`, `story.*`, `dash.*`, `task.*`, `delivery.*`, `review.*`, `errors.*`).
- **`dir="ltr"` always, including Arabic** (owner decision). Only font and `lang` change. No RTL CSS.
- Fallback: requested locale → `tr`. Missing-key warning in dev.
- EN/AR carry `"_draft": true` until the owner reviews them (README forbids unreviewed machine translation as final).
- Status labels and enums are keys, never literals. Server errors (Phase 6) return codes mapped to keys.
- Language choice persisted per viewer (try/catch around storage). Switching never reloads or loses state.

---

## 4. Phase map

| Phase | Name | Nature | Entry gate |
|---|---|---|---|
| **P0** | Decisions & records | docs only | — |
| **P1** | Landing page: design system, navbar + TR/EN/AR, hero, storytelling flow | static prototype (HTML/CSS/JS, Demo) | P0 approved |
| **P2** | App foundation + role dashboards (Owner / PM / Developer) + communication | React UI on Demo data via `api` seam | P1 approved + D-01 stack decision |
| **P3** | Project & task engine: Blueprint, Modules, Kanban, Task Drawer, PM Review | React UI on Demo data | P2 core approved |
| **P4** | Delivery Readiness Map + statistics | React UI on Demo data | P3 approved |
| **P5** | Releases, external client review, Change Requests, Project Vault | React UI on Demo data | P4 approved |
| **P6** | Backend integration: real auth, DB, API, permissions, tests, deploy | full-stack, vertical slices | P5 approved + **supervisor confirmation** |

**Phases 2–5 rule:** every screen reads data only through `src/api/*` functions with typed contracts and labeled fixtures. No screen imports fixtures directly. Phase 6 replaces the adapter, not the screens. Each phase ends with a **Screen→API needs** note that feeds Phase 6.

---

## P0 — Decisions & records (no application code)

| ID | Deliverable | Acceptance | Status |
|---|---|---|---|
| P0-1 | `docs/design-decisions.md`: Şantiye tokens (§2) with derived scale, contrast table, motion values, no-dark-mode rule | Owner approves tokens; contrast measured | Not started |
| P0-2 | i18n decision record (TR default, EN/AR drafts, LTR-only Arabic, font per locale) | Owner approves | Not started |
| P0-3 | Decision log `docs/decisions.md` with open items D-01…D-10 (§10) | Created, nothing marked decided without owner words | Not started |
| P0-4 | Supervisor status entry (DS-14): only the owner's own confirmation, with date and wording | Never filled by assumption | Not started |
| P0-5 | Update `docs/CURRENT_TASK.md` to point to this roadmap | Done after owner approval of v2.0 | Not started |

---

## P1 — Landing page (Demo prototype)

**Location:** `prototypes/landing/` (new, isolated). **Stack:** plain HTML/CSS/JS, zero runtime dependencies. A tiny dependency-free static server only if `fetch` of JSON requires it (ask first).
**Hard rule:** every scroll section matches the Hero's Şantiye quality: corner-notch cards, Petrol borders, flat shadows, grid backdrop, mono data type, purposeful entrance motion. Never plain text blocks.

| ID | Component | Contents | Acceptance | Status |
|---|---|---|---|---|
| L1 | Tokens & base | `tokens.css`, `base.css`, font loading (incl. IBM Plex Sans Arabic), reset, focus-visible style, reduced-motion base | Tokens match P0-1 exactly; no console errors | Not started |
| L2 | i18n engine | `i18n.js`, `tr/en/ar.json` skeletons, `data-i18n` binding, persistence | Switching changes text + `lang` only; `dir` stays `ltr`; AR font renders | Not started |
| L3 | Primitives (landing subset) | Button (primary/outline/ghost), Badge, Card (notch), Tag, Section header (DemoBadge removed 2026-11-04) | All states: hover/focus/active/disabled; keyboard reachable | Not started |
| L4 | Navbar + Language Switcher | Logo, anchors (Özellikler · Akış · Teslimat · Güvenlik), TR\|EN\|AR switcher always visible, `Giriş Yap`, mobile menu (Esc, focus trap, `aria-expanded`), scroll-state style | Keyboard-complete; no overflow at 4 widths; three languages fit | Not started |
| L5 | Hero — structure & copy | Eyebrow, H1, subtitle, CTAs (`Giriş Yap` orange solid, `Nasıl Çalışır?` Petrol outline), two copy options for owner choice | Responsive stacking; no clipping in TR/EN/AR | Not started |
| L6 | Hero — geometric product mock | Static Şantiye mock of the app + three feature tiles (Hazır Şablonlar · Teslimat Haritası · Müşteri İncelemesi) | Readable at 390; no Demo badge or wording (owner decision 2026-11-04) | Not started |
| L7 | Hero — motion | Entrance + one functional micro-interaction | Reduced-motion fallback verified; no layout shift | Not started |
| L8 | Story scaffold | Shared section layout, 01–08 step rail, manual scene nav, scroll linkage **without scroll trapping** | Works with keyboard; reduced-motion = static stacked scenes | Not started |
| L9.1 | Scene 01 — Planla (Blueprint) | Hazır Şablon vs Modül Seçimi | No Demo badge or wording; no AI wording | Not started |
| L9.2 | Scene 02 — Modüller | Module grid copied into a project; template unchanged | | Not started |
| L9.3 | Scene 03 — Geliştir (Görevler) | Mini Kanban + manual assignment | | Not started |
| L9.4 | Scene 04 — Yönetici Onayı | `İncelemede ≠ Tamamlandı`; approve / return with reason | | Not started |
| L9.5 | Scene 05 — Teslimat Haritası | Readiness matrix; `%100 görev ≠ teslime hazır` | | Not started |
| L9.6 | Scene 06 — Müşteri Onayı | Scoped link, no account, expiry; Onayla / Revizyon İste / Reddet | No "legal signature" claim | Not started |
| L9.7 | Scene 07 — Değişiklik Talebi | Out-of-scope request, manual estimate, separate v1.1 | | Not started |
| L9.8 | Scene 08 — Proje Arşivi | Read-only history of releases and decisions | | Not started |
| L10 | Roles section | Owner / PM / Developer + "client has no account" | Matches README §2 | Not started |
| L11 | FAQ | Honest claims only, no Jira-superiority statements | Owner reviews copy | Not started |
| L12 | Footer | Real links only; unbuilt targets → `Yakında` | No dead ends | Not started |
| L13 | `Giriş Yap` page (Demo) | Form, loading/error states, invite-only note, no real auth | Clearly labeled prototype | Not started |
| L14 | 404 / `Yakında` states | Şantiye-styled | | Not started |
| L15 | Landing final QA | 4 widths × 3 languages, keyboard, reduced motion, console, measured performance with stated environment | Evidence recorded in Session Log | Not started |

---

## P2 — App foundation, role dashboards, communication

### P2.0 Foundation (required before any dashboard)

| ID | Component | Contents | Acceptance | Status |
|---|---|---|---|---|
| F0 | Frontend stack decision (D-01) | Short comparison; proposed React + TypeScript + Vite + React Router; styling via plain CSS modules or Tailwind (choose one) | Owner approves; package list approved before install | **Done 2026-11-06** (D-01 + package list approved by the owner) |
| F1 | Scaffold `apps/web` | Minimal app, lint, typecheck, test runner (Vitest), one smoke test | `typecheck` + `test` pass and are shown | **Done 2026-11-06 — approved by the owner** (typecheck, lint, 2 tests and build executed and passing; see CURRENT_TASK) |
| F2 | Port tokens + i18n | Reuse P1 tokens/JSON; `useT()` hook; LanguageSwitcher component | Same tokens as P1, three languages switch | **Done 2026-11-06 — approved by the owner** (31 Vitest tests + 12 real-browser checks; see CURRENT_TASK) |
| F3 | Primitive library (one batch per session) | F3a Buttons/Inputs/FormField · F3b Select/Combobox/Checkbox/Toggle · F3c Badge/Status/AreaTag/Avatar · F3d Card/Tabs/Table/Pagination · F3e Dialog/Drawer/Toast/Menu/Tooltip · F3f Progress/SegmentBar/Donut/Timeline | Each batch: all states, keyboard, focus trap where relevant | **F3a done and approved 2026-11-06**; **F3b done and approved 2026-11-06**; **F3c done and approved 2026-11-06**; **F3d done and approved 2026-11-06**; **F3e1 (Dialog/Drawer) done and approved 2026-11-06**; **F3e2 (Menu/Tooltip/Toast) done and approved 2026-11-06**; **F3f (Progress/SegmentBar/Donut/Timeline) done and approved 2026-11-06** |
| F4 | State screens | Loading/Skeleton, Empty, Error, Forbidden (403), NotFound, ExpiredLink | Reusable, i18n'd | Not started |
| F5 | `api` seam + fixtures | `src/api/` typed functions; `src/demo/fixtures/` (labeled); simulated latency/error toggles for testing states | No screen imports fixtures directly; (a fixtures badge inside the app is undecided — the 2026-11-04 no-Demo decision covers the landing page only, revisit in P2) | **Done 2026-11-06 (awaiting owner approval)** — companies only (list/get/create/resend invitation); more endpoints with their screens |
| F6 | Demo role switcher | Dev-only control to view as Platform Admin/Owner/PM/Developer (labeled `Demo rolü`); replaced by real session in Phase 6 | Not shippable; clearly marked | Not started |
| F7 | App Shell — layout | `AppLayout`, responsive grid, content scroll | 4 widths | Not started |
| F8 | App Shell — Sidebar | Role-aware groups (§6), active/focus, collapse to icons, mobile drawer, keyboard | No navigation loss on mobile | Not started |
| F9 | App Shell — Topbar | Breadcrumb, search (disabled until real), notifications bell, avatar menu, language switcher | Disabled items look disabled, not broken | Not started |

### P2.1 Role dashboards (`Genel Bakış`)

| ID | Dashboard | Widgets | Data rule | Status |
|---|---|---|---|---|
| D1 | **Owner** | `KpiRow` (active projects, pending reviews, overdue, ready releases) · `ProjectProgressTable` · `TeamCapacity` (`n / 15`) · `OverdueWidget` · `RecentActivity` | Company-wide: every project of the company (D-17) | Not started |
| D2 | **PM** | `MyProjectsKpi` · `ReviewQueueWidget` · `OverdueWidget` · `AreaProgress` (Frontend/Backend/Veritabanı/Test) · `UpcomingReleases` | Projects the PM manages or is a member of (D-17) | Not started |
| D3 | **Developer** (`Görevlerim` home) | `MyOpenTasks` · `ReturnedForRevision` (with PM reason) · `UpcomingDue` · `InReviewList` | Own assignments only; **no productivity scoring, no time tracking** | Not started |
| D4 | Records screens | D4a `Ekip` (MemberTable, InviteMemberDialog, RoleSelect, CapacityMeter) · D4b `Profil` · D4c `Müşteriler` (client = record, no login) · D4d `Ayarlar` | Owner-only where README says | Not started |
| D5 | Notifications (SHOULD, basic) | Bell list: assigned / returned / approved / client decided | Basic only; no push/real-time | Not started |
| D6 | Dashboard QA | Each role × 4 widths × 3 languages; all state screens reachable | Evidence recorded | Not started |
| SA1 | **Platform Admin** — overview (`Platform Yönetimi`) | KPIs: companies, active / frozen / expired, subscriptions ending soon, seats used | Demo data via `api`; 4 widths × 3 languages | Not started |
| SA2 | Platform Admin — companies list | Status, subscription dates, members `n / 15`, actions | Filters + empty/error states | Not started |
| SA3 | Platform Admin — company detail | Dates, status history, first Owner/Admin, seat cap, activity | Read-only view of company data limited to metadata | Not started |
| SA4 | Platform Admin — new company wizard | Company name, first Owner/Admin e-mail, seat cap ≤ 15, subscription dates, language | Validation; cap never above 15; no password field (activation link only) | Not started |
| SA5 | Platform Admin — freeze / activate dialogs | Reason + plain explanation of the effect | Keyboard + focus trap | Not started |
| SA6 | Platform Admin — contact inbox (`Gelen Mesajlar`) | Messages sent from `iletisim.html` | List/detail/empty states on Demo data | Not started |
| SA7 | Platform Admin — audit log | Who did what and when (create, freeze, activate, resend link) | Filter by company/action | Not started |
| SA8 | Account screens (UI only) | Activation page (set password from one-time link), password reset request/confirm, expired-link state | Identical response on reset request; expired/used link state | Not started |

### P2.2 Communication — **Frozen (LATER)** until decision D-03 records a scope change

| ID | Component | Contents | Guardrails | Status |
|---|---|---|---|---|
| M1 | `Mesajlar` spec | 1:1 messages between employees of the same company only; no client chat | Spec only, no code | Frozen (LATER) |
| M2 | `Mesajlar` UI (Demo) | Conversation list, thread, composer, empty state | Never blocks P3–P6 | Frozen (LATER) |
| M3 | `İzin Talepleri` spec | Request, approver (Owner/PM), statuses | Spec only | Frozen (LATER) |
| M4 | `İzin Talepleri` UI (Demo) | Request form, list, approve/reject | Not linked to productivity | Frozen (LATER) |
| M5 | Presence / last seen | — | Privacy-first; never a productivity metric | Frozen (LATER) |

---

## P3 — Project & task engine

| ID | Component | Contents | Business rules | Status |
|---|---|---|---|---|
| E1 | `Projeler` list | ProjectList, ProjectCard, ProjectFilter, pagination | Role-scoped | Not started |
| E2 | New project — basics | ProjectBasicsForm (name, client, PM, dates) | Validation states | Not started |
| E3 | New project — mode chooser | `Hazır Şablon` vs `Modül Seçimi` | No AI wording anywhere | Not started |
| E4 | Blueprint catalogue | Web App / E-Commerce / Admin Dashboard cards + BlueprintPreview | Static system library | Not started |
| E5 | Module picker | Landing/Hero, Authentication, User Management, Backend API, Database, Catalog, Payment, Dashboard, Testing, Deployment; add/remove/reorder | Copy into project; source template unchanged | Not started |
| E6 | Task template editor | Title, priority, area, acceptance criteria, simple dependencies, due date | PM edits freely before publish | Not started |
| E7 | Manual assignment | AssignmentTable filtered by specialty | No auto-assign | Not started |
| E8 | Publish plan | PublishPlanDialog, lock policy summary | Incomplete plan cannot publish | Not started |
| E9 | Project Hub shell | ProjectHeader + tabs `Genel Bakış · Modüller · Görevler · Ekip · Dosyalar · Teslimat · Sürümler` | One shared project scope | Not started |
| E10 | Task list view | TaskListView + FilterBar (status/assignee/module/area) + List/Kanban toggle | No duplicates after updates | Not started |
| E11 | Kanban — layout | Columns `Yapılacak · Devam Ediyor · İncelemede · Tamamlandı`; mobile column switcher | Decide mobile pattern before drag | Not started |
| E12 | Kanban — movement | Drag-and-drop + keyboard "move to…" menu, via `api` | Developer cannot move to `Tamamlandı`; blocked moves show reason | Not started |
| E13 | Task Drawer — read | Description, acceptance criteria, assignee, area/module, activity timeline | Esc closes, focus returns | Not started |
| E14 | Task Drawer — actions | Minimal comments, attachments (Demo), `İncelemeye Gönder` (Developer) | Attachment type/size shown | Not started |
| E15 | PM Review queue + detail | ReviewQueue, ReviewDetail, `Onayla` → Tamamlandı, `Geri Gönder` dialog (reason mandatory) → Devam Ediyor | Only PM/Owner of that project | Not started |
| E16 | Engine QA | Full Demo walk: create → assign → move → review → approve/return | Rules visibly enforced in UI (backend in P6) | Not started |

---

## P4 — Delivery Readiness Map & statistics

| ID | Component | Contents | Rule | Status |
|---|---|---|---|---|
| R1 | Progress rules spec | Definition of each metric (approved-only Done, area grouping, overdue) | Written before charts | Not started |
| R2 | Project overview stats | AreaProgressCharts, StatusDistribution, ReviewAndOverdue | Done counts **approved** tasks only | Not started |
| R3 | `DeliveryReadinessMap` | Module × {tasks approved, tests, docs, files, deploy link} matrix with cell states | Independent of task % | Not started |
| R4 | Checklist editor | Add/edit/required flag/evidence link per item | | Not started |
| R5 | Readiness gate + blocking reasons | ReadinessDonut, BlockingReasonsList ("why not ready") | 100% tasks + missing checklist = **not ready** | Not started |
| R6 | `Teslimat Merkezi` | Cross-project view: candidates, blockers, upcoming | Role-scoped | Not started |
| R7 | P4 QA | Edge cases: 100% tasks/incomplete checklist; empty project; long module names in 3 languages | Evidence recorded | Not started |

---

## P5 — Releases, client review, Change Requests, Vault

| ID | Component | Contents | Rule | Status |
|---|---|---|---|---|
| V1 | `Sürümler` list + draft | ReleaseList, ReleaseDraftForm (version, feature summary, checklist state) | Draft only when readiness allows | Not started |
| V2 | Release assets | ReleaseAssetPicker: internal vs **published** scope | Only published reach the client | Not started |
| V3 | Publish snapshot | PublishSnapshotDialog (irreversible warning) | After publish: edits need a new version | Not started |
| V4 | Release Passport | Version, contents, decision, timestamps | Visual "document reveal" motion optional (REF-05 idea, no payment imagery) | Not started |
| V5 | `Müşteri İncelemeleri` | ReviewLinkTable (active/expired/revoked/decided), CreateLinkDialog (scope + expiry), Revoke, DecisionTimeline | Expiry default = D-06 | Not started |
| V6 | External `Teslimat İncelemesi` | ClientReviewLayout (minimal brand, no staff names/internal comments), ReleaseSummary, PublishedFileList, ExpiryBanner | Separate layout, no app shell | Not started |
| V7 | Client decision panel | `Onayla` · `Revizyon İste` · `Reddet` + client name (required) and an optional comment; no e-mail step (D-07) | Not a legal signature | Not started |
| V8 | External states | ExpiredLink, RevokedLink, InvalidLink, AlreadyDecided, Success | All reachable in Demo | Not started |
| V9 | `Değişiklik Talepleri` | ChangeRequestTable, CreateCRForm (type: in-scope Bug / out-of-scope Feature), ManualEstimateFields (no defaults), CRDecisionPanel, LinkedTasksList, TargetReleaseTag (v1.1) | New tasks only **after** client approves that CR; CR approval ≠ v1.1 approval | Not started |
| V10 | External CR review | Reuses V6–V8 pattern scoped to one CR | | Not started |
| V11 | `Proje Arşivi` + Vault | ArchiveList, VaultOverview (requirements log, decisions, passports, approvals), DocumentList, ReleaseHistoryTimeline, AuditLogViewer | Read-only | Not started |
| V12 | Archive / Reopen dialogs | ArchiveProjectDialog, ReopenProjectDialog (authorized, audited) | Archive never deletes | Not started |
| V13 | UI-complete QA + Screen→API document | Full Demo journey Owner → PM → Dev → Release → Client → CR → Vault; `docs/screen-api-needs.md` finalized | Input for P6 | Not started |

---

## P6 — Backend integration (real product)

**Entry gate B0:** owner confirms supervisor approval in writing (recorded in P0-4). Without it P6 stays `Blocked`.
**Method:** contract-first, then vertical slices in core-chain order. Each slice = schema → endpoints → permissions → negative tests → swap UI adapter → browser check. Each step is its own session.

| ID | Slice | Contents | Must-pass tests | Status |
|---|---|---|---|---|
| B1 | Architecture decisions (D-04) | Business rules + permission matrix frozen; ERD; API contract families; Modular Monolith boundaries; Node + Express + TS, PostgreSQL + Prisma, Zod, Vitest + Playwright, Docker (proposed) | Owner approves | Blocked |
| B2 | Scaffold `apps/api` + DB | Health endpoint, migrations setup, `.env.example`, no secrets in git | Boots locally; migration runs | Blocked |
| B3 | Auth | Users/Sessions/Invitations, password hashing, secure cookie session, CSRF per architecture, rate limits, logout revokes, invite expiry | Correct/incorrect login; no access without session; expired/duplicate invite rejected | Blocked |
| B4 | Shell on real session | Replace F6 demo role switcher with session; ProtectedRoute; real 403 | Unauthenticated → redirect | Blocked |
| B5 | Company / Members / Clients | Settings, memberships, **15-member cap server-side**, clients as records | 16th member rejected; no client login | Blocked |
| B6 | Projects / Templates / Modules | Project scope isolation, clone service | Template unchanged after edits; a PM who neither manages nor is a member of a project cannot see it (D-17); only the Owner or the project manager edits it (D-18) | Blocked |
| B7 | Tasks / Reviews / Comments / Files | Status transitions, PM approve/return, private file storage, per-download authorization | Developer cannot approve; review ≠ Done; guessed file ID denied | Blocked |
| B8 | Stats / Delivery | Aggregations from DB, checklist CRUD, readiness gate | Approved-only counts; incomplete checklist blocks Ready | Blocked |
| B9 | Releases / Review Links / Decisions | Immutable snapshot transaction; strong random token, **hash stored**, expiry, revoke, single scope, rate limit, no token in logs/referrer | Expired/revoked/wrong-scope sees nothing; decision bound to v1.0 | Blocked |
| B10 | Change Requests | Triage, manual estimate, scoped decision, task creation only after approval, mapping to v1.1 | Rejected CR creates no tasks | Blocked |
| B11 | Vault / Archive / Audit | Read-only archive, audited reopen, audit events for sensitive actions | No leakage by ID; reopen only authorized | Blocked |
| B12 | Communication backend (only if D-03 unfroze M1–M4) | Messages / leave requests | Same-company scope only | Frozen (LATER) |
| B13 | Platform Admin backend (D-11=B) | Companies + manual subscriptions (dates/status, no payments), activation links, freeze/unfreeze with session revocation, seat cap ≤ 15, audit log, contact inbox + public `POST /contact` (validation, rate limit, honeypot, mail) | Company A cannot access company B (isolation tests); frozen company blocked; activation/reset tokens hashed + single-use | Blocked |
| Q1 | Test suites | Unit (invariants), integration (auth/roles/projects), negative access, **E2E full journey** | All executed and reported | Blocked |
| Q2 | UX quality | Accessibility, responsive (360–390/768/1024/1440), Turkish proofread, EN/AR review sign-off, measured performance | Evidence with environment | Blocked |
| Q3 | Ops | Backup/restore exercise, multi-tenant deploy design, Docker + HTTPS example, minimal CI, migration rollback, basic error monitoring | Restore actually tested | Blocked |
| Q4 | Academic handoff | Report matching what was really built, references, recorded evidence, honest live-vs-future demo, owner sign-off | | Blocked |

---

## 6. Role-aware navigation (UX only; backend authorizes in P6)

| Group | Owner | PM | Developer |
|---|---|---|---|
| Çalışma | Genel Bakış · Projeler | Genel Bakış · Projelerim | Görevlerim · Projelerim |
| Teslimat | Teslimat Merkezi · Müşteri İncelemeleri · Değişiklik Talepleri | same, scoped to own projects | — |
| Kayıtlar | Müşteriler · Ekip · Proje Arşivi | Müşteriler · Proje Arşivi | — |
| Hesap | Ayarlar | Profil | Profil |
| LATER | Mesajlar · İzin Talepleri (hidden until D-03) | same | same |

---

## 7. Page inventory

| # | Page | Phase (UI → real) | Roles |
|---|---|---|---|
| 1 | Ana Sayfa (Landing) | P1 | public |
| 2 | Giriş Yap | P1 (Demo) → B3 | public |
| 3 | Davet Kabul / Şifre Sıfırlama (D-08) | B3 | invited user |
| 4 | Genel Bakış — Owner / PM | P2 → B8 | Owner, PM |
| 5 | Görevlerim | P2/P3 → B7 | Developer |
| 6 | Ekip · Profil · Müşteriler · Ayarlar | P2 → B5 | per §6 |
| 7 | Projeler / Projelerim | P3 → B6 | scoped |
| 8 | Yeni Proje Oluştur (wizard) | P3 → B6 | Owner, PM |
| 9 | Proje Detayı (Hub, 7 tabs) | P3–P5 → B6–B11 | scoped |
| 10 | Görevler (List/Kanban) + Task Drawer | P3 → B7 | scoped |
| 11 | PM Review queue/detail | P3 → B7 | PM, Owner |
| 12 | Teslimat Merkezi | P4 → B8 | Owner, PM |
| 13 | Müşteri İncelemeleri | P5 → B9 | Owner, PM |
| 14 | Teslimat İncelemesi (external) | P5 → B9 | token holder |
| 15 | Değişiklik Talepleri (+ external CR review) | P5 → B10 | Owner, PM / token holder |
| 16 | Proje Arşivi / Vault | P5 → B11 | Owner, PM |
| 17 | State pages (403/404/Error/ExpiredLink) | P1/P2 → B4 | all |
| — | Mesajlar · İzin Talepleri | Frozen (LATER) | — |

---

## 8. Proposed repository layout (created only when its phase starts)

```text
CODR/
├── README.md · CLAUDE.md
├── docs/            MASTER_ROADMAP_v2.md · CURRENT_TASK.md · design-decisions.md · decisions.md · screen-api-needs.md
├── references/      REF-01…05 videos + previews (inspiration only; local, not in the GitHub copy)
├── prototypes/
│   ├── walkthrough/ existing B0/B2 material (reference, do not modify; local, not in the GitHub copy)
│   └── landing/     P1
├── apps/
│   ├── web/         P2 onward (React)
│   └── api/         P6 (Express + Prisma)
└── tests/           P6 (integration / E2E)
```

---

## 9. Cross-cutting quality bar (every UI component)

- States: default, hover, focus-visible, active, disabled, loading, error, empty, long content.
- Keyboard order, Esc behavior, visible focus (orange ring), ARIA labels, touch targets ≥ 44px, nothing hover-only.
- Widths 390 / 768 / 1024 / 1440 in **TR, EN and AR** (Turkish and Arabic strings are often longer).
- `prefers-reduced-motion` honored; motion never blocks input or traps scroll.
- No performance claims (60fps, Lighthouse, LCP) without measurement and stated device/browser.
- No fake claims in copy: no "better than Jira", no AI features, no legal-signature language.

---

## 10. Open decisions (record in docs/decisions.md)

| ID | Topic | Default / proposal | Decider |
|---|---|---|---|
| D-01 | Frontend stack + styling approach for P2+ | React + TS + Vite; CSS modules **or** Tailwind | **DECIDED 2026-11-06:** React + TypeScript + Vite + React Router + Vitest; styling **CSS Modules over the landing tokens**. The package list is approved separately at F1 |
| D-02 | Latin fonts alongside IBM Plex Sans Arabic | keep Bricolage / Nunito Sans / Plex Mono | owner |
| D-03 | Unfreeze Messages / Leave Requests (scope change) | Frozen (README: LATER) | owner |
| D-04 | Backend stack, ORM, hosting | Node + Express + TS, PostgreSQL + Prisma | owner after B1 comparison |
| D-05 | Keep backend last, or interleave per phase | Consultant recommends interleaving; current plan keeps P6 last | owner |
| D-06 | Default review-link expiry | **DECIDED 2026-11-13:** default 7 days; the manager picks 3 / 7 / 14 days when creating the link; maximum 30; no extension (a new link is created after expiry); the link closes once the client decides. Full text: `docs/decisions.md` | owner |
| D-07 | Client identity at decision | **DECIDED 2026-11-13:** no OTP, no client e-mail needed; holding the link is the access; client name required, comment optional; name, decision, time and release version are recorded; the UI states it is not a legal signature. Full text: `docs/decisions.md` | owner |
| D-08 | Password reset in MVP | **DECIDED 2026-11-05: yes** | owner |
| D-09 | EN/AR translation review | drafts until reviewed | owner |
| D-10 | Supervisor approval for full build | **UNCONFIRMED** | owner, with direct confirmation |
| D-11 | Tenancy model | **DECIDED 2026-11-06: B** — multi-tenant + Platform Admin console (amends README §1.4 and the scope table) | owner |
| D-12 | Role of the first company account | **DECIDED 2026-11-06: Owner/Admin** (created by the Platform Admin; invites PM/Developers within the cap) | owner |
| D-13 | Freeze / expiry semantics | open — proposal: freeze blocks login + API for the whole company, keeps data, revokes sessions, client review links show a clear unavailable state; configurable grace period on expiry | owner |
| D-14 | Mail provider (activation, reset, contact) | open — SMTP or a provider (e.g. Resend/Postmark); needs an account and a domain with SPF/DKIM | owner |
| D-15 | Contact-message retention + privacy page (KVKK) | open — privacy page is still «Yakında» and must exist before real data is collected | owner |

---

## 11. Session log (fill only with real evidence)

| ID | Plan approved | Implemented | Checks executed | Owner approved | Commit / evidence |
|---|---|---|---|---|---|
| P0-1 | ⬜ | — | — | ⬜ | Not started |

Add one row per component when it starts. Never pre-fill results.

---

## 12. Ready prompts

**Start next component**
```text
Read CLAUDE.md, docs/CURRENT_TASK.md and only the section of docs/MASTER_ROADMAP_v2.md for <ID>.
Send the task header (§0.2) for <ID> ONLY. Do not write code until I approve.
```

**Implement after approval**
```text
Implement <ID> only, within the approved Read/Edit scope. Run the listed checks,
capture desktop + mobile screenshots, send the §0.3 report and STOP. Do not start the next ID.
```

**Fix an approved component**
```text
<ID> has this problem: <what / where / how to reproduce>. Inspect only the relevant files,
reproduce, propose the minimal fix, implement after approval, re-run checks, show before/after.
Mark <ID> as Needs changes until I approve again.
```

---

## 13. Immediate next step

**P0-1 — Şantiye tokens in `docs/design-decisions.md`.** Awaiting the owner's explicit "ابدأ P0-1". Before that, the owner reviews this roadmap and answers D-01, D-02, D-03 and D-05.
