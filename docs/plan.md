# plan.md

Tick a box only when the work is done **and** tested. Each chunk ends with a short report.

## Chunk 0: docs + structure

- [x] Folder structure, `.gitignore`, `.env.example`
- [x] PRD, architecture, database, tech stack, rules, design, plan, test, debug, build docs
- [x] README, CLAUDE.md
- [x] Git init, push to private repo

## Chunk 1: monorepo scaffold, shared config, lint, CI

- [x] pnpm workspaces, root scripts (`dev`, `build`, `test`, `lint`, `typecheck`)
- [x] Shared `tsconfig` (strict), ESLint, Prettier
- [x] `packages/shared`: zod schemas (Issue, Fix, Run, events, config) + config loader
- [x] Storage choice decided: JSON files (`database.md`)
- [x] Vitest wired in every package
- [x] `.github/workflows/ci.yml`: install, lint, typecheck, test, build, secret scan
- [x] Semgrep in CI (done in chunk 6)
- [x] Pin versions, commit lockfile
- [x] Redacting stderr logger in `packages/shared`
- [x] Pre-commit hook: secret scan on staged files + lint-staged

## Chunk 2: MCP server + 5 core tools

- [x] stdio MCP server with tool registration and strict zod input validation
- [x] Browser driver (Playwright launch or CDP attach), localhost-only guard
- [x] Server logs: spawn `DEV_COMMAND` (500-line ring buffer) or tail `LOG_FILE`
- [x] JSON store in `.fixitbro/` (atomic, redacted) and typed event bus
- [x] `get_console_errors`, `get_network_errors`, `get_server_logs`
- [x] `read_file_and_fix` read-only: root guard, code window, suggested diff (writing in chunk 5)
- [x] `check_if_fixed` (reload, fingerprint compare, status update)
- [x] `get_dashboard_url` placeholder (real URL in chunk 4)
- [x] Fixture app with console TypeError, 500 route, 404 asset, CORS error, server-side error
- [x] Security tests: traversal, symlink escape, `.env`, size cap, non-local URLs, redaction, strict inputs
- [x] `pnpm mcp:inspect` and stdio smoke test (`pnpm mcp:smoke`)

## Chunk 3: scanners

- [x] Secrets in localStorage, sessionStorage, cookies, bundles, responses (+ redactor)
- [x] Exposed `.env`, `.git/`, source maps
- [x] Security headers
- [x] SEO (meta, canonical, OG, robots, sitemap, viewport, lang, alt, noindex)
- [x] Images and assets
- [x] Dependencies (audit)
- [x] Dev-vs-prod checks
- [x] `scan_security`, `scan_seo`, `scan_assets`, `scan_dependencies` (opt-in), `run_full_scan` tools
- [x] Fixtures with each planted bug + `clean-app` false-positive guard
- [x] Windows: `DEV_COMMAND` via cross-spawn (npm/pnpm/yarn/npx `.cmd`), shell metacharacters rejected

## Chunk 4: live dashboard

- [x] Dashboard server: 127.0.0.1, token, Host/Origin check, SSE
- [x] Vite + React + Tailwind app: sidebar, live feed, detail panel, diff
- [x] All UI states and loaders from `design.md`
- [x] Command palette, keyboard nav, aria-live, themes, reduced motion
- [x] `get_dashboard_url` tool
- [x] Re-scan and Ignore from the UI; Fix and Dry run live since chunk 5 (auto-fixable issues only)
- [x] e2e + axe on broken-app, screenshots in `docs/screens/`

## Chunk 5: fixer, fix_all, check_if_fixed, undo

- [x] Fix engine: plans, exact edits, backups, atomic writes, verify, rollback (`apply_fix`, `preview_fix`)
- [x] Autofixers per issue type; assisted issues go through `apply_fix`; leaked secrets stay manual
- [x] `fix_all` in severity order, then verify each; `undo_fix` for a fix or a run
- [x] Dashboard: Fix, Dry run, Fix all, live status, Undo toast, History
- [x] One fix at a time (mutex), dry-run everywhere, `pnpm dashboard` CLI

## Chunk 6: hardening, tests, COVERAGE.md

- [x] Semgrep step in CI (plus knip, prod audit, history secret scan)
- [x] Security tests: path traversal, symlinks, junctions, Windows path tricks, DNS rebinding, CSRF, redaction, prompt injection, ReDoS
- [x] e2e tests for dashboard (incl. no other origins)
- [x] Error paths: browser crash, attach disconnect, target down (circuit breaker), slow/hung target, shutdown without orphans
- [x] Retention and `clean` command
- [x] vite-app fixture (real Vite + React) and scanner fixes it found
- [x] `COVERAGE.md` with what is and is not covered

## Chunk 7: final verification and full report

- [x] Fresh clone install and run on all fixtures
- [x] `fix_all` success rate measured vs PRD metric
- [x] Docs match behavior
- [x] Final report: done, not done, known risks

## Chunk 8: dashboard redesign (visual only)

- [x] New visual system in `docs/design.md` (warm palette, Geist / Geist Mono / Instrument Serif, pills + 8px, no shadows, motion timings)
- [x] Theme tokens are the only source of style; Tailwind defaults reset; components restyled
- [x] Contrast test for every text and outline pair in both themes (fails on the raw reference values)
- [x] Style-lint test: no raw colors, px radii, shadows or off-scale spacing in components
- [x] Fonts self-hosted (OFL), e2e proves no other origins and that the fonts load
- [x] e2e (16 tests) and axe run in both themes; Lighthouse desktop re-measured
- [x] Screenshots in `docs/screens/redesign/`; COVERAGE RV rows re-verified
- [x] Polish: no-wrap scrolling diff (unified when narrow); Copy for AI primary on assisted issues; mobile Filters toggle and 4 tabs + More; feed rows hide "Found" and "No source file"; clickable overview rows with chevron and aligned severity grid; outline buttons full contrast in light; error page with `pnpm dashboard` / ask-your-AI steps and Retry; palette placeholder and key hints
- [ ] Screenshot approval

## Chunk 9: easy install

- [x] Publishable `fixitbro` package (bundle, dashboard assets, `files` allowlist; not published)
- [x] `fixitbro init` (detection, localhost only, `claude mcp add-json`, `--yes`, `--target`, `--print`, `--client`)
- [x] `fixitbro doctor` and `fixitbro dashboard`
- [x] Unit tests (detection, refusal, `--print`, doctor) and npm-pack smoke
- [x] CI matrix: ubuntu, windows, macos
- [x] README Quick start + Troubleshooting, build.md, CHANGELOG v0.2.0
- [ ] Publish to npm (owner decision)
