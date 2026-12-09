# design.md

FixItBro dashboard. Local only, runs at 127.0.0.1. One job: show what is broken, what is being fixed, and what is fixed, live.

## 1. Principles

- One primary action per screen: **Scan now** in the top bar, or the detail panel's fix action while it is open, or the first-run Scan now.
- Show problems first, details on demand.
- Never rely on color alone. Severity = color + icon + text.
- Never show raw secrets. Always show redacted values (`sk_live_••••a3f9`).
- Everything works with keyboard only.

## 2. Layout

- Left sidebar (collapses to icons; labels stay as tooltips and for screen readers): Overview, then **Issues** (All issues, Console, Network, Server logs, Security, SEO, Assets) and **Workspace** (History, Settings), each with an icon and its open count.
- Top bar (pinned with the scan and fix progress bars): status dot (live / scanning / paused / reconnecting / offline) with text, target URL, last scan time or "Scanning 3 of 8", Fix all (Secondary), Scan now (Primary, always), More (Tertiary: pause/resume live updates, refresh data, keyboard shortcuts), Ctrl/Cmd+K, theme toggle. Disabled buttons carry a tooltip with the reason.
- Main: live issue feed, grouped by severity (newest first inside a group) or one list sorted by newest, most seen or file. Severity tabs with counts; filters: search, category, status, file. Clicking a row opens its detail panel; clicking it again closes it.
- Right panel (opens on click): file and line, evidence (redacted), why it matters, suggested fix, before/after diff, issue id and path with copy buttons, buttons: autofix issues get Preview fix (diff, writes nothing) then Apply fix; assisted and manual issues get Copy issue details as the primary (no disabled Fix). Undo, Copy fix command and Ignore live in More.
- Overview (centered, max 1200px): one band with the health score and a plain-language label ("Needs attention: a few problems are worth fixing before you ship"; "No data" until a scan finishes), open issues, and counts by severity (each opens the filtered list); then "Fix these first" (top 5 open issues by severity, times seen, then auto-fixable) beside live Activity (last 6 scans, findings and fixes) and Recent fixes with Undo.
- History: fix runs with Undo, and scans as a table (sticky header, sortable columns, Up/Down and Enter/Space to select a row and see its severity breakdown, 10 rows a page; scrolls sideways on narrow screens).
- Issues: page title, then the filters; the feed renders 50 rows and a "Show more" button adds 50 at a time. Filters and theme are remembered in localStorage.
- Mobile: sidebar becomes a bottom bar of four tabs (Overview, All issues, Security, History) plus "More" for the rest; filters sit behind a "Filters" toggle; Clear all shows only while a filter is active. Below 1024px the detail panel is a full-screen overlay (so the feed never gets squeezed); from 1024px it sits beside the feed, pinned under the top bar.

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
- Empty: "No issues found" with a Scan now button and last scan time.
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

Actions: Scan now, Fix all, Go to section, Filter by severity, Clear all filters, Pause/Resume live updates, Refresh data, Toggle theme, Show keyboard shortcuts. A command that would do nothing (going to the page you are on, clearing no filters) is not listed.
Shortcuts: `j/k` move in feed, `Enter` open, `r` scan now, Left/Right in the severity tabs, Up/Down in menus and the scans table, `?` shows shortcut help, `Esc` closes.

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
| Secondary text (`muted`)         | `#B0AFA8` | `#56554E` | >= 4.5:1 on every surface                             |
| Icon / decoration (`icon`)       | `#7A7970` | `#7A7970` | Never used for text                                   |
| Primary fill (`accent`)          | `#EBAB66` | `#9C5412` | Text on it: `#201F1A` dark, `#FAFAFA` light           |
| Focus ring (`focus`)             | `#EBAB66` | `#201F1A` | 2px, 2px offset                                       |

Contrast gaps in the reference are closed on purpose: `#A09F98` is never an outline on light (it is 2.5:1 on white; controls use `#6E6D65`), light secondary text is `#56554E` (the reference `#67665F` falls to 4.2:1 on `#E1DCD7`), dark control outlines are `#8A877A` (the reference `#615E50` is 2.5:1), and `#7A7970` is icon-only. Dividers (`line`, `line-strong`) separate regions and are not control boundaries, so they are exempt from the 3:1 rule; this exemption is listed explicitly in `tokens.test.ts`.

### Type

Self-hosted, OFL-licensed, no CDN (see `docs/LICENSES.md`).

- **Geist** (sans): all UI and body text. Body 14-16px, dense rows 14px.
- **Geist Mono**: code, evidence, diff, file paths, counts and meta, and small uppercase section labels (12px, 0.1em tracking, `label-mono`).
- **Instrument Serif** (headings only, weight 400): page titles (36px). Never bold, never for body or numbers.
- Four sizes, nothing else (style-lint rejects the rest): 12px labels, meta and code; 14px body and controls; 18px panel and dialog headings; 36px page titles and the health score (Geist).
- Root size 16px. Minimum text size 12px.

### Shape, depth and spacing

- Pill radius (9999px) only for things you can click: buttons, filters, nav items. Status and severity badges are plain text, so they get the 4px tag radius and never a pill. 8px for cards, inputs, panels, dialogs, toasts and the diff block. Nothing else.
- No glows or gradients. Layers on the page separate by a 1px border and a surface step (`bg` -> `panel` -> `raised`). The one shadow, `shadow-overlay` (scrim-tinted, soft), is for overlays only: menus, dialogs, toasts. Dialogs sit on a dim scrim.
- Spacing on an 8px grid (8/16/24/32) with a 4px half step for tight inner gaps; style-lint rejects 12px and other off-grid steps. Large 80/120 spacing only on empty and onboarding screens.
- At most one Primary per area (Von Restorff): Scan now in the top bar, the fix action in the detail panel, the dialog's confirm. Everything else is Secondary or Tertiary (see Buttons below).
- Touch targets at least 44x44 px.

### Buttons

A user can always tell a button from plain text. Three levels only, all from `components/Button.tsx` (`<Button variant>`, or the `BUTTON` classes for buttons with their own layout such as feed rows, severity rows and tabs). No one-off button styles.

| Level     | Look                                                       | Use                                                                                               |
| --------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Primary   | Filled with the primary token (`accent`), max one per area | The main action: Scan now (top bar), Preview fix / Apply fix (detail panel), the dialog's confirm |
| Secondary | 1px `line-control` border, icon plus label                 | Everything else: Fix all, copy and prompt buttons, filters, tabs, list rows, icon-only buttons    |
| Tertiary  | No border, underlined text with an icon                    | Low-priority actions: More menus, table sort headers                                              |

- Plain text never has a border, a pill shape or a pointer cursor. Badges use the 4px tag radius. Section labels (WHY IT MATTERS, WHAT TO DO, table headers that do not sort) use `label-mono`: small, muted, uppercase, never clickable.
- Every clickable thing is a real `<button>` or `<a href>`, has a visible container (border or fill) or an underline, an icon where it helps, hover, active (press), focus-visible and disabled states, and a pointer cursor (`not-allowed` when disabled). Text links use the `.link` class (underlined).
- Same action, same look and same name on every page: Scan now is always Primary; Get fix prompt (opens the prompt panel); Clear all filters; More is always Tertiary.
- Top bar: only Scan now is Primary; Fix all is Secondary; More is Tertiary.
- Exemption: nav links in the sidebar have no border. They are clearly clickable without one: icon plus label, a subtle fill on hover, a filled active state on the current page, a pointer cursor and the focus ring (`NAV_ITEM` / `NAV_CURRENT` in `Button.tsx`). Everything outside the nav follows the border rule.
- Enforced by eslint (`jsx-a11y` rules: no click handlers on non-interactive elements) and by `tests/e2e/affordance.spec.ts`, which checks every page in both themes: each element with a click handler is a button or link, shows a border, fill or underline, and has a pointer cursor. Inside a `<nav>`, a hover or active fill also counts.

### Anti-template rules

No default Tailwind palette (it is reset in the tokens file, so `bg-blue-500` generates nothing), no purple/blue gradients, no glow, no emoji icons, no rounded-2xl on everything, no uniform grids of icon+title+text cards, no centered hero blocks inside the app, no decorative gradients. Overview stats are one bordered band with dividers, not a card grid. Empty and error states are left-aligned. Copy is plain and specific.

## 10. Motion

- Only `transform` and `opacity` animate. No layout animation. No 500 ms anything.
- Durations: 120 ms for hover and press, 180 ms for panels, dialogs, rows entering and the invalid-field shake. Only progress indicators (spinners, pulsing status dot, skeletons, progress bars) run longer.
- Easing: `cubic-bezier(0.4,0,0.2,1)` for moves, `cubic-bezier(0,0,0.2,1)` for enter, `cubic-bezier(0.4,0,1,1)` for exit.
- Entering: scale from 0.97 + fade. Dropdowns and popovers start at 0.95.
- Press feedback on buttons: scale 0.97.
- Invalid field: short horizontal shake, 180 ms.
- New feed rows: stagger 30-40 ms, cap at 8 rows.
- Detail panel slides from the right; going back slides to the right.
- Expand/collapse: `grid-template-rows 0fr -> 1fr`.
- Tooltips: first waits 400 ms, neighbours open instantly after.
- No bounce on everyday UI.
- `prefers-reduced-motion`: replace all motion with a plain fade or nothing.

## 11. Accessibility

- Contrast 4.5:1 for text, 3:1 for large text and control outlines. `tokens.test.ts` checks every pair in both themes; axe (WCAG 2.2 AA tags) checks every page, the detail panel, the top bar menu and the no-data states in both themes.
- Focus ring: 2px solid, amber on dark, `#201F1A` on light, 2px offset.
- Visible focus ring on everything. Focus moves into dialogs, is trapped inside, returns on close.
- Every input has a visible label. Errors linked with `aria-describedby`.
- Buttons say what they do: "Fix this issue", not "Submit".
- Icons that carry meaning have text labels. Decorative icons use `aria-hidden`.
- New issues announced through `aria-live`. Scan progress exposed as `role="progressbar"`.
- Full keyboard walk-through before release.

## 12. Design laws -> where used

- Von Restorff: one filled button per area (Scan now in the top bar, the fix action in the detail panel).
- Hick's law (shell): the top bar shows Fix all and Scan now; pause, refresh and shortcuts sit under More.
- Jakob's law: sidebar, tabs, tables, menus and toasts behave the way they do in other dashboards.
- Miller's law: sidebar in groups of at most seven; "Fix these first" shows five; Activity shows six.
- Similarity: one name and icon per action everywhere (Scan now in the top bar, first-run screen, empty state and palette).
- Doherty threshold: every action answers within 400 ms (spinner in the button, "Refreshing…", copied/ignored confirmations, live fix step on the row).
- Error prevention: Fix all confirms with the file list; fixes undo; disabled buttons say why.
- Visibility of system status: status dot, last scan time or scan progress and fix progress stay pinned at the top; scan start and end are announced in a live region.
- Zeigarnik: scan and fix progress bar, "3 of 8 fixed" checklist.
- Progressive disclosure: feed shows title and severity; detail panel shows evidence and diff.
- Hick's law: max 2 primary actions per issue (autofix: Preview fix, More; others: Copy issue details, More); Undo, Ignore and the secondary copies go in More.
- Fitts's law: the detail panel's actions are pinned to its bottom edge, always in reach, near the thumb on mobile; every target is at least 44x44 px.
- Proximity and common region: evidence, diff and actions grouped in divided sections of the detail panel.
- Recognition over recall: command palette lists every action by name.
- Pareto: Critical and High issues always on top; Fix all targets them first.
- Default effect: the first fix step is always a preview; nothing is written until Apply fix.
- Tesler's law: tool detects the file, line and fix; user just approves. Sensible defaults (severity grouping, open issues only) and remembered filters and theme.
- Cognitive load: one panel open at a time.
- Aesthetic-usability: consistent spacing, type and icons.
- Occam's razor: no settings page clutter; only target URL, project root, theme.
- Serial position: Overview and Scan now at the start and end of navigation.

## 13. Content tone

Plain English. Say what broke, why it matters in production, what the fix does. No jargon, no scare words, no "100% secure" claims.

## Theme tokens

All colors, fonts, type sizes, spacing, radii and motion live in `apps/dashboard/src/theme/tokens.css`: CSS variables per theme, mapped into Tailwind with `@theme` (utilities such as `bg-panel`, `border-line-control`, `font-display`, `text-score`, `rounded-pill`, `label-mono`). Tailwind's default color, radius, shadow and type scales are reset there. Components never hard-code style values; `style-lint.test.ts` fails on a raw hex/rgb color, px value, arbitrary value, default radius, shadow or off-scale spacing in any component. Logic lives in hooks and `lib/`; components only display.
