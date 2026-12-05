import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** WCAG 2.x contrast for the theme tokens. Every pair here is a real text/surface or outline/surface use. */

type Palette = Readonly<Record<string, string>>;
type Pair = readonly [fg: string, bg: string, min: number];

const TEXT = 4.5;
const UI = 3;

const SURFACES = ['bg', 'panel', 'raised'] as const;
const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;

const PAIRS: readonly Pair[] = [
  // Body and secondary text on every surface (hover and selected rows use raised). `muted` is
  // also the input placeholder colour (index.css ::placeholder).
  ...SURFACES.flatMap((s): Pair[] => [
    ['fg', s, TEXT],
    ['muted', s, TEXT],
    ['accent-text', s, TEXT],
    ['ok', s, TEXT],
    ...SEVERITIES.map((sev): Pair => [`sev-${sev}`, s, TEXT]),
  ]),
  // Severity and success pills: label on its own tint.
  ...SEVERITIES.map((sev): Pair => [`sev-${sev}`, `sev-${sev}-bg`, TEXT]),
  ['ok', 'ok-bg', TEXT],
  ['muted', 'info-bg', TEXT],
  // Primary button label, resting and hover.
  ['on-accent', 'accent', TEXT],
  ['on-accent', 'accent-hover', TEXT],
  // Banners, alerts and diff lines.
  ['fg', 'warn-bg', TEXT],
  ['sev-critical', 'warn-bg', TEXT],
  ['fg', 'info-bg', TEXT],
  ['fg', 'diff-add', TEXT],
  ['fg', 'diff-del', TEXT],
  ['fg', 'diff-add-mark', TEXT],
  ['fg', 'diff-del-mark', TEXT],
  // UI boundaries: control outlines, focus ring, primary fill, status dots.
  ...SURFACES.flatMap((s): Pair[] => [
    ['line-control', s, UI],
    ['focus', s, UI],
    ['accent', s, UI],
    ['ok', s, UI],
  ]),
];

/**
 * Tokens deliberately not checked: hairline dividers between rows and sections (`line`, `line-strong`)
 * carry no information on their own, and `icon` is decoration that always sits next to a text label.
 */
const EXEMPT = ['line', 'line-strong', 'icon'] as const;

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`missing ${selector} block in tokens.css`);
  return css.slice(start, css.indexOf('}', start));
}

function colors(text: string): Palette {
  const entries = [...text.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map(
    (m): [string, string] => [m[1] ?? '', m[2] ?? ''],
  );
  return Object.fromEntries(entries);
}

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

function failures(palette: Palette): string[] {
  return PAIRS.flatMap(([fg, bg, min]) => {
    const a = palette[fg];
    const b = palette[bg];
    if (a === undefined || b === undefined) return [`${fg} on ${bg}: token missing`];
    const ratio = contrast(a, b);
    return ratio >= min ? [] : [`${fg} ${a} on ${bg} ${b}: ${ratio.toFixed(2)} < ${String(min)}`];
  });
}

const dark = colors(block(':root'));
const light = { ...dark, ...colors(block(':root.light')) };

describe('theme contrast', () => {
  it('computes WCAG ratios', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#ffffff', '#ffffff')).toBe(1);
  });

  it.each([
    ['dark', dark],
    ['light', light],
  ])('%s: every text pair >= 4.5 and every UI outline >= 3', (_name, palette) => {
    expect(failures(palette)).toEqual([]);
  });

  it('every theme color token is either checked or listed as exempt', () => {
    const used = new Set(PAIRS.flatMap(([fg, bg]) => [fg, bg]));
    const unchecked = Object.keys(light).filter(
      (t) => !used.has(t) && !(EXEMPT as readonly string[]).includes(t),
    );
    expect(unchecked).toEqual([]);
  });

  it('rejects the raw reference values (the gaps the tokens fix)', () => {
    // Values straight from docs/design-reference.md, before the contrast fixes.
    const rawLight = { ...light, muted: '#67665F', raised: '#E1DCD7', 'line-control': '#A09F98' };
    const rawDark = { ...dark, 'line-control': '#615E50', muted: '#7A7970', raised: '#413F32' };
    expect(failures(rawLight)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^muted #67665F on raised #E1DCD7/),
        expect.stringMatching(/^line-control #A09F98 on bg/),
      ]),
    );
    expect(failures(rawDark)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^line-control #615E50 on bg/),
        expect.stringMatching(/^muted #7A7970 on raised/),
      ]),
    );
  });
});
