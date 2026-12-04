# design.md

FixItBro dashboard. Local only, runs at 127.0.0.1. One job: show what is broken, what is being fixed, and what is fixed, live.

## 1. Principles

- One primary action per screen: **Fix all** (or **Fix this** in the detail panel).
- Show problems first, details on demand.
- Never rely on color alone. Severity = color + icon + text.
- Never show raw secrets. Always show redacted values (`sk_live_••••a3f9`).
- Everything works with keyboard only.

## 2. Layout

- Left sidebar (persistent): Overview, Console, Network, Server logs, Security, SEO, Assets, History, Settings.
- Top bar: target URL, status dot (connected / scanning / offline), Re-scan button, Ctrl/Cmd+K, theme toggle.
- Main: live issue feed (newest first), grouped by severity. Filters: severity, type, status, file.
- Right panel (opens on click): file and line, evidence (redacted), why it matters, suggested fix, before/after diff, buttons: Fix this, Dry run, Undo, Copy for AI.
- Overview: health score, counts by severity, "Production risk" list (leaks, broken images, missing meta, indexing blockers), last scan time.
- Mobile: sidebar becomes bottom tabs, detail panel becomes full screen.

## 3. Issue states

`found` -> `fixing` -> `fixed` -> `verified` (or `failed`, `ignored`).
Each state has its own icon and short label. Live changes slide in and are announced with `aria-live="polite"`.

## 4. Severity

| Level    | Meaning                                                 | Color + icon      |
| -------- | ------------------------------------------------------- | ----------------- |
| Critical | Leaked key, exposed .env, open credentials              | Red + octagon     |
| High     | 500 errors, broken auth, missing CSRF or CORS wrong     | Orange + triangle |
| Medium   | Broken images, console errors, missing security headers | Amber + circle    |
| Low      | Missing meta, alt text, small SEO gaps                  | Blue + info       |

## 5. Loaders (screen -> type)

- First app boot / auth token check: full-screen loader (only here).
- Issue feed, history, tables: skeleton matching the real rows.
- Running scan: top progress bar + step text ("Checking localStorage... 3 of 8").
- Fix button: spinner inside the button, same width, disabled, blocks double click.
- "Scanning" / "Fixing" badge on an issue: pulsing dot.
- Long list: infinite scroll loader with "End of list" and retry on error.
- No loader if the wait is under 200 ms. Add `aria-busy` and hidden status text.

## 6. UI states (every screen handles the ones that apply)

- Initial: "Connect your app" with target URL input and a Start button.
- Empty: "No issues found" with a Re-scan button and last scan time.
- No search results: suggest clearing filters.
- Error: plain message + Retry. Keep user input.
- Offline / target down: "Your app at localhost:3000 is not responding" + Retry + how to start it.
- Timeout: "Scan took too long" + Retry with longer limit.
- Partial data: show what loaded, mark failed parts with Retry per part.
- Stale data: banner "Showing results from 5 min ago" + Refresh.
- Syncing: small "Live" indicator, turns to "Reconnecting..." if the stream drops.
- Success: tick + "Fixed and verified".
- Toast: "Fix applied" with **Undo** (10 s). Prefer undo toast over confirm dialogs.
- Destructive or file-changing bulk action (Fix all): confirm dialog that lists the files that will change. Backup is always made.
- Disabled: show why ("Run a scan first").
- Rate limit / too many scans: "Wait 12 s" with countdown.
- Permission denied (file outside project root): clear message, no path leak.
- 404 page, 500 page: friendly, with link back to Overview.

## 7. Diff and evidence

- Side-by-side diff on desktop, unified on mobile.
- Monospace font. Line numbers. Changed lines marked with +/- and color.
- Evidence blocks: copy button, redacted by default, no reveal button for secrets.

## 8. Command palette (Ctrl/Cmd+K) and shortcuts

Actions: Re-scan, Fix all, Go to section, Filter by severity, Toggle theme, Copy report.
Shortcuts: `j/k` move in feed, `Enter` open, `f` fix, `u` undo, `r` re-scan, `?` shows shortcut help.

## 9. Visual style

- Clean, dense but calm. Dark theme default, light theme available. Theme switch is instant (no color flash).
- Font: system UI sans for text, monospace for code and evidence.
- Fluid type with `clamp()`. Line length 60-75 characters in text blocks.
- Spacing scale 4/8/12/16/24/32. Radius 8. One accent color.
- Touch targets at least 44x44 px.

## 10. Motion

- All transitions 250 ms or less.
- Only `transform` and `opacity`. No layout animation.
- Entering: scale from 0.97 + fade, 150-200 ms, ease-out. Exiting: shorter, ease-in.
- Dropdowns and popovers: 200 ms or less, start at 0.95.
- Press feedback on buttons: scale 0.97.
- Invalid field: short horizontal shake, 250 ms.
- New feed rows: stagger 30-40 ms, cap at 8 rows.
- Detail panel slides from the right; going back slides to the right.
- Expand/collapse: `grid-template-rows 0fr -> 1fr`.
- Tooltips: first waits 400 ms, neighbours open instantly after.
- No bounce on everyday UI.
- `prefers-reduced-motion`: replace all motion with a plain fade or nothing.

## 11. Accessibility

- Contrast 4.5:1 for text, 3:1 for large text and UI borders. Check with axe and Lighthouse.
- Visible focus ring on everything. Focus moves into dialogs, is trapped inside, returns on close.
- Every input has a visible label. Errors linked with `aria-describedby`.
- Buttons say what they do: "Fix this issue", not "Submit".
- Icons that carry meaning have text labels. Decorative icons use `aria-hidden`.
- New issues announced through `aria-live`. Scan progress exposed as `role="progressbar"`.
- Full keyboard walk-through before release.

## 12. Design laws -> where used

- Von Restorff: Fix all button is the only filled accent button.
- Zeigarnik: scan and fix progress bar, "3 of 8 fixed" checklist.
- Progressive disclosure: feed shows title and severity; detail panel shows evidence and diff.
- Hick's law: max 3 primary actions per issue (Fix, Dry run, Ignore); Undo and Copy for AI go in a menu.
- Fitts's law: large Fix button at the bottom of the detail panel, near the thumb on mobile.
- Proximity and common region: evidence, diff and actions grouped in cards.
- Recognition over recall: command palette lists every action by name.
- Pareto: Critical and High issues always on top; Fix all targets them first.
- Default effect: dry run is on by default for the first fix.
- Tesler's law: tool detects the file, line and fix; user just approves.
- Cognitive load: one panel open at a time.
- Aesthetic-usability: consistent spacing, type and icons.
- Occam's razor: no settings page clutter; only target URL, project root, theme.
- Serial position: Overview and Re-scan at the start and end of navigation.

## 13. Content tone

Plain English. Say what broke, why it matters in production, what the fix does. No jargon, no scare words, no "100% secure" claims.

## Theme tokens

All colors, fonts, spacing, radii, shadows and motion live in `apps/dashboard/src/theme/tokens.css` (CSS variables; Tailwind `@theme` exposes them as utilities such as `bg-panel`, `shadow-overlay`, `min-w-menu`). Components never hard-code style values; logic lives in hooks and `lib/`, components only display.
