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
- [ ] Semgrep in CI (moved to chunk 6)
- [x] Pin versions, commit lockfile
- [x] Redacting stderr logger in `packages/shared`
- [x] Pre-commit hook: secret scan on staged files + lint-staged

## Chunk 2: MCP server + 5 core tools

- [ ] stdio MCP server with tool registration and zod input validation
- [ ] Browser driver (Playwright + CDP), localhost-only guard
- [ ] Log collector (last 100 lines ring buffer)
- [ ] `get_console_errors`, `get_network_errors`, `get_server_logs`
- [ ] `read_file_and_fix` with root guard, backup, dry-run
- [ ] `check_if_fixed`
- [ ] Fixture app with console error, 500 route, CORS error

## Chunk 3: scanners

- [ ] Secrets in localStorage, sessionStorage, cookies, bundles, responses (+ redactor)
- [ ] Exposed `.env`, `.git/`, source maps
- [ ] Security headers
- [ ] SEO (meta, canonical, OG, robots, sitemap, viewport, lang, alt, noindex)
- [ ] Images and assets
- [ ] Dependencies (audit)
- [ ] Dev-vs-prod checks
- [ ] `scan_security`, `scan_seo`, `scan_assets` tools
- [ ] Fixtures with each planted bug

## Chunk 4: live dashboard

- [ ] Dashboard server: 127.0.0.1, token, Host/Origin check, SSE
- [ ] Vite + React + Tailwind app: sidebar, live feed, detail panel, diff
- [ ] All UI states and loaders from `design.md`
- [ ] Command palette, keyboard nav, aria-live, themes, reduced motion
- [ ] `get_dashboard_url` tool

## Chunk 5: fixer, fix_all, check_if_fixed, undo

- [ ] Fix generators per issue type
- [ ] `fix_all` in severity order, then verify each
- [ ] Undo from backup (tool + dashboard button)
- [ ] Per-file lock, dry-run everywhere

## Chunk 6: hardening, tests, COVERAGE.md

- [ ] Semgrep step in CI
- [ ] Security tests: path traversal, symlinks, DNS rebinding, CSRF, redaction
- [ ] e2e tests for dashboard
- [ ] Error paths: browser missing, port busy, target down
- [ ] Retention and `clean` command
- [ ] `COVERAGE.md` with what is and is not covered

## Chunk 7: final verification and full report

- [ ] Fresh clone install and run on all fixtures
- [ ] `fix_all` success rate measured vs PRD metric
- [ ] Docs match behavior
- [ ] Final report: done, not done, known risks
