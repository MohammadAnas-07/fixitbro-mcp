# CHANGELOG.md

One entry per chunk. Not published to npm.

## Unreleased

- Fixed: issue panel footer hid the last line of text

## v0.3.1 (2026-12-09), fix prompts and history hints

- Fix prompts, history hints, copy feedback, clearer button names and contrast fixes (PR #28).
- E2E: the fixture is copied without a local `.fixitbro` store.
- Button and text clarity pass: three button levels (Primary, Secondary, Tertiary), badges and section labels never look clickable, scan rows open from a real button, and the same action has the same name on every page; enforced by `jsx-a11y` lint rules and a per-page affordance e2e check (PR #30).
- Sidebar nav items have no border: icon plus label, hover fill, filled current page and a focus ring (PR #30).
- Screen readers hear one line when a scan finishes, such as "Scan finished: 5 issues, 2 critical", even when every issue was already stored (PR #30).
- E2E: the scan test waits for the loaded list and checks a real new finding instead of only a changed row count (PR #30).
- Versions bumped to 0.3.1.

Details:

- New MCP tool `get_fix_prompt({kind, findingIds?, scope?, detail?})`: one ready prompt for seo, ui_ux, security, performance, errors, system_design (a review plan, no code changes) or top_issues (fix up to 5 listed findings, then check_if_fixed). It is built only on request, from real finding ids, severity, file:line and short evidence, plus the stack from package.json. Findings are wrapped as untrusted data, and secret values are never included. If a kind has no findings, you get the generic audit prompt.
- Templates are plain text in `packages/core/src/prompts/` with `{{findings}}`, `{{stack}}` and `{{rules}}`.
- Scan tools end with one line, `Need a ready prompt? get_fix_prompt kind=...`, only when findings are fixable or assisted.
- New MCP prompt `/mcp__fixitbro__prompt`: gets the prompt for the top category.
- Dashboard: a Get fix prompt button on each issues page and on each issue, "Review design" on All issues, and "Copy fix prompt" on Overview "Fix these first" (a top_issues prompt for exactly those findings). Each opens a panel with the prompt, its size ("N findings, about N tokens") and Copy prompt.
- Dashboard: every copy button shows "Copied" with a check for 2 s, announces the copy and shows a short toast; when the clipboard is blocked the text is selected with "Press Ctrl+C to copy". "Copy for AI" is now "Copy issue details". Light theme primary buttons use the accent colour; muted text has more contrast in both themes.
- History hints in `get_finding` and `get_fix_prompt`, read from the existing fix records in `.fixitbro/` (issue ids are stable per fingerprint), with no new storage: "Regression: fixed by ... came back." and "Tried before: ..., rolled back because ...".

## v0.3.0 (2026-12-09), dashboard redesign and working controls

- Dashboard redesign: new shell, Overview, Issues, History and Settings layouts (PR #26).
- Every dashboard control works, checked by an every-control e2e test (PR #25).
- Low-token tool output shipped in v0.2.4.
- Versions bumped to 0.3.0.

Details:

- Every dashboard control does something. New e2e `tests/e2e/controls.spec.ts` activates every button, link, tab, select and input on every page (and in the detail panel, menus, dialogs, fix plan, History, first-run and mobile views) and fails if nothing visible changed.
- Removed the Dry run button: it did the same as Fix this issue. That button is now **Preview fix** (diff, writes nothing), then Apply fix.
- New: severity tabs with counts (replace the severity select), Sort (severity, newest, most seen, file), click an open issue to close it, copy issue id, copy path, Copy fix command (`preview_fix` or `read_file_and_fix` with the issue id), pause/resume live updates, refresh data.
- The palette hides commands that would do nothing (go to the current page, clear no filters).
- The lost-connection banner now says "Connection lost"; "Live updates paused" is only shown when you pause.
- History and Settings use the same page width, padding and section labels as Overview. First-run button reads "Scan now".
- Open in editor is not offered: the dashboard state has no project root and the API is unchanged, so the path is copyable instead.
- Visual polish on the same tokens (no new colors or fonts): four type sizes (12/14/18/36), an 8px spacing grid (lint-enforced), one soft shadow for overlays only, motion under 200 ms. Instrument Serif is used for page titles only.
- Shell: collapsible sidebar grouped into Issues and Workspace with icons and open counts; top bar with status dot, target URL, last scan or scan progress, Fix all and one filled **Scan now** (Re-scan is renamed everywhere). Pause, refresh and shortcuts moved under More. Status and progress stay pinned while scrolling. Disabled buttons say why.
- Overview: health score with a plain-language label (never "Healthy" without a finished scan), severity counts that open the filtered list, "Fix these first" (top 5 by impact), live activity and recent fixes with Undo.
- Issues: page heading, Show more after 50 rows, arrow keys on severity tabs, remembered filters (localStorage, validated, try/catch), sticky fix actions in the detail panel, a confirmation after Ignore.
- History: scans in a table with a sticky header, sortable columns, keyboard row selection and paging.
- Tests: the controls crawl runs in dark and light; axe checks WCAG 2.2 AA on every page, the detail panel, the top bar menu and the no-data states in both themes; the keyboard walk-through starts the scan by Tab and Enter. New screenshots in `docs/screens/redesign/` at three widths.
- No API, scanner or MCP tool changes.

## v0.2.4 (2026-12-09), low-token tool output

- MCP tool output is short text instead of JSON for the scan, log and fix tools. Scans return the health score, counts by severity and the top 5 findings as `id | severity | title | file:line | fixable`. `detail: "full"`, `limit` and `offset` page through the rest.
- New `get_finding({id})` returns the full detail of one finding.
- `get_console_errors`, `get_network_errors` and `get_server_logs` dedupe identical entries, show the latest 20 (`limit` for more) and cut each message at about 300 characters.
- `get_dashboard_url` opens the dashboard in the browser and returns one line. `serve --no-open`, `CI` or a Linux box without a display turn opening off; the call never fails because of it.
- `preview_fix` and `fix_all` show a short diff (40 lines max) or a `fix id | file | change | safe` table, plus the next command and what to tell the user.
- `fix_all` groups skipped issues by reason, most severe group first, with up to 2 example issues each (`id | file | title`); `detail: "full"` lists every skipped issue.
- New MCP prompts: `/mcp__fixitbro__scan`, `/mcp__fixitbro__fix`, `/mcp__fixitbro__dashboard`.
- Shorter tool descriptions and input schemas: tools/list is about 43% smaller. One-line untrusted marker instead of a paragraph.
- The dashboard API is unchanged and still gets full findings.
- `scripts/measure-tokens.mjs` prints the size of every tool answer.
- Versions bumped to 0.2.4.

## v0.2.3 (2026-12-07), fixes: no-data state, dashboard flags, dev-server headers

- Overview shows "—" / "No data" and "Could not scan: target offline" (or "Not scanned yet") until a scan completes on a reachable target.
- `fixitbro dashboard` accepts `--target` and `--root`; with nothing configured it prints one line: run `fixitbro init` first or pass `--target`.
- Dev-server (Vite, Next dev, webpack/CRA) header findings are capped at Low, get a "set this in production" note and are left out of the health score.
- README and docs/build.md: npx first, global install, header tip, "Target offline" troubleshooting; "after npm release" notes removed.
- Overview content is centered (max-width 1200px).
- Versions bumped to 0.2.3.

## v0.2.2 (2026-12-06), fixes: ::1 dev servers, SEO noise, .fixitbro ignores itself

- Fixed: `init` run through `npx` registered a path inside npm's temporary npx cache, which can be pruned, so the MCP later failed with `CONNECTION_CLOSED`. It now detects the cache (`_npx` or `npm-cache` in the path) and registers `npx -y fixitbro@<version> serve` (`cmd /c npx ...` on Windows). A global or local install still registers `node` plus its stable path. `init` and `--print` show which mode was used. New `fixitbro serve` command runs the MCP server over stdio (no command still does too). README documents `npm i -g fixitbro`.
- Fixed: a dev server listening only on `::1` (Vite on Windows) was reported offline because only `127.0.0.1` was tried. The reachability check, the browser and the scanners now try `127.0.0.1`, `[::1]` and the host as given, and use the address that answers. Still localhost only.
- The offline message names the addresses tried and suggests `--host 127.0.0.1` for Vite.
- A successful check closes the circuit breaker at once instead of waiting out the backoff.
- Less SEO noise: titles are flagged only outside 20-70 characters, descriptions outside 50-165; a missing robots.txt or sitemap.xml is Info. The Overview "Production risk" list is sorted by severity and shows Medium and above only.
- Fixed: `.fixitbro/` showed up as untracked and could be committed with its backups (original files, possibly with secrets). FixItBro now writes `.fixitbro/.gitignore` containing `*` when it creates the folder, and adds it to an existing folder that lacks it. An existing file is kept. Your own `.gitignore` is never edited.

## v0.2.0 (2026-12-05), chunk 9: easy install

- Publishable `fixitbro` package (esbuild bundle + built dashboard, `files` allowlist). Not published yet.
- `fixitbro init`: detects dev command and port, localhost only, registers with `claude mcp add-json` (args array, no shell); `--yes`, `--target`, `--print`, `--client claude-desktop|cursor|vscode` (print only).
- `fixitbro doctor` (one fix hint per failed check, exit 1 on failure) and `fixitbro dashboard`.
- CI: tests, build and an npm-pack install smoke on ubuntu, windows and macos.
- The 3 vite-app integration tests are skipped on Windows CI only (the copied fixture cannot resolve `vite` there); they pass locally on Windows.

## v0.1.0 (2026-12-05), chunk 7: final verification

- `BLOCK_EXTERNAL` option (default false, launch mode only); external origins listed as info third-party issues.
- Fixed: refused page loads while the dev server is still starting were reported as network issues.
- Fixed (independent review): undo derives the backup folder from the fix id and checks the backup hash; a `.fixitbro` or `backups` folder that is a link is refused; the redactor masks the captured secret, not an earlier copy, and covers `:pw@`, `Token`, `*PASS*` names and `hf_` tokens.
- Fixed: after "Fix this issue" focus moves to the plan, so Tab reaches "Apply fix".
- The browser context is recycled every 25 scans so Chromium caches do not build up on long sessions.
- Fixed: fix-route 429 answers now send `Retry-After`.
- Git-write spy test; keyboard-only walk-through test (scan, open, fix, undo, history).
- MIT license, README rewrite, `SECURITY.md` dev-only advisories, `COVERAGE.md` owner decisions, `docs/FINAL_REPORT.md`.

## Chunk 6: hardening

- Windows path hardening (junctions, 8.3 names, ADS, device names, case, trailing dots); `normalizeProjectPath`.
- Prompt-injection defence: untrusted wrappers, AI edit caps, first apply is a dry run.
- Scanner robustness: ReDoS audit, size caps, store `.bak`/`.invalid` recovery.
- Resilience: target circuit breaker, browser crash restart, step timeouts, clean shutdown of the dev command tree, SSE backpressure.
- Privacy: loopback-only network proof, store retention and 50 MB cap, `pnpm clean`, `docs/PRIVACY.md`.
- vite-app fixture; fixed Vite dev-server false positives (source maps, package.json, dev banners), SVG oversize, autofix labels for JSX.
- Windows rename retry when a dev-server watcher holds a store file.
- Supply chain: cross-spawn 7.1.2, Semgrep, knip, prod audit, history secret scan, package `files` allowlists.

## Chunk 5: fixer

- `preview_fix`, `apply_fix`, `fix_all`, `check_if_fixed`, `undo_fix`; backups, rollback, verify.

## Chunk 4: dashboard

- Live dashboard (SSE), issues, fixes, history, settings; axe-checked.

## Chunk 3: scanners

- Security, secrets, exposure, headers, SEO, assets, prod-risk, dependency scanners.

## Chunk 2: MCP core

- MCP server with console, network, server-log and dashboard tools.

## Chunk 1: scaffold

- pnpm monorepo, shared config and schemas, lint, CI, secret scan hook.
