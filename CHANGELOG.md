# CHANGELOG.md

Unreleased; version 0.0.0 (not published). One entry per chunk.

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
