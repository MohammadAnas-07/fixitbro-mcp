# CLAUDE.md

FixItBro: MCP server for localhost debugging. Collects console errors, failed network calls, dev-server logs, secrets/security, SEO and asset issues; live dashboard; one-command fix; re-check. Local only.

## Commands

- `pnpm install` (also installs the pre-commit hook)
- `pnpm dev` (dashboard dev server + `tsc --watch` for packages)
- `pnpm build` / `pnpm typecheck` (`tsc -b` for packages, Vite build for dashboard)
- `pnpm lint` (ESLint + Prettier check) / `pnpm format`
- `pnpm test` (Vitest, all packages)
- `pnpm scan:secrets` (tracked files; `--staged` runs in pre-commit; uses gitleaks if installed)

## Folder map

- `apps/dashboard/` Vite + React + TS live UI
- `packages/core/` scanners, redactor, fixer, verifier (pure logic)
- `packages/mcp-server/` MCP tools (stdio) + dashboard HTTP/SSE server
- `packages/shared/` types, zod schemas, config loader
- `tests/fixtures/` broken sample apps; `tests/e2e/` dashboard tests
- `scripts/` dev, lint, secret-scan helpers
- `docs/` prd, architecture, database, tech-stack, rules, design, plan, test, debug, build

## Git

- Branch `main`. Small commits, one logical change each.
- Short imperative titles with prefix: `docs:`, `feat(core):`, `fix(mcp):`, `chore:`.
- No AI mention, co-author or attribution lines in commits, PR titles or PR descriptions.
- PR: short title, 3-5 line plain description.
- Do not merge until CI, Codex and CodeRabbit have all finished and every comment is read. If a review is still running, wait (check every 2 minutes, up to 15 minutes). Merge with a merge commit.
- If a reviewer is rate-limited, wait at most 15 minutes, then proceed and handle its comments in the next chunk.

## Coding (full list: docs/rules.md)

- TypeScript strict, no `any`, named exports only.
- zod validation at every boundary (MCP input, HTTP, CDP events, config, store).
- No empty catch, no floating promises, small functions.
- MCP logs to stderr only.

## Security (full list: docs/architecture.md §6)

- Dashboard on 127.0.0.1 only, random session token, Host + Origin check.
- Targets: localhost / 127.0.0.1 / ::1 only.
- File access limited to PROJECT_ROOT (realpath; block `..` and outside symlinks).
- Redact secrets before logs, store, UI, MCP output.
- Every fix: backup, dry-run, undo. No telemetry.
- Never commit real secrets. Fake values only (`FAKE_API_KEY_EXAMPLE`).

## Lite mode

- While working, run only the tests for the files/packages you changed. Run the full suite, e2e and axe once, just before opening the PR. CI covers the rest.
- No new screenshots, Lighthouse runs or load tests unless asked.
- Do not wait for AI reviewers more than 5 minutes; handle their comments in the next task.
- One small task at a time. No extra scope, no unrequested refactors.
- Reports: max 6 lines (what changed, tests run, what is left). Do not reprint files or long lists.
- Do not re-read files already read this session. Prefer targeted reads (grep, line ranges).

## Working rules

- Read files in `docs/` only when the task needs them.
- Say "fixed" only when a test failed before and passes after.
- Update `docs/plan.md` checkboxes after each chunk.
- End every chunk with a short report: done, not done, risks, what you need.
