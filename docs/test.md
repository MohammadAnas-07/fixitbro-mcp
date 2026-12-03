# test.md

## 1. Golden rule

A test for a bug or fix must **fail before** the change and **pass after**. If it passes before, it does not test the bug. "Fixed" in any report means this test exists and passes.

## 2. Layers

| Layer       | Tool                | Scope                                                                                                      | Where                              |
| ----------- | ------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Unit        | Vitest              | Pure logic in `packages/core` and `packages/shared`: scanners, redactor, path guard, diff builder, schemas | `*.test.ts` next to code           |
| Integration | Vitest + Playwright | MCP tools end to end against fixture apps                                                                  | `packages/mcp-server/**/*.test.ts` |
| e2e         | Playwright Test     | Dashboard: live feed, fix flow, undo, states, keyboard                                                     | `tests/e2e/`                       |
| Security    | Vitest + Playwright | Attacks on FixItBro itself, localhost only                                                                 | `tests/security/` (chunk 6)        |

## 3. Fixture apps (`tests/fixtures/`)

Small apps that start on a random localhost port, each with planted bugs and a known expected result.

| Planted bug                                      | Expected issue                     | Severity |
| ------------------------------------------------ | ---------------------------------- | -------- |
| `FAKE_API_KEY_EXAMPLE` in localStorage           | `secret` in storage                | critical |
| `/.env` served with fake values                  | `exposure`                         | critical |
| `<img src="/missing.png">`                       | `asset` broken image               | medium   |
| No `<title>`, description, canonical, `lang`     | `seo`                              | low      |
| `/api/boom` returns 500                          | `network` 500 + `server_log` error | high     |
| Fetch to another port without CORS headers       | `network` CORS                     | high     |
| `throw new Error("fixture")` on load             | `console`                          | medium   |
| No CSP / X-Content-Type-Options                  | `header`                           | medium   |
| Hardcoded `http://localhost:3000` in client code | `dev_prod`                         | medium   |
| A clean app                                      | no issues (false-positive check)   | n/a      |

Fake secrets only, never real-looking provider formats.

## 4. Integration flow per fixture

1. Start fixture, point FixItBro at it.
2. Call scan tools; assert each planted bug is found with the right type, severity, file, line.
3. Assert no extra issues on the clean fixture.
4. Call `fix_all` (or `read_file_and_fix`); assert backups exist and diff matches.
5. Call `check_if_fixed`; assert `verified`.
6. Undo; assert file restored byte for byte and issue back to `found`.

## 5. Security tests (FixItBro itself)

- **Path traversal:** `../../etc/passwd`, absolute paths, URL-encoded `..`, Windows `..\\` -> rejected.
- **Symlinks:** link inside root pointing outside -> rejected.
- **DNS rebinding:** request with `Host: evil.example` -> 403.
- **CSRF:** POST with foreign `Origin` or no token -> 403.
- **Bind:** server not reachable on non-loopback interfaces.
- **Target guard:** `TARGET_URL=http://example.com` -> refused.
- **Redaction:** planted fake secret never appears in logs, store, SSE events or MCP output (grep all outputs).
- **Protected paths:** writes to `.git/`, `node_modules/`, `.fixitbro/` -> rejected.

## 6. What we do not test

- Real third-party sites or hosts other than localhost.
- Browsers other than Chromium (v1).

## 7. Running

- `pnpm test` (unit + integration), `pnpm test:e2e`, `pnpm test:security` (scripts added in chunk 1).
- CI runs all of them on every PR. Coverage report goes to `coverage/` and is summarized in `COVERAGE.md` (chunk 6).
