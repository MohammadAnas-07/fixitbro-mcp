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
- Top bar: target URL, status dot (live / scanning / paused / offline), Fix all, Re-scan, pause/resume live updates, refresh data, Ctrl/Cmd+K, theme toggle.
- Main: live issue feed, grouped by severity (newest first inside a group) or one list sorted by newest, most seen or file. Severity tabs with counts; filters: search, category, status, file. Clicking a row opens its detail panel; clicking it again closes it.
- Right panel (opens on click): file and line, evidence (redacted), why it matters, suggested fix, before/after diff, issue id and path with copy buttons, buttons: autofix issues get Preview fix (diff, writes nothing) then Apply fix; assisted and manual issues get Copy for AI as the primary (no disabled Fix). Undo, Copy fix command and Ignore live in More.
- Overview: health score, counts by severity, "Production risk" list (leaks, broken images, missing meta, indexing blockers), last scan time.
- Mobile: sidebar becomes a bottom bar of four tabs (Overview, All issues, Security, History) plus "More" for the rest; filters sit behind a "Filters" toggle; Clear all shows only while a filter is active; detail panel becomes full screen.

## 3. Issue states

`found` -> `fixing` -> `fixed` -> `verified` (or `failed`, `ignored`).
Each state has its own icon and short label. Live changes slide in and are announced with `aria-live="polite"`.

## 4. Severity

Severity colors are muted and warm-leaning so they sit in the palette without shouting. Each one is always paired with its icon and its text label inside a pill (tinted fill, colored text); color alone never carries the meaning.

| Level    | Meaning                                                 | Icon     | Dark text / fill      | Light text / fill     |
| -------- | ------------------------------------------------------- | -------- | --------------------- | --------------------- |
| Critical | Leaked key, exposed .env, open credentials              | Octagon  | `#F08C7C` / `#3A2622` | `#A33A2A` / `#F6E1DC` |
| High     | 500 errors, broken auth, missing CSRF or CORS wrong     | Triangle | `#E3A06A` / `#382A1F` | `#8E4A14` / `#F5E4D3` |
| Medium   | Broken images, console errors, missing security headers | Circle   | `#D6C27A` / `#33301F` | `#6E5A0E` / `#F1EBCF` |
| Low      | Missing meta, alt text, small SEO gaps                  | Info     | `#9DB8D6` / `#262C33` | `#3D5E8A` / `#D3E0F5` |

Info notices use `#D3E0F5` (light) / `#262C33` (dark) fills; success uses the sage family (`#A8C08A` on dark, `#4A6630` on `#E3E9D5` light).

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

- Diff: side-by-side only when its container is wide (the detail panel is narrower, so it shows unified); lines never wrap, the block scrolls sideways.
- Geist Mono, 12px, line numbers. Changed lines marked with +/- text and a tinted row (sage for added, warm red for removed). 8px radius, 1px divider border, page-color background.
- Evidence blocks: same mono block style, copy button, redacted by default, no reveal button for secrets.

## 8. Command palette (Ctrl/Cmd+K) and shortcuts

Actions: Re-scan, Fix all, Go to section, Filter by severity, Clear all filters, Pause/Resume live updates, Refresh data, Toggle theme, Show keyboard shortcuts. A command that would do nothing (going to the page you are on, clearing no filters) is not listed.
Shortcuts: `j/k` move in feed, `Enter` open, `r` re-scan, `?` shows shortcut help, `Esc` closes.

Every control does something visible: `tests/e2e/controls.spec.ts` activates each button, link, tab, select and input on every page and fails if nothing changed. No placeholder or "coming soon" controls.

## 9. Visual style

Warm, quiet, editorial. Hierarchy comes from type, spacing and alignment, not from color or decoration. The palette and type roles take their feel from `docs/design-reference.md` (reference only; none of that site's brand, fonts, copy or layout is used).

### Color

Dark is the default; light is one click away and switches without a flash.

| Role                             | Dark      | Light     | Notes                                                 |
| -------------------------------- | --------- | --------- | ----------------------------------------------------- |
| Page (`bg`)                      | `#201F1A` | `#F5F5F5` |                                                       |
| Panel (`panel`)                  | `#2A2822` | `#FAFAFA` | First raised step                                     |
| Raised (`raised`)                | `#34322A` | `#E1DCD7` | Hover, selected, toasts                               |
| Divider (`line`)                 | `#413F32` | `#D6D1CB` | Decorative hairlines between regions only             |
| Strong divider (`line-strong`)   | `#615E50` | `#B9B4AD` | Dialog, menu and toast edges                          |
| Control outline (`line-control`) | `#8A877A` | `#6E6D65` | Every input, select, secondary button, filter: >= 3:1 |
| Text (`fg`)                      | `#FAFAFA` | `#201F1A` |                                                       |
| Secondary text (`muted`)         | `#A09F98` | `#5C5B54` | >= 4.5:1 on every surface                             |
| Icon / decoration (`icon`)       | `#7A7970` | `#7A7970` | Never used for text                                   |
| Primary fill (`accent`)          | `#EBAB66` | `#201F1A` | Text on it: `#201F1A` dark, `#FAFAFA` light           |
| Focus ring (`focus`)             | `#EBAB66` | `#201F1A` | 2px, 2px offset                                       |

Contrast gaps in the reference are closed on purpose: `#A09F98` is never an outline on light (it is 2.5:1 on white; controls use `#6E6D65`), light secondary text is `#5C5B54` (the reference `#67665F` falls to 4.2:1 on `#E1DCD7`), dark control outlines are `#8A877A` (the reference `#615E50` is 2.5:1), and `#7A7970` is icon-only. Dividers (`line`, `line-strong`) separate regions and are not control boundaries, so they are exempt from the 3:1 rule; this exemption is listed explicitly in `tokens.test.ts`.

### Type

Self-hosted, OFL-licensed, no CDN (see `docs/LICENSES.md`).

- **Geist** (sans): all UI and body text. Body 14-16px, dense rows 14px.
- **Geist Mono**: code, evidence, diff, file paths, counts and meta, and small uppercase section labels (12px, 0.1em tracking, `label-mono`).
- **Instrument Serif** (display only, weight 400): page titles (36px) and the health score number (72px). Never bold, never for body.
- Root size 16px. Minimum text size 12px.

### Shape, depth and spacing

- Pill radius (9999px) for buttons, chips, filters, nav items and status/severity badges. 8px for cards, inputs, panels, dialogs, toasts and the diff block. Nothing else.
- No drop shadows, glows or gradients. Layers separate by a border and a surface step (`bg` -> `panel` -> `raised`). Dialogs sit on a dim scrim.
- Spacing scale 4/8/12/16/24/32. Large 80/120 spacing only on empty and onboarding screens.
- One filled primary per screen (Von Restorff): Fix all in the top bar, or Fix this while the detail panel is open (Fix all drops to an outline button then). Everything else is outline or ghost.
- Touch targets at least 44x44 px.

### Anti-template rules

No default Tailwind palette (it is reset in the tokens file, so `bg-blue-500` generates nothing), no purple/blue gradients, no glow, no emoji icons, no rounded-2xl on everything, no uniform grids of icon+title+text cards, no centered hero blocks inside the app, no decorative gradients. Overview stats are one bordered band with dividers, not a card grid. Empty and error states are left-aligned. Copy is plain and specific.

## 10. Motion

- Only `transform` and `opacity` animate. No layout animation. No 500 ms anything.
- Durations: 150 ms for hover and press, 250 ms for panels, dialogs and rows entering.
- Easing: `cubic-bezier(0.4,0,0.2,1)` for moves, `cubic-bezier(0,0,0.2,1)` for enter, `cubic-bezier(0.4,0,1,1)` for exit.
- Entering: scale from 0.97 + fade. Dropdowns and popovers start at 0.95.
- Press feedback on buttons: scale 0.97.
- Invalid field: short horizontal shake, 250 ms.
- New feed rows: stagger 30-40 ms, cap at 8 rows.
- Detail panel slides from the right; going back slides to the right.
- Expand/collapse: `grid-template-rows 0fr -> 1fr`.
- Tooltips: first waits 400 ms, neighbours open instantly after.
- No bounce on everyday UI.
- `prefers-reduced-motion`: replace all motion with a plain fade or nothing.

## 11. Accessibility

- Contrast 4.5:1 for text, 3:1 for large text and control outlines. `tokens.test.ts` checks every pair in both themes; axe and Lighthouse check the rendered pages.
- Focus ring: 2px solid, amber on dark, `#201F1A` on light, 2px offset.
- Visible focus ring on everything. Focus moves into dialogs, is trapped inside, returns on close.
- Every input has a visible label. Errors linked with `aria-describedby`.
- Buttons say what they do: "Fix this issue", not "Submit".
- Icons that carry meaning have text labels. Decorative icons use `aria-hidden`.
- New issues announced through `aria-live`. Scan progress exposed as `role="progressbar"`.
- Full keyboard walk-through before release.

## 12. Design laws -> where used

- Von Restorff: one filled button per screen (Fix all, or Fix this while the detail panel is open).
- Zeigarnik: scan and fix progress bar, "3 of 8 fixed" checklist.
- Progressive disclosure: feed shows title and severity; detail panel shows evidence and diff.
- Hick's law: max 2 primary actions per issue (autofix: Preview fix, More; others: Copy for AI, More); Undo, Ignore and the secondary copies go in More.
- Fitts's law: large Fix button at the bottom of the detail panel, near the thumb on mobile.
- Proximity and common region: evidence, diff and actions grouped in divided sections of the detail panel.
- Recognition over recall: command palette lists every action by name.
- Pareto: Critical and High issues always on top; Fix all targets them first.
- Default effect: the first fix step is always a preview; nothing is written until Apply fix.
- Tesler's law: tool detects the file, line and fix; user just approves.
- Cognitive load: one panel open at a time.
- Aesthetic-usability: consistent spacing, type and icons.
- Occam's razor: no settings page clutter; only target URL, project root, theme.
- Serial position: Overview and Re-scan at the start and end of navigation.

## 13. Content tone

Plain English. Say what broke, why it matters in production, what the fix does. No jargon, no scare words, no "100% secure" claims.

## Theme tokens

All colors, fonts, type sizes, spacing, radii and motion live in `apps/dashboard/src/theme/tokens.css`: CSS variables per theme, mapped into Tailwind with `@theme` (utilities such as `bg-panel`, `border-line-control`, `font-display`, `text-score`, `rounded-pill`, `label-mono`). Tailwind's default color, radius, shadow and type scales are reset there. Components never hard-code style values; `style-lint.test.ts` fails on a raw hex/rgb color, px value, arbitrary value, default radius, shadow or off-scale spacing in any component. Logic lives in hooks and `lib/`; components only display.
