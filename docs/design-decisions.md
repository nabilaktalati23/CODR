# CODR — Design & Scope Decisions

**Version:** 1.0 · **Date:** 2026-11-04 · **Roadmap task:** P0-1 / P0-2 (see `docs/MASTER_ROADMAP_v2.md`)
**Authority:** Owner-approved decisions, recorded verbatim in intent. Where this file and `README.md` §6 ("no theme locked") differ on visual identity, **this file supersedes README §6 from 2026-11-04**; README remains authoritative for product behavior.
**Status legend:** `DECIDED` = stated/approved by the owner · `MEASURED` = computed in this session with the script described in §1.6 · `PROPOSED` = Claude's suggestion, needs owner approval · `OPEN` = not decided.
**Repository note:** `references/`, `prototypes/walkthrough/` and `docs/ui-audit/` are local-only materials and are **not part of the GitHub copy**. Mentions of them below are historical and point to nothing in this repository.

> Any change to a `DECIDED` item requires the owner's explicit instruction and a new entry in §8 (Change log). Never replace an approved design silently.

---

## 1. Visual identity — "Şantiye" (construction-site)

### 1.1 Mode
| Rule | Status |
|---|---|
| **Light mode only.** No dark mode, no dark theme toggle, no `prefers-color-scheme: dark` rules. Declare `color-scheme: light`. | DECIDED |
| Dark surfaces are still allowed **as a part of the light design** (e.g., Petrol feature bands, sidebar) because they are fixed brand surfaces, not a theme switch. | PROPOSED (matches existing `stage-b0` look) |

### 1.2 Core palette
| Token | Hex | Role | Status |
|---|---|---|---|
| `--petrol` (`--p7`) | `#0E3B3F` | Primary ink and structure: headings, borders, primary dark surfaces | DECIDED |
| `--orange` (`--o`) | `#FF6A13` | The single accent: primary CTA fill, active indicator, notch motif, progress highlight | DECIDED |
| `--concrete` | `#E7EAE8` | Neutral surface: tracks, tags, subtle panels, dividers | DECIDED |
| `--bg` | `#F8F9F7` | Page background | DECIDED |

> The earlier prototype (`prototypes/walkthrough/stage-a/kit.css`) used `--chalk:#F5F6F3` as background. **`#F8F9F7` replaces it** for all new work. The prototype is reference material and is not modified.

### 1.3 Derived palette (from the existing kit; `PROPOSED` for continued use, values already in the prototype)
| Token | Hex | Role |
|---|---|---|
| `--p9` / `--p8` | `#07262A` / `#0A3236` | Darkest Petrol surfaces (sidebar, story band) |
| `--p6` / `--p5` | `#17505A` / `#2B6B6B` | Petrol mid-tones (secondary fills, charts) |
| `--paper` | `#FFFFFF` | Cards/panels on `--bg` |
| `--line` / `--line2` | `#D3D9D6` / `#E4E8E5` | Hairlines, row dividers |
| `--ink` / `--ink2` | `#12171B` / `#2A3236` | Text on light; text on Orange |
| `--muted` | `#5A6762` | Secondary text |
| `--faint` | `#8A9691` | **Decorative only** (placeholders, disabled hints) — fails text contrast, see §1.6 |
| `--o-d` | `#C84E00` | Orange for large text/icons only (see §1.6; `#B94600` proposed for small text) |
| `--o-bg` | `#FFF1E6` | Soft Orange background (badges, highlights) |
| Area colors | FE `#3C6E8F` · BE `#B8860B` · DB `#2E9E6B` · TS `#B4445A` | Technical-area identification; always paired with a text label, never color alone |
| Semantic | ok `#1F8A5B` / bg `#E3F4EB` · warn `#B8860B` / bg `#FBF1D6` · bad `#B4445A` / bg `#F9E4E8` · info `#3C6E8F` / bg `#E3EEF4` | Status colors with soft backgrounds |

**Orange discipline (DECIDED intent, rules PROPOSED):** Orange is the only accent. Do not introduce a second accent hue for decoration. Area/semantic colors are functional and must not be used to decorate.

### 1.4 Shape & geometry (DECIDED)
| Rule | Value |
|---|---|
| Shapes | Geometric: squares, rectangles, straight rules, simple circles only where functional (donut/progress, avatars) |
| Corner radius | **0–4px.** Default 0; maximum 4px. No pill-shaped or heavily rounded components |
| Borders | 1px solid Petrol (emphasis) or `--line` (quiet) |
| Shadow | **Flat offset shadow** only, no blur: e.g., `10px 10px 0 rgba(14,59,63,.14)`. No soft/diffuse drop shadows |
| Signature motif | **Orange corner notch**: a 10–12px L-shaped Orange corner stroke (3px) on cards/windows |
| Backdrop | Subtle 32px grid in Petrol at ~5.5% opacity on page/hero surfaces |
| Logo | `C O D R` as four square tiles: Petrol, Orange, Petrol, Petrol (as in prototype `kit.css`) |

### 1.5 Typography
| Script | Family | Status |
|---|---|---|
| **Arabic** | **IBM Plex Sans Arabic** (weights 400/600/700), applied via `:lang(ar)` | DECIDED |
| Latin display | Bricolage Grotesque (500/700/800) — existing default | DECIDED ("keep default Latin fonts") |
| Latin body | Nunito Sans (400/600/700/800) — existing default | DECIDED |
| Latin mono (data, IDs, labels) | IBM Plex Mono (400/500/600) — existing default | DECIDED |
| Fallbacks | `system-ui, sans-serif` / `ui-monospace, monospace` | PROPOSED |

Rules:
- Turkish: `lang="tr"`; use locale-aware uppercase (`İ/ı`); `tr-TR` dates and numbers via `Intl`.
- Arabic: the font swap is the **only** change for Arabic (no layout mirroring, see §3). Verify line-height and text clipping because Arabic and Turkish strings run longer than English.
- Mono is for data (IDs like `ATL-142`, counts, version tags, eyebrow labels), not for paragraphs.
- Fonts load from the existing Google Fonts source; any additional font family or source requires owner approval.

### 1.6 Contrast measurements (`MEASURED`)
Computed with the WCAG 2.x relative-luminance formula (Node script, 2026-11-04). AA thresholds: 4.5:1 normal text, 3:1 large text (≥24px, or ≥18.66px bold) and non-text UI.

| Pair | Ratio | Result |
|---|---|---|
| Petrol on `#F8F9F7` | 11.59 | Pass |
| Petrol on Concrete | 10.10 | Pass |
| Petrol on white | 12.24 | Pass |
| Ink `#12171B` on `#F8F9F7` | 17.08 | Pass |
| **Ink on Orange** | **6.29** | **Pass → text on Orange is Ink/Petrol** |
| **White on Orange** | **2.87** | **Fail → never white text on Orange** |
| **Orange text/icon on `#F8F9F7`** | **2.72** | **Fail** → Orange is a fill/accent, not small-text color |
| `#C84E00` on `#F8F9F7` | 4.37 | Fails normal text, passes large text |
| `#C84E00` on white | 4.62 | Passes |
| `#B94600` on `#F8F9F7` (proposed) | 5.05 | Pass (also 4.82 on `#FFF1E6`) |
| White on Petrol | 12.24 | Pass |
| Orange on Petrol | 4.27 | Large text/icons only |
| Muted `#5A6762` on `#F8F9F7` | 5.60 | Pass |
| Faint `#8A9691` on `#F8F9F7` | 2.90 | Fail → decorative/placeholder only |
| Concrete border `#D3D9D6` vs `#F8F9F7` | 1.36 | Decorative divider only, never the sole boundary of an interactive control |
| Orange focus ring vs `#F8F9F7` | 2.72 | Below 3:1 (see focus rule) |
| ok `#1F8A5B` on its bg | 3.80 | Fails normal text → use `#17714A` (5.26, proposed) |
| bad `#B4445A` on its bg | 4.42 | Marginal fail → use `#9E3449` (5.69, proposed) |
| warn text `#8A640A` on `#FBF1D6` | 4.77 | Pass |
| info `#3C6E8F` on its bg | 4.66 | Pass (`#2F5F7E` = 5.82 proposed for margin) |

**Binding rules derived from the measurements (`DECIDED` as accessibility requirements; exact replacement hex values `PROPOSED`):**
1. **Orange fill → Ink/Petrol label.** Never white on Orange.
2. **Orange is not used for small body text.** Use `--o-d`-family for large text, `#B94600` for small Orange text.
3. **Focus indicator:** a 2px **Petrol** outline with a 2px offset (≥3:1), optionally with an Orange outer accent. An Orange-only ring is insufficient.
4. **Status color is never the only signal:** every status/area has a text label and/or icon.
5. `--faint` and Concrete-on-bg are decorative only.

### 1.7 Spacing, grid, responsive
| Rule | Status |
|---|---|
| 8px base spacing unit | PROPOSED |
| 12-column grid | PROPOSED |
| Breakpoints/test widths: **390 / 768 / 1024 / 1440** (QA also at 360) | DECIDED (test widths), PROPOSED (grid) |
| No function depends on hover alone; touch targets ≥ 44px | PROPOSED (README §8.2) |
| **Vertical rhythm (2026-11-04, owner: no excess space):** every page section pads by `--section-y` = clamp(3rem, 5vw, 4rem) top and bottom (two sections ≈ 96–130px apart); scenes inside a group ≈ 64px apart; a group label sits 24px above its first scene; unbuilt sections are compact strips, never viewport-tall; no `min-height` is used to pad content (only the guards documented in `story.css`) | DECIDED (owner request) |
| Landing/app are responsive; the 1920×1080 fixed-canvas look of the stills is **not** a layout model | DECIDED |

### 1.8 Motion
| Rule | Status |
|---|---|
| Motion serves a purpose: feedback, state change, orientation, storytelling | DECIDED (README §6.6) |
| Duration ~120–240ms for UI, up to ~600ms for storytelling reveals; ease-out; animate `transform`/`opacity` only | PROPOSED |
| `prefers-reduced-motion`: replace movement with instant/opacity-only changes; story scenes render static and stacked | DECIDED (README §6.6) |
| Motion never blocks input and never traps scrolling | DECIDED |
| Hero/section motion are separate approved components (roadmap L7, L8+) | DECIDED |
| **Scroll-triggered reveals (2026-11-04, owner request):** story copy, frames, cards, rows and check marks appear once as their scene enters the viewport — opacity + translate only, ≤600ms, one ease-out, staggered in document order (≤≈1s per scene), applied by JS only when motion is allowed; reduced motion, no JS, no IntersectionObserver, print and script errors all leave the page fully visible; never any layout change | DECIDED (owner request) |

### 1.9 Quality bar for every section (DECIDED)
Every landing/story section must match the **Hero's geometric Şantiye quality**: corner-notch cards, Petrol borders, flat offset shadows, grid backdrop, mono data typography, purposeful entrance motion — never plain text blocks.

---

## 2. Architecture & scope constraints

All items `DECIDED` (source: README + owner confirmation).

| # | Constraint |
|---|---|
| 1 | **Target:** small software agencies serving external clients. **Maximum 15 employees**, enforced **server-side** (the 16th membership is rejected by the API, not only the UI) |
| 2 | **[SUPERSEDED 2026-11-06 by owner decision D-11 = B — see `docs/decisions.md`: the platform is now MULTI-TENANT with a Platform Admin; companies are isolated by `company_id` (Postgres RLS). Still true: no marketplace, no payment/billing processing.]** ~~Single-tenant per company:~~ each company gets its own app instance, database, storage and secrets from one codebase. No central marketplace, no Super Admin, no multi-company portal, no billing/subscription |
| 3 | **Internal roles (exactly three):** Owner/Admin · PM/Team Leader (one role) · Developer |
| 4 | **External clients have no account.** Access only via a scoped, expiring, revocable link bound to **one Release or one Change Request**; sees published content only; never staff details or internal comments. A link/token is **not** a legal signature |
| 5 | **No AI/LLM inside the CODR MVP.** (Using Claude Code to build CODR is unrelated.) Post-MVP ideas live only in `FUTURE_PLANS.md` |
| 6 | **PM approves tasks.** `İncelemede` ≠ Done; a Developer cannot mark their own task Done |
| 7 | **Readiness ≠ task completion:** `%100 görev` does not equal `Teslime hazır`; a separate Delivery Checklist decides |
| 8 | **Immutable Release snapshot:** client decision is tied to a fixed version; Change Request approval is not approval of the next release |
| 9 | **Backend-enforced permissions** (middleware + service-level + ownership + scope + negative tests). Hiding a UI element is never sufficient |
| 10 | **Core chain:** **Auth → Project → Task → PM Review → Delivery Readiness → Release → Client → Change Request → Vault** |
| 11 | **LATER (not in MVP):** Messages, Leave Requests, Presence/last-seen, advanced analytics/integrations |
| 12 | **OUT (excluded):** product billing, multi-company portal, in-product AI |
| 13 | **Academic status:** supervisor approval of the full implementation is **UNCONFIRMED**. Do not write "approved by the supervisor" anywhere without the owner's direct confirmation (roadmap D-10 / P0-4). UI prototypes remain allowed when labeled **Demo** |

Honesty rules (DECIDED): a decorative button is not a finished feature; no performance or "better than Jira" claims; no results reported as passed unless executed.

**Owner decision 2026-11-04 — no "Demo" cue on the landing page (supersedes the earlier `Demo verisi` labelling rule and README §0.5 for the landing illustrations):** the Hero mock and every story-scene visual present the product UI as a finished product — no "Demo verisi" badge, no "demo / sample / test data" wording in visible text, aria-labels, titles or class/key names (`common.demo` and the `DemoBadge` primitive were removed). Boundaries that stay: the sample content (e.g. "Atlas E-Ticaret", `ATL-142`, the numbers) is illustrative and must never be presented as real customers, testimonials, results or metrics; and when the page is shown to the supervisor or anyone assessing the project, it must be stated plainly that the application backend is not built yet (README §0.5 / §1.5; claiming finished functionality without evidence stays forbidden). Not yet decided: whether the same applies to in-app screens built on fixtures (P2+) and to the Giriş Yap page (L13).

---

## 3. i18n & layout rules

| Rule | Status |
|---|---|
| **Languages:** Turkish (default, `tr-TR`), English (`en`), Arabic (`ar`) | DECIDED |
| **Turkish is the source of truth** for copy and keys; EN/AR derive from it | DECIDED |
| ~~**`dir="ltr"` is strictly maintained for ALL languages, including Arabic**~~ **SUPERSEDED 2026-11-09 by D-43 for the React app (`apps/web`): Arabic is now RTL.** The landing prototype (`prototypes/landing`) is unchanged. Original text: **`dir="ltr"` is strictly maintained for ALL languages, including Arabic**, to preserve the design layout. No RTL CSS, no mirrored layouts, no logical-property flips. Arabic changes **text, `lang`, and font only** | DECIDED |
| Files: `i18n/tr.json`, `i18n/en.json`, `i18n/ar.json`; keys namespaced by component/page (`nav.*`, `hero.*`, `story.*`, `dash.*`, `task.*`…) | DECIDED (files), PROPOSED (namespaces) |
| Fallback chain: requested locale → `tr`; dev-time missing-key warning | PROPOSED |
| **EN/AR are auto-drafted** and marked `"_draft": true` until the owner reviews them; they are not final product copy. (README §0.9 forbids unreviewed machine translation as final.) | DECIDED |
| Language switcher is **always visible in the Navbar**, including on mobile | DECIDED |
| Language choice persists per viewer (storage access wrapped in try/catch); switching does not reload the page or lose state | PROPOSED |
| Statuses/enums are keys, never literals; server errors (later) return codes mapped to keys | PROPOSED |
| UI strings are never hard-coded in HTML | PROPOSED |
| **Arabic strings that mix Arabic letters with digits** (e.g. "6 وحدات · 48 مهمة", "8 مهام") are wrapped in a right-to-left isolate, `⁧ … ⁩` (RLI…PDI), inside `ar.json`. Reason: in the always-LTR page such a string is otherwise displayed out of order (the number detaches from its noun). The isolate fixes the reading order without changing alignment or direction. `unicode-bidi: plaintext` was rejected because it right-aligns Arabic text and breaks the LTR layout. A test enforces it for every Arabic string | DECIDED (2026-11-04, defect found in L9.2 checks) |
| Layout tolerance: Turkish and Arabic strings are often longer — verify every component at 4 widths × 3 languages | DECIDED (QA rule) |

---

## 4. Development flow

| Rule | Status |
|---|---|
| **Component-Driven Development**, strictly step by step | DECIDED |
| **One component per session.** Start only the next `Not started` ID whose dependencies are `Approved` | DECIDED |
| Before work: send the task header (ID, goal, read paths, edit paths, exclusions, approach, acceptance, checks). **Wait for explicit owner approval** ("approved" / "ابدأ <ID>") | DECIDED |
| After work: send the completion report (files changed, checks **actually executed**, not tested + reason, visuals, risks), **then STOP** | DECIDED |
| **Explicit owner approval is required before moving to the next component.** Approval applies to that component only; "looks nice" about a screenshot is not approval of behavior; re-editing an approved component resets it to `Needs changes` | DECIDED |
| Do not touch unrelated files; smallest diff; ask before installing packages, changing architecture, schema migrations, renames or destructive operations | DECIDED (CLAUDE.md) |
| Read the minimum: no whole-repo scans, no `node_modules`/generated output | DECIDED (CLAUDE.md) |
| Verification is real: browser QA at 390/768/1024/1440 when a browser tool exists; otherwise report `Not tested` | DECIDED |
| One git commit per approved component; `docs/CURRENT_TASK.md` updated at the end of each task | DECIDED (README §0.2/§0.3) |
| Phases: P0 decisions → P1 landing (static HTML/CSS/JS, Demo) → P2 app foundation + dashboards → P3 project/task engine → P4 readiness + stats → P5 releases/client review/CR/Vault → P6 backend integration (needs supervisor confirmation). See `MASTER_ROADMAP_v2.md` | DECIDED (v2 roadmap adopted by owner) |
| Phase 1 stack: **plain HTML/CSS/JS**, zero runtime dependencies; frontend stack for P2+ is decision D-01 | DECIDED (P1) / OPEN (P2+) |

---

## 5. Component conventions (PROPOSED — to be confirmed in the first primitives task)

- Every component documents states: default, hover, focus-visible, active, disabled, loading, error, empty, long-content.
- Reuse the primitives list in the roadmap (Button primary Orange / outline Petrol / ghost / dark; Card with notch; Badge; AreaTag; LanguageSwitcher…; the DemoBadge primitive was removed on 2026-11-04).
- **Buttons:** primary = Orange fill + Ink label; secondary = transparent + 2px Petrol border + Petrol label; both ≥ 44px tall on touch.
- **Cards/windows:** white (`--paper`) on `--bg`, 1px Petrol border, flat offset shadow, Orange corner notch.
- **Data labels:** IBM Plex Mono, uppercase eyebrow style with letter-spacing for section labels (Turkish uppercase handled locale-aware).

---

## 6. Open items affecting design

| ID | Topic | Status |
|---|---|---|
| D-01 | Frontend stack/styling approach for P2+ (React + TS + Vite; CSS modules vs Tailwind) | OPEN |
| D-03 | Unfreeze Messages / Leave Requests | OPEN (frozen as LATER) |
| D-05 | Keep backend last or interleave per phase | OPEN |
| — | Replacement hex values for ok/bad/info text and `#B94600` for small Orange text (§1.6) | PROPOSED — awaiting owner approval |
| — | Dark brand surfaces inside the light design (§1.1) | PROPOSED |
| D-09 | Review of EN/AR drafts | OPEN (pending owner) |
| D-10 | Supervisor approval for the full build | UNCONFIRMED |

---

## 7. Reference material (inspiration only, not binding)

- `prototypes/walkthrough/stage-a/kit.css` and `stage-b0/` (10 Şantiye screens) — visual reference; not modified by this document. Local only: not part of the GitHub copy.
- `references/REF-01…05` videos (per README §6.2) — inspiration for depth, form motion, dashboard organization, collapsible sidebar, document reveal. Not mandatory styling; no commercial content copied. Local only: not part of the GitHub copy.

---

## 8. Change log

| Date | Change | By |
|---|---|---|
| 2026-11-04 | Initial version: Şantiye identity (light-only, background `#F8F9F7`), scope constraints, i18n/LTR rule, component-driven flow; contrast measured and accessibility rules added | Claude Code, per owner instruction |
| 2026-11-04 | Owner request: tighter vertical rhythm (§1.7 row) and scroll-triggered reveals (§1.8 row); reading band for the active scene/nav link moved to 35–40% of the viewport | Claude Code, per owner instruction |
| 2026-11-04 | Arabic bidi rule added to §3 (RLI…PDI around Arabic strings that contain digits); story layout: first scene of each group sits 24px under its label, scene copy aligns to the top of its visual and is sticky on wide screens | Claude Code, found by checks |
| 2026-11-04 | Owner decision: **no Demo / sample-data badge or wording on the landing page** (Hero mock + all story scenes); DemoBadge primitive and `common.demo` removed; honesty boundaries recorded in §2 | Claude Code, per owner instruction |
| 2026-11-08 | §2 row 2 annotated as superseded by D-11 = B (multi-tenant + Platform Admin); no visual rule changed. Review of the in-app screens against §1 found no violation of radius, shadow, palette, focus or LTR rules | Claude Code, owner-requested review (`docs/REVIEW_SUMMARY.md`) |
