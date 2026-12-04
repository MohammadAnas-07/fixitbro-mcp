# recovery.md

What to do when something goes wrong. All data lives in `PROJECT_ROOT/.fixitbro/`.

## A fix broke my app

- `undo_fix({fixId})` for one fix, or `undo_fix({runId})` for a whole `fix_all`. The dashboard Fixes page has the same buttons.
- Undo refuses when the file changed after the fix (your newer edits win). Then restore by hand from `.fixitbro/backups/<fixId>/`: the files there are the originals, same relative paths.
- Backups of fixes you can still undo are never removed by retention; other backups are kept 7 days after their record is gone.

## FixItBro was killed during a fix

- On the next start, interrupted fixes are marked `failed` with a reason that names their backup folder. Files are not restored automatically (they may be half-changed): compare them with `.fixitbro/backups/<fixId>/` and copy the originals back if needed.

## A store file is corrupt

- FixItBro reads `<file>.json`; if it is broken it moves it to `<file>.json.invalid` and loads `<file>.json.bak` (the previous good copy).
- If both are bad it starts that file empty and logs a warning. Inspect or delete the `.invalid` file.

## Start fresh

- `pnpm clean` (or `fixitbro-mcp clean --yes`) deletes `.fixitbro/`. Undo stops working for old fixes, so do it only when your app is in a good state.

## The browser or target is stuck

- Target down: after 3 failures calls answer "Target unavailable" and retry with backoff (5 s up to 60 s). Start your app; FixItBro recovers by itself.
- A crashed tab or browser is restarted once. In attach mode, restart Chrome with `--remote-debugging-port` and call the tool again.

## Leftover processes

- If FixItBro was killed hard (Task Manager, `kill -9`), the dev server may still run. Windows: `taskkill /PID <pid> /T /F`. macOS/Linux: `kill -- -<pgid>`.

## A secret was found

- FixItBro never auto-fixes secrets. Rotate the key first, move it to an untracked env file or secret manager, then purge it from git history by hand. `pnpm scan:secrets:history` checks every commit.
