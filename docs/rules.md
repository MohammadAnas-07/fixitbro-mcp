# rules.md

## 1. Coding

- TypeScript `strict: true`, plus `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`.
- No `any`. Use `unknown` and narrow it, or a zod schema.
- Validate with zod at every boundary: MCP tool input, HTTP input, CDP events, config, env, store reads, file contents parsed as JSON.
- No empty `catch`. Either handle, rethrow with context, or log and return a typed error.
- No floating promises. `await` or explicitly `void` with a comment.
- Small functions: one job, ideally under 40 lines. Split when a function needs "and" to describe it.
- Pure logic in `packages/core`; side effects (fs, browser, network) behind small, injectable modules.
- No default exports. Named exports only.
- No magic strings for event names, issue types or statuses: use shared enums/consts.

## 2. Naming

- Files: `kebab-case.ts`. Tests: `*.test.ts` next to the code.
- Types and classes: `PascalCase`. Functions and variables: `camelCase`. Constants: `UPPER_SNAKE_CASE`.
- zod schemas: `IssueSchema`, inferred type `Issue`.
- Functions start with a verb: `scanHeaders`, `redactSecret`, `applyFix`.
- Booleans start with `is`, `has`, `can`, `should`.
- MCP tool names: `snake_case` (`get_console_errors`).

## 3. Errors and logs

- Typed errors with a `code` (`PATH_OUTSIDE_ROOT`, `TARGET_UNREACHABLE`).
- Log levels: `error`, `warn`, `info`, `debug`. Default `info`.
- Every log line passes the redactor. Never log tokens, env values or file contents.
- MCP stdio: logs go to stderr only; stdout is reserved for the protocol.

## 4. Git

- Branch `main`. Feature work on short branches, merged by PR.
- Small commits, one logical change each.
- Titles: short, imperative, conventional prefix: `docs: add PRD`, `feat(core): add header scanner`, `fix(mcp): reject paths outside root`.
- No AI mention, co-author or attribution lines in commits, PR titles or PR descriptions.
- PR: short title, 3-5 line plain description (what, why, how tested).
- Never commit `.env`, keys, `.fixitbro/` or backups. Secret scan runs before push and in CI.

## 5. Security rules for FixItBro itself

- Dashboard binds to `127.0.0.1` only. Random session token per start. Check `Host` and `Origin` on every request.
- Only talk to localhost targets (`localhost`, `127.0.0.1`, `::1`). Refuse anything else.
- File access: resolve real path, must stay inside `PROJECT_ROOT`; block `..`, outside symlinks, `.git/`, `node_modules/`.
- Redact secrets before they reach logs, store, UI or MCP output.
- Every fix: backup first, dry-run available, undo available. No fix runs shell commands.
- No telemetry. No outbound network calls except to the local target.
- No `eval`, `new Function`, or `child_process` with user-controlled strings.
- Test data uses obviously fake secrets only (e.g. `FAKE_API_KEY_EXAMPLE`), never real-looking provider formats.
- Security tests only against localhost fixtures.

## 6. Honesty

- Say "fixed" only when `check_if_fixed` passed. Otherwise say "applied, not verified" or "failed".
- Reports list what was not done or not tested.

## 7. Done means

- Lint, typecheck and tests pass.
- New behavior has a test that failed before and passes after.
- Docs updated if behavior or commands changed; `docs/plan.md` checkboxes updated.
