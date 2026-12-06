# RELEASE.md

Checklist for making the repo public and publishing `fixitbro` to npm. Checked on 2026-12-06 (branch `chunk-10-release`).

## 1. Before the repo goes public

| Item                       | Result                                                                                                                                                                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| npm name                   | `npm view fixitbro` -> 404: the unscoped name is free.                                                                                                                                                                  |
| Secret scan, current files | `pnpm scan:secrets` -> no secrets found (tracked files).                                                                                                                                                                |
| Secret scan, full history  | `pnpm scan:secrets:history` -> no secrets found (all commits on all refs, 196 commits). Built-in rules; gitleaks was not on PATH, so run `gitleaks git .` once if you have it.                                          |
| Author emails in history   | Every commit (196) is authored with one personal gmail.com address; 11 commits are committed by GitHub (`noreply@github.com`, web merges). **Your decision**: keep it, or rewrite to your GitHub noreply address first. |
| LICENSE                    | MIT, `Copyright (c) 2026 Mohammad Anas`. Shipped in the package.                                                                                                                                                        |
| SECURITY.md                | Present: threat model and how to report a vulnerability.                                                                                                                                                                |
| `.env` files               | Only `.env.example` is tracked; `.env` and `.env.*` are git-ignored.                                                                                                                                                    |

To hide the email: set `git config user.email <id>+<user>@users.noreply.github.com` for new commits. Old commits keep the old address unless you rewrite history (`git filter-repo --mailmap`), which changes every commit id and needs a force push. A `.mailmap` only changes how `git log` shows it, not what the commits contain.

## 2. Files to keep out

- The npm package is an allow-list (`files` in `package.json`): `dist/fixitbro.js`, `dist/ui/**`, `README.md`, `LICENSE`, `package.json`. Source maps are excluded. Nothing else ships, whatever is in the folder.
- Never commit: `.env*` (except `.env.example`), `.fixitbro/`, `.tmp/`, `*.pem`, `*.key`, `CLAUDE.md`, `docs/design-reference.md*` (all in `.gitignore`).
- Also ignored: the locally installed agent skills `.agents/`, `.claude/skills/`, `skills-lock.json`. Not ignored yet, keep out of commits: `.claude/worktrees/` (local agent worktrees).

## 3. Publish (manual, by you)

1. `git checkout main && git pull`, with the release PR merged and CI green.
2. Version: set `version` in `package.json` and `VERSION`, update `CHANGELOG.md`, commit.
3. `pnpm install && pnpm build && pnpm bundle && pnpm smoke:pack`.
4. `npm pack --dry-run`: check the file list below.
5. `npm login` (account with 2FA on, "auth and writes").
6. `npm publish --access public` (asks for the 2FA code). The first release is published from the laptop **without** `--provenance`: that flag only works from a CI provider with OIDC (GitHub Actions with `permissions: id-token: write`), and npm refuses it locally.
7. Only after the publish succeeds: `git tag v<version> && git push origin v<version>`.
8. Check: `npm view fixitbro`, then `npx fixitbro@<version> init --print` in a fresh app.

Later improvement: publish from a GitHub Actions release workflow with `npm publish --provenance --access public`, so each version carries a signed provenance statement linking it to its commit and build.

## 4. Rollback

- Bad release, keep it installable: publish a fixed patch version, then `npm deprecate fixitbro@<bad> "Broken, use <good>"`.
- Within 72 hours of publishing (and no other package depends on it): `npm unpublish fixitbro@<bad>`. That version number can never be reused.
- After 72 hours: deprecate only (npm support handles exceptions).
- Delete a pushed tag only if the publish never happened: `git push origin :refs/tags/v<version>`.

## 5. Dry runs (2026-12-06, version 0.2.0)

- `npm pack --dry-run`: `fixitbro-0.2.0.tgz`, 32 files, 666.1 kB packed, 2.4 MB unpacked. No source maps, sources, tests or fixtures (`pnpm smoke:pack` checks this and runs the installed bin).
- `npm publish --dry-run`: `+ fixitbro@0.2.0`, tag `latest`. It first warned `bin[fixitbro] script name dist/fixitbro.js was invalid and removed`: the published package would have had no `fixitbro` command. Fixed by writing the bin path without `./`; the warning is gone. The `prepare` hook (`simple-git-hooks`) runs on publish; it is harmless but needs a git checkout.
- Root `devDependencies` with `workspace:*` are not a problem: npm ignores devDependencies of the published package.

```text
1.1kB LICENSE
5.0kB README.md
1.7MB dist/fixitbro.js
1.8kB dist/ui/assets/Badges-DXSmF4Vc.js
3.8kB dist/ui/assets/DiffView-DM1rYXwY.js
3.4kB dist/ui/assets/FixActions-BHqbWTiL.js
7.4kB dist/ui/assets/geist-cyrillic-ext-wght-normal-DjL33-gN.woff2
15.1kB dist/ui/assets/geist-cyrillic-wght-normal-BEAKL7Jp.woff2
16.5kB dist/ui/assets/geist-latin-ext-wght-normal-DC-KSUi6.woff2
29.4kB dist/ui/assets/geist-latin-wght-normal-BgDaEnEv.woff2
6.2kB dist/ui/assets/geist-mono-cyrillic-ext-wght-normal-X_5orZeX.woff2
12.9kB dist/ui/assets/geist-mono-cyrillic-wght-normal-DiZS0aHC.woff2
14.7kB dist/ui/assets/geist-mono-latin-ext-wght-normal-Bwz-egvJ.woff2
23.1kB dist/ui/assets/geist-mono-latin-wght-normal-XN7g48iV.woff2
5.8kB dist/ui/assets/geist-mono-symbols2-wght-normal-CO5SzqOn.woff2
7.7kB dist/ui/assets/geist-mono-vietnamese-wght-normal-DadHysG0.woff2
8.0kB dist/ui/assets/geist-vietnamese-wght-normal-6IgcOCM7.woff2
3.8kB dist/ui/assets/HistoryPage-C7WBjFnp.js
395.2kB dist/ui/assets/index-BYYSjJ_K.js
29.1kB dist/ui/assets/index-CxHiEuzB.css
18.3kB dist/ui/assets/instrument-serif-latin-400-normal-BVbkICAY.woff
21.0kB dist/ui/assets/instrument-serif-latin-400-normal-DnYpCC2O.woff2
11.6kB dist/ui/assets/instrument-serif-latin-ext-400-normal-C2je3j2s.woff2
9.9kB dist/ui/assets/instrument-serif-latin-ext-400-normal-CFCUzsTy.woff
10.5kB dist/ui/assets/IssuesPage-Dbz98ceH.js
388B dist/ui/assets/NotFoundPage-BL_njyWS.js
3.4kB dist/ui/assets/OverviewPage-k6Z5SxT8.js
1.2kB dist/ui/assets/SettingsPage-BqW7Yhct.js
241B dist/ui/favicon.svg
638B dist/ui/index.html
286B dist/ui/theme.js
2.8kB package.json
```
