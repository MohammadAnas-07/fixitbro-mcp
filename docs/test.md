# test.md

## 1. Golden rule

A test for a bug or fix must **fail before** the change and **pass after**. If it passes before, it does not test the bug. "Fixed" in any report means this test exists and passes.

## 2. Layers

| Layer       | Tool                | Scope                                                                                                      | Where                              |
| ----------- | ------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Unit        | Vitest              | Pure logic in `packages/core` and `packages/shared`: scanners, redactor, path guard, diff builder, schemas | `*.test.ts` next to code           |
| Integration | Vitest + Playwright | MCP tools end to end against fixture apps                                                                  | `packages/mcp-server/**/*.test.ts` |
| e2e         | Playwright Test     | Dashboard on broken-app: token flow, live scan, detail, redaction, ignore, theme, palette, keyboard, axe   | `tests/e2e/`                       |
| Security    | Vitest + Playwright | Attacks on FixItBro itself, localhost only                                                                 | `tests/security/` (chunk 6)        |

## 3. Fixture apps (`tests/fixtures/`)

Small apps that start on a random localhost port, each with planted bugs and a known expected result.

`broken-app` planted bugs (each found by a scanner test in `packages/mcp-server/src/scanners.integration.test.ts`):

| Planted bug                                                 | Expected issue                     | Severity      |
| ----------------------------------------------------------- | ---------------------------------- | ------------- |
| Fake Stripe-format key in `/assets/bundle.js`               | `secret` in JS bundle              | critical      |
| JWT written to localStorage by the bundle                   | `secret` in storage                | high          |
| `/.env` served                                              | `exposure`                         | critical      |
| `bundle.js.map` served                                      | `exposure` source map              | medium        |
| No `<title>`, description, canonical; `noindex` meta        | `seo`                              | high / medium |
| `<img src="/missing-logo.png">`                             | `asset` broken image               | medium        |
| 470 KB BMP without alt, width, height                       | `asset` oversized / alt / unsized  | medium / low  |
| `sid` cookie without flags                                  | `header` cookie                    | medium / low  |
| `/api/public` with `Access-Control-Allow-Origin: *` + creds | `header` CORS                      | high          |
| No CSP / X-Content-Type-Options                             | `header`                           | medium        |
| `debugger`, data `console.log`, hardcoded localhost URL     | `dev_prod`                         | medium        |
| No `.gitignore`; no lockfile                                | `secret` (project), `dependency`   | medium        |
| `/api/data` returns 500                                     | `network` 500 + `server_log` error | high          |
| Fetch to another port without CORS headers                  | `network` CORS                     | high          |

SEO length rules: title 20-70 and description 50-165 characters; a missing robots.txt or sitemap.xml is Info. The Overview risk list shows Medium and above, most severe first (`apps/dashboard/src/lib/report.test.ts`).

`clean-app` is the false-positive guard: it has all security headers, robots, sitemap, favicon, sized images and benign look-alikes (`pk_test_` key, anon JWT, SRI hash, hashed bundle name, password input, the word "token"). A full scan must report no High or Critical issue.

Fake secrets only. Provider-format values are derived at runtime from a hash seed, never committed as literals.

`vite-app` is a real Vite + React dev server (workspace package, so its deps install with `pnpm install`). Tests copy it to the gitignored `.tmp/` and link its `node_modules`. Planted: console TypeError (`greet(undefined)`), `/api/profile` 500, `<img>` without alt (in JSX), no meta description, and a fake key in a `VITE_` variable written to `.env.local` at test time. `packages/mcp-server/src/viteApp.integration.test.ts` asserts all five are found, that Vite-by-design output (source maps, `/package.json`, dev banners, SVG size) is not reported, and what `fix_all` fixes and leaves.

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
- **Dashboard server** (`packages/mcp-server/src/dashboard/server.test.ts`): token on every API route (401), wrong Host / Origin / `null` Origin -> generic 403, SSE replay after `Last-Event-ID` and `reset` for unknown ids, stream cap (503), one scan at a time (409, also while an MCP scan runs), rate limit (429 + `Retry-After`), body cap (413), JSON only (415), bad input (400), static path traversal (404), CSP and headers, binds `127.0.0.1`, random-port fallback, nothing written to stdout.
- **Bind:** server not reachable on non-loopback interfaces.
- **Target guard:** `TARGET_URL=http://example.com` -> refused.
- **Redaction:** planted fake secret never appears in logs, store, SSE events or MCP output (grep all outputs).
- **Probes:** exposure probes only GET the fixed path list on the target origin, never follow redirects; non-local targets are refused.
- **Opt-in audit:** the audit runner is never called without `ALLOW_NETWORK_AUDIT=true` and `confirm: true`.
- **Protected paths:** writes to `.git/`, `node_modules/`, `.fixitbro/` -> rejected.
- **Windows paths:** junctions, 8.3 short names, ADS (`::$DATA`), trailing dots/spaces, device names, case variants -> rejected (`packages/core/src/files/windowsPaths.test.ts`).
- **Prompt injection:** planted page, URL and log text is always wrapped untrusted, and an injected "edit .env" is refused (`injection.integration.test.ts`).
- **ReDoS:** every regex audited (`scripts/regex-audit.mjs`, `redos.test.ts`); pathological redactor inputs < 100 ms.
- **Network:** spies on Node sockets, spawned programs and scan-browser requests show loopback only (`network.integration.test.ts`); e2e checks the dashboard loads nothing from other origins.
- **Resilience:** target down -> breaker, hung page -> step timeout, browser crash -> one restart, shutdown kills the dev command tree, 50 scans keep memory flat.

### 5.1 Fix safety tests

`packages/core/src/fixer/*.test.ts`, `packages/mcp-server/src/*fix*.test.ts`, `tests/e2e/fix.spec.ts`. All copy fixtures to a temp dir; repo fixtures are never modified.

- Traversal, absolute paths, symlink escape (skipped on Windows without symlink rights), protected files (`.env`, lockfiles, `.git`, `node_modules`, build output), files over 200 KB.
- Stale hash refused; `find` matching 0 or 2 times refused; CRLF stays CRLF; missing trailing newline kept.
- Concurrent fix -> 409; spy on the command runner: no git write, no install.
- Leaked secret: no autofixer, AI edits refused with the rotate-first message.
- Verify failure (bad edit / failing `VERIFY_COMMAND` / new High issue) -> rolled back byte-identical.
- Undo restores byte-identical content; undo after a later edit -> conflict, nothing changed.
- One test per autofixer on broken-app: found -> applied -> re-check clears it.
- End to end: scan -> `fix_all(confirm)` -> fewer issues -> `undo_fix({runId})` -> byte-identical.
- Playwright: single fix (diff first), Fix all keyboard-only with confirm dialog, progress, announcements, Undo toast, History; axe on each.

## 6. What we do not test

- Real third-party sites or hosts other than localhost.
- Browsers other than Chromium (v1).
- The 3 vite-app integration tests on Windows CI (`it.skipIf`): the copied fixture cannot resolve `node_modules/vite/bin/vite.js` through its junction there. They run on Linux, macOS and locally on Windows.

## 7. Running

- `pnpm test` (unit + integration; dashboard hooks and reducers run under happy-dom), `pnpm test:e2e`, `pnpm test:security` (scripts added in chunk 1).
- `pnpm test:e2e` needs `pnpm build` first. Each spec file starts FixItBro on its own copy of broken-app (`startSeededApp` in `tests/e2e/app.ts`), collects console errors and a fix suggestion like an AI client would, then drives the dashboard. Every test runs twice, once per theme (Playwright projects `dark` and `light`). axe runs on Overview, feed and detail panel in dark and light (after enter animations finish); serious/critical must be zero.
- Screenshots: `SCREENSHOTS=1 pnpm test:e2e -g screens --project dark` rewrites `docs/screens/redesign/*.jpg`: Overview, Issues and History at 360, 1024 and 1440 px plus the detail panel, both themes (JPEG quality 75 to keep the repo small). `docs/screens/*.png` are the pre-redesign "before" set.
- Lighthouse (manual, chunk 4), live dashboard on broken-app data: desktop performance, accessibility, best practices, SEO all 100; mobile performance 89 (simulated slow 4G), the rest 100. Measured through a local proxy that drops only COOP (Lighthouse cannot trace the COOP process swap) and blocks the never-ending SSE stream (it stalls Lighthouse's network-idle wait). Chunk 8 (redesign), same method, desktop, 3 runs with Chrome: performance 99/100/100, accessibility, best practices and SEO 100 in every run.
- CI runs all of them on every PR, plus `pnpm knip`, `pnpm audit:prod`, `pnpm scan:secrets:history` and Semgrep (`--metrics=off`). `COVERAGE.md` maps the master checklist to tests.

## 8. Real-app check (chunk 10, manual, Windows, temp folder outside the repo)

- Apps: fresh `create-vite` (react), `create-next-app` 16 (Turbopack) and a 6-line Express static server. Flow: `init --print`, `run_full_scan`, `fix_all` dry run (wrote nothing) then confirm, `check_if_fixed`, `undo_fix({runId})` (the run-level undo). Undo restored every file byte for byte in all three.
- Vite: 16 issues, 5 auto-fixed and verified (`.gitignore`, meta, canonical, Open Graph, Twitter). False positives fixed: `alt=""` reported as missing alt, and a 13 KB @2x image reported oversized.
- Next.js: 27 -> 13 issues after fixing false positives: 11 dev source maps and 2 "TODO shipped" in Turbopack runtime chunks (Next dev is now detected like Vite dev). `fix_all` fixes nothing here: metadata lives in `layout.tsx` (assisted).
- Express: 15 issues, 9 auto-fixed (headers in `server.js`, meta, `.gitignore`). `init` cannot detect the port of plain Node (by design; asks, or `--target`).
- Kept as noise: HSTS on plain-http localhost, and missing headers that a dev server never sets. Misses: `X-Powered-By` (Express, Next) is not reported.
