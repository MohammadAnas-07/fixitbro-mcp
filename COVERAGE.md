# COVERAGE.md

Every ID from `docs/MASTER_CHECKLIST.md` (reference only, not edited) mapped to FixItBro. FixItBro is a local, single-user MCP server plus a 127.0.0.1 dashboard: no accounts, no passwords, no payments, no database server, no uploads, no hosting. Many web-SaaS items therefore do not apply; the reason is given each time. Nothing was added only to turn a row green.

Paths: `S/` = `packages/mcp-server/src/`, `C/` = `packages/core/src/`, `SH/` = `packages/shared/src/`, `D/` = `apps/dashboard/src/`, `E2E/` = `tests/e2e/`. "RV" = re-verify after redesign; every RV row was re-verified in chunk 8 (e2e in both themes, axe, `docs/screens/redesign/`) and is marked "re-verified chunk 8".

## NEEDS MY DECISION

None. Owner decisions recorded in chunk 7 (2026-12-05):

- LICENSE: MIT (`LICENSE`, owner Mohammad Anas).
- Privacy (D7): the scan browser does not block external requests by default; `BLOCK_EXTERNAL=true` (launch mode) blocks them. Each external origin is listed as an info "third-party" issue.
- Dev advisory (B19): keep the MCP Inspector as is; the dev-only zod/glob advisories are documented in `SECURITY.md` §13.
- Legal pages (D1–D4): NOT APPLICABLE, the tool collects no user data and everything runs locally.
- Countries (D11): worldwide; no data is collected, so no country-specific obligations.
- Code review: CodeRabbit ran on PR #7 and passed (Free plan gives a walkthrough only, no line comments); Codex reported no findings.

## A. Attacks

- A1 NOT APPLICABLE: no users, roles or admin area. Every dashboard API needs the random session token (`S/dashboard/server.test.ts` "requires the token on every API route").
- A2 DONE (closest fit): ids are UUIDs and every fix/undo goes through stored plans only; there is one user, so ownership checks do not apply. `S/dashboard/server.test.ts` "applies only stored plans", "undo: unknown id 404".
- A3 DONE: no secret keys in the dashboard; the session token is stripped from the address bar and kept in memory (`E2E/dashboard.spec.ts` "opens with the token, strips it…"). FixItBro also detects keys in user bundles (`C/scanners/browserSecrets.ts`, `S/viteApp.integration.test.ts`).
- A4 NOT APPLICABLE: nothing is sold.
- A5 DONE (closest fit): every numeric input is zod-checked (int, min, max): `S/tools.ts` schemas, `S/dashboard/server.test.ts` "caps the body size and rejects bad input".
- A6 NOT APPLICABLE: no payments.
- A7 DONE (closest fit): one scan and one fix at a time, server-side mutex plus rate limit: "runs one scan at a time and rate limits with Retry-After", "answers 409 while another fix runs (mutex)".
- A8 NOT APPLICABLE: no signup. Strict zod schemas drop unknown keys (`SH/config.test.ts` prototype-pollution test).
- A9 DONE (closest fit): 256-bit random session token, constant-time compare (`S/dashboard/security.ts`), generic 403/401.
- A10 DONE: untrusted wrappers, tool descriptions, AI edit caps (5 files, 200 lines), first apply is a dry run, `.env` refused. `S/untrusted.ts`, `S/injection.integration.test.ts` (all 4 tests).
- A11 DONE: React escaping, no `dangerouslySetInnerHTML`, strict CSP without `unsafe-inline`: "returns 404 for unknown routes and serves the app with strict headers".
- A12 NOT APPLICABLE: no uploads.
- A13 DONE: `.env*` ignored, `.env.example` fake values, pre-commit secret hook, full-history scan `pnpm scan:secrets:history` (no findings; test of a deleted key is caught). `scripts/scan-secrets.mjs`, CI step.
- A14 NOT APPLICABLE: no database server; the store is local JSON in `.fixitbro/`. Dashboard has no debug routes (404 test above).

## B. Security checklist

- B1 NOT APPLICABLE: no SQL.
- B2 DONE: see A11. FixItBro also scans user apps for XSS sinks (`C/scanners/security.ts`).
- B3 DONE: Host + Origin check and token on every state-changing route: "rejects a foreign Host (DNS rebinding) and a foreign Origin".
- B4 NOT APPLICABLE: no uploads.
- B5 DONE: all endpoints need token + Host + Origin; list in `docs/architecture.md` §6; tests as in A1/B3.
- B6 DONE: scan/fix/undo rate limits with Retry-After, SSE connection cap: "caps SSE connections", "rate limits with Retry-After".
- B7 NOT APPLICABLE: no JWT; per-run random token, revoked when FixItBro stops.
- B8 DONE: see A3.
- B9 NOT APPLICABLE: no passwords.
- B10 NOT APPLICABLE: no accounts.
- B11 DONE: no CORS headers at all (same-origin only); scanner flags `*` with credentials in user apps (`C/scanners/headers.ts`).
- B12 DONE: the token never touches localStorage or cookies (memory only); only the theme is in localStorage.
- B13 DONE: see B5; the dashboard can only apply plans the server stored.
- B14 NOT APPLICABLE: no database.
- B15 NOT APPLICABLE: no webhooks.
- B16 DONE: the only fetcher is same-origin, localhost-only, GET, no redirects (`C/scanners/fetcher.ts`, `C/scanners/fetcher.test.ts`); targets limited to loopback (`SH/config.test.ts`).
- B17 DONE: dashboard build has no source maps; packages ship no `.map` (`files` allowlist, `npm pack --dry-run`). Scanner flags maps in user apps (skipped on a Vite dev server, by design).
- B18 DONE: no default accounts or demo keys; fixtures use runtime-built fake values.
- B18b DONE: redaction before logs, store, UI, MCP: `SH/redact.ts`, `SH/redact.test.ts`, `SH/redact.fuzz.test.ts`.
- B19 DONE (dev-only zod/glob advisories accepted by owner, `SECURITY.md` §13): cross-spawn 7.0.6 → 7.1.2 (1 critical, 1 high). `pnpm audit:prod` clean; in CI.
- B20 DONE: zod at every boundary (MCP input, HTTP, events, config, store). `S/tools.integration.test.ts`, `SH/schemas.test.ts`.
- B21 NOT APPLICABLE: no login.
- B22 NOT APPLICABLE: no passwords.
- B23 DONE: tool errors are JSON `{error}` with plain text; stacks only in stderr logs. `S/injection.integration.test.ts`, "rejects … with a generic 403".
- B24 DONE: secret scan of tracked files and all history; `npm pack --dry-run` lists no env or fixture files.
- B25 DONE: security tests in A/C rows; Semgrep in CI (`--metrics=off`, `.github/workflows/ci.yml`); not installed locally.
- B26 NOT APPLICABLE: single-user local tool; no shared server. Load limits tested instead: 50-scan memory test and 100-scan Chromium memory test (`S/memory.integration.test.ts`); load test at 100 / 1,000 / 10,000 connections in `docs/FINAL_REPORT.md`.
- B27 DONE (closest fit): store `.bak` copy on every write and `.invalid` recovery (`C/store/jsonStore.test.ts`); retention never deletes undo backups (`C/store/retention.test.ts`). No hosted data to back up.
- B28 NOT APPLICABLE: no telemetry by design (`docs/PRIVACY.md`); errors go to local stderr logs, redacted.
- B29 DONE: `docs/recovery.md` (bad fix, killed mid-fix, corrupt store, stuck target, leftovers, leaked secret).

## C. Pen-test level

- C1 NOT APPLICABLE: plain HTTP/1.1 on 127.0.0.1, no HTTP/2, no proxy.
- C2 DONE (closest fit): length caps on every string input (zod `max`), console message/stack caps (`C/collectors/console.test.ts`).
- C3 NOT APPLICABLE: no SAML.
- C4 NOT APPLICABLE: no OAuth.
- C5 NOT APPLICABLE: no GraphQL.
- C6 NOT APPLICABLE: no 2FA.
- C7 DONE: ReDoS audit of every regex (`scripts/regex-audit.mjs`, `C/redos.test.ts`), pathological redactor inputs < 100 ms (`SH/redact.fuzz.test.ts`).
- C8 NOT APPLICABLE: no JWT.
- C9 DONE (closest fit): no proxy; body size checked against Content-Length and real bytes ("caps the body size").
- C10 DONE: `Cache-Control: no-store` on API and SSE ("serves state … no-store").
- C11 DONE: no IP headers trusted; loopback-only bind.
- C12 NOT APPLICABLE: no database views.
- C13 DONE: `crypto.randomBytes` for token and temp names; no `Math.random` in src.
- C14 DONE: `timingSafeEqual` token compare (`S/dashboard/security.ts`).
- C15 NOT APPLICABLE: no encryption in FixItBro.
- C16 DONE: zod strips `__proto__`; `SH/config.test.ts` and `C/store/jsonStore.test.ts` prototype-pollution tests.
- C17 DONE (closest fit): no templates or `eval`; fixes are text edits via planned diffs.
- C18 NOT APPLICABLE: no XML parsing.
- C19 DONE: SSE (not WebSocket) with token, Host/Origin, connection cap and backpressure (`S/dashboard/sse.test.ts`).
- C20 DONE (closest fit): no usernames; Windows path tricks (case, 8.3, ADS, trailing dots, device names, junctions) blocked: `C/files/windowsPaths.test.ts`.

## D. Legal, privacy, trust

- D1 NOT APPLICABLE: tool collects no user data, all local (no signup or footer; `docs/PRIVACY.md` explains data handling).
- D2 NOT APPLICABLE: tool collects no user data, all local; usage terms are the MIT `LICENSE`.
- D3 NOT APPLICABLE: tool collects no user data, all local; the dashboard sets no cookies.
- D4 NOT APPLICABLE: tool collects no user data, all local; nothing is sold.
- D5 NOT APPLICABLE: no cookies, trackers or forms collecting data.
- D6 DONE: data table in `docs/PRIVACY.md` and `docs/database.md`; delete with `pnpm clean` (`S/clean.test.ts`); retention `C/store/retention.test.ts`.
- D7 DONE: FixItBro sends no data to third parties; the page's own external requests are listed as info `third_party` issues and can be blocked with `BLOCK_EXTERNAL=true` (`C/scanners/pageScanners.test.ts` "third-party requests", `C/browser/driver.test.ts` "BLOCK_EXTERNAL"); proof `S/network.integration.test.ts`, `E2E/dashboard.spec.ts` "loads nothing from other origins".
- D8 DONE (re-verified chunk 8): axe on Overview, feed, detail in both themes (`E2E/dashboard.spec.ts` "axe: …"), zero serious/critical; token contrast checked by `D/theme/tokens.test.ts`.
- D9 DONE (re-verified chunk 8): labelled inputs, visible focus, keyboard-only tests (`E2E/dashboard.spec.ts` "keyboard only", `E2E/fix.spec.ts` "Fix all, keyboard only").
- D10 DONE: no testimonials, ratings or unproven claims in docs or UI.
- D11 DONE: `docs/LICENSES.md` (all permissive); icons are inline SVG in `D/components/Icon.tsx`, system fonts only. Countries: worldwide, no data collected.

## E1. Speed (20)

- E1 1 DONE (closest fit): React Query cache for `/api/state`; scanner fetch cache per run (`C/scanners/fetcher.ts`).
- E1 2 NOT APPLICABLE: one local process; a load balancer is overkill.
- E1 3 NOT APPLICABLE: no database; in-memory maps keyed by id/fingerprint.
- E1 4 NOT APPLICABLE for FixItBro (no images); the scanner reports large/legacy images in user apps.
- E1 5 DONE (re-verified chunk 8): `D/components/States.tsx` SkeletonRows, delayed 200 ms (`D/hooks/timing.test.tsx`).
- E1 6 DONE: per-run fetch cache; snapshot reused across scanners in one run.
- E1 7 NOT APPLICABLE: no database.
- E1 8 DONE: search debounce (`D/hooks/timing.ts` useDebounced, `D/components/FiltersBar.tsx`).
- E1 9 DONE: route-level lazy pages with Suspense (`D/App.tsx`).
- E1 10 NOT APPLICABLE: served from 127.0.0.1.
- E1 11 DONE (closest fit): hashed `/assets/*` served `immutable` for a year (`S/dashboard/server.ts`); API is no-store by design (live data).
- E1 12 DONE (closest fit): store caps (1000 issues, 200 fixes, 50 runs) and SSE replay buffer 500.
- E1 13 NOT APPLICABLE: local tool; axe covers a11y. No Lighthouse before/after run.
- E1 14 DONE (closest fit): API sends only summary fields; not gzipped (loopback, no gain).
- E1 15 DONE: state split (React Query server state, small UI store); no profiling numbers recorded.
- E1 16 DONE: Vite production build minifies JS and CSS.
- E1 17 DONE: lazy routes; images n/a.
- E1 18 DONE: one module script, no third-party scripts.
- E1 19 DONE: knip clean (`pnpm knip`, CI); unused exports removed.
- E1 20 NOT APPLICABLE: no database.

## E2. Speed checks

- E2.1 DONE (re-verified chunk 8): ignore/un-ignore and theme update at once (`E2E/dashboard.spec.ts` "ignore hides an issue").
- E2.2 NOT APPLICABLE: loopback only; bodies are capped.
- E2.3 DONE (closest fit): store writes are serialized, one file write per change set; no per-row I/O loops.
- E2.4 DONE: circuit breaker, timeouts, backoff for the target (`C/browser/breaker.test.ts`, `S/resilience.integration.test.ts`).
- E2.5 NOT APPLICABLE: the dashboard is a static SPA build.

## F. Loaders (all: re-verified chunk 8)

- F1 DONE: spinner in buttons and small areas (`D/components/Button.tsx`, `D/components/States.tsx`).
- F2 DONE: SkeletonRows for page load, detail panel and fix actions.
- F3 DONE: scan progress bar (`D/components/ProgressBar.tsx`), fix-all progress (`D/components/fix/FixRunProgress.tsx`).
- F4 DONE: pulsing live dot (`D/components/TopBar.tsx`, `D/components/Badges.tsx`).
- F5 DONE: Button `loading` keeps width, disables, aria-busy; blocks double submit (`D/hooks/useActions.ts`).
- F6 DONE: FullScreenLoader only on first boot (`D/App.tsx`).
- F7 NOT APPLICABLE: desktop tool, no pull-to-refresh lists.
- F8 NOT APPLICABLE: lists are capped, not infinite.

## G. SaaS patterns (UI rows: re-verified chunk 8)

- G1 DONE: optimistic ignore (see E2.1). G2 DONE: see F2. G3 DONE: command palette Ctrl/Cmd+K (`E2E/dashboard.spec.ts` "command palette"). G4 DONE: persistent sidebar (`D/components/Sidebar.tsx`). G5 DONE: see L table.
- G6 NOT APPLICABLE: no editable documents; the one setting saves at once. G7 DONE: see E1 8. G8 DONE (closest fit): scan and fix rate limits and busy buttons; no scroll handlers to throttle.
- G9 NOT APPLICABLE: no forms beyond search and palette (palette input validates and shakes). G10 DONE (closest fit): "Fix all" acts on every safe issue; no row multi-select. G11 NOT APPLICABLE: issues are a feed, not a data table. G12 DONE: filters by kind, severity, status, search, Clear all (`E2E/dashboard.spec.ts` "search, no results and Clear all").
- G13 DONE: shortcuts with `?` help dialog. G14 NOT APPLICABLE: no plans. G15 NOT APPLICABLE: no onboarding data; first-run empty state explains the first scan. G16 NOT APPLICABLE: no referrals.
- G17 DONE: custom 404 (`E2E/dashboard.spec.ts` "404 page links back to Overview"). G18 DONE (re-verified chunk 8): mobile bottom nav (`D/components/Sidebar.tsx`), `docs/screens/redesign/mobile-*.png`. G19 DONE: diff first, confirm dialog for Fix all, undo toast (`E2E/fix.spec.ts`). G20 DONE: ErrorState with retry, failed-fix notice (`E2E/fix.spec.ts` "a fix that fails after the preview…").

## H. UI details (all: re-verified chunk 8)

- H1 DONE: StateBox empty states with next action (IssuesPage, HistoryPage, FixHistory).
- H2 DONE: see F2.
- H3 DONE: Dialog focus trap and return (`E2E/dashboard.spec.ts` "focus returns").
- H4 DONE: undo and fix-all wording names what changes.
- H5 DONE: Fix all confirm lists files that will change.
- H6 DONE: UndoToast after fix (`D/components/fix/UndoToast.tsx`).
- H7 DONE: ErrorState retry; banners keep data visible.
- H8 DONE: sidebar always visible (full-height on desktop, fixed bottom bar on mobile).
- H9 CHANGED in chunk 8: root font size is now a fixed 16px (`D/theme/tokens.css`) so the 12px minimum text size holds; sizes are rem-based and follow the browser zoom/font setting. Fluid `clamp()` type is no longer used.
- H10 DONE (changed chunk 8): one filled primary per screen: Fix all, or Fix this while the detail panel is open (Fix all becomes an outline button then; `D/App.tsx` `detailOpen`). Re-scan is an outline button.
- H11 DONE: specific labels ("Retry scan", "Refresh results", "Reconnect now").
- H12 NOT APPLICABLE: no forms (see G9).
- H13 DONE: `prefers-reduced-motion` in `D/index.css`.

## I1. Animation tricks (all: re-verified chunk 8)

- 1 DONE: `anim-enter` scale 0.97. 2 DONE: `.press` scale 0.97. 3 DONE: `anim-shake` on invalid palette input. 4 DONE: detail panel slides from the right, toasts/feed from above. 5 NOT APPLICABLE: no height-animated sections. 6 DONE: transform/opacity only. 7 DONE: instant theme switch ("theme switches instantly…"). 8 NOT APPLICABLE: native `title` tooltips only. 9 NOT APPLICABLE: no drag. 10 NOT APPLICABLE: no drag.

## I2. Motion principles (all: re-verified chunk 8)

- 1 DONE (corrected chunk 8; the earlier "no stagger" was wrong): new feed rows stagger 35 ms, capped at 8 rows (`D/components/Feed.tsx`). 2 DONE: menus and popovers 150 ms, panels 250 ms (`--duration-fast`, `--duration-panel`). 3 NOT APPLICABLE: no exit animations. 4 DONE: popovers start at 0.95. 5 NOT APPLICABLE: no playful elements. 6 NOT APPLICABLE: no playful elements. 7 NOT APPLICABLE: no playful elements. 8 NOT APPLICABLE: nothing travels between points. 9 DONE: enters use `cubic-bezier(0,0,0.2,1)`, moves `cubic-bezier(0.4,0,0.2,1)`. 10 DONE: no bounce anywhere.

## J. Password screen

- J1–J8 NOT APPLICABLE: FixItBro has no accounts or passwords (the dashboard uses a one-time token in the URL fragment).

## K. Code quality

- K1 DONE: apps/packages split (`docs/architecture.md`). K2 DONE: logic in `C/`, hooks/lib in `D/`. K3 DONE: knip clean. K4 DONE: one convention, ESLint enforced. K5 DONE: no empty catch / floating promises (ESLint strict). K6 DONE: zod config loader, fail fast (`SH/config.ts`). K7 DONE: `D/components/` Button, Dialog, Menu, States. K8 DONE: React Query + small UI store. K9 DONE: README, `docs/architecture.md`, CLAUDE.md. K10 NOT APPLICABLE: FixItBro calls no model API; the AI is the MCP client, with safety in A10.

## L. States (all: re-verified chunk 8)

- Initial, loading, progress, skeleton: DONE (see F). Pull to refresh, infinite scroll: NOT APPLICABLE.
- Empty, first use, no results: DONE. Offline: DONE (target offline banner, live stream paused). No notifications: NOT APPLICABLE.
- Error, 404, server error, timeout: DONE (`D/App.tsx` ErrorState incl. "took too long"). Form validation: DONE (palette shake). Warning before delete: DONE (Fix all confirm).
- Success, confirmation, toast, undo: DONE.
- Permission request/denied: NOT APPLICABLE. Login required / logged out: DONE (NoSession "Open the dashboard from your AI tool" / "Session ended"). Suspended, paywall: NOT APPLICABLE.
- Hover, pressed, focus, disabled (with reason), selected: DONE. Editing, read-only: NOT APPLICABLE (nothing editable but one setting).
- Partial data, stale, syncing, rate limit with countdown: DONE (`D/components/Banners.tsx`, `D/hooks/useActions.ts`).

## M. Design laws (all: re-verified chunk 8)

- 1–20 DONE where listed in the table below; 15 Parkinson NOT APPLICABLE beyond short flows.

## Tables

### Screen → loader type (F) (re-verified chunk 8)

| Screen         | Loaders                                          |
| -------------- | ------------------------------------------------ |
| App boot       | F6 full-screen (after 200 ms)                    |
| Route change   | F2 skeleton (Suspense)                           |
| Overview       | F3 scan progress, F4 live dot, F5 Re-scan button |
| Issues feed    | F2 skeleton, F3 progress, F4 pulsing new/running |
| Detail panel   | F2 skeleton, F5 fix buttons, F1 spinner          |
| Fix all dialog | F3 run progress, F5 confirm button               |
| History        | F2 skeleton                                      |
| Settings, 404  | none (instant)                                   |

### Screen → states handled (L) (re-verified chunk 8)

| Screen    | States                                                                                               |
| --------- | ---------------------------------------------------------------------------------------------------- |
| App shell | initial, loading, error, timeout, login required, session ended, offline, stale, partial, rate limit |
| Overview  | loading, empty (no scan), progress, success counts                                                   |
| Issues    | first use, empty, no results (Clear all), selected, hover/focus, disabled                            |
| Detail    | loading, error, success, undo, failed-fix notice                                                     |
| Fix all   | confirmation, progress, success toast, undo                                                          |
| History   | empty, list                                                                                          |
| Settings  | read-only info, one toggle                                                                           |
| 404       | not found                                                                                            |

### Design law → where used (M) (re-verified chunk 8)

| #   | Law                     | Where                                          |
| --- | ----------------------- | ---------------------------------------------- |
| 1   | Aesthetic-usability     | tokens, dark/light themes                      |
| 2   | Proximity               | detail sections group location/evidence/fix    |
| 3   | Von Restorff            | one filled button: Fix all or Fix this         |
| 4   | Zeigarnik               | scan and fix-all progress                      |
| 5   | Tesler                  | fix_all does the work; diff shown, not asked   |
| 6   | Prägnanz                | pills and 8px blocks only, one icon set        |
| 7   | Serial position         | Overview first, Settings last in sidebar       |
| 8   | Progressive disclosure  | detail panel opens only for the selected issue |
| 9   | Common region           | bordered blocks, stats band, banners           |
| 10  | Fitts                   | 44 px min row/button height (`min-h-11`)       |
| 11  | Similarity              | severity badges                                |
| 12  | Recognition over recall | command palette, `?` help                      |
| 13  | Pareto                  | Critical/High first; Fix all always visible    |
| 14  | Occam                   | one action per screen                          |
| 15  | Parkinson               | N/A beyond short flows                         |
| 16  | Uniform connectedness   | grouped filter bar                             |
| 17  | Active user             | empty states say what to do                    |
| 18  | Cognitive load          | top 8 risks on Overview                        |
| 19  | Default effect          | dry run first, safe fixes only by default      |
| 20  | Hick                    | short sidebar, few filters                     |
