import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Components take every color, font, radius, shadow and spacing step from theme/tokens.css.
 * This fails on any raw value that bypasses the tokens.
 */

// 8px grid (2 = 8px, 4 = 16px, ...) with one 4px half step (1) for tight inner gaps.
const SPACING_STEPS = new Set(['0', '1', '2', '4', '6', '8', '20', '30']);
const SPACING =
  /(?<![\w-])-?(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y)-([0-9.]+)(?![\w.])/g;

const RULES: readonly (readonly [string, RegExp])[] = [
  ['raw hex color', /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/],
  ['raw color function', /\b(?:rgba?|hsla?|oklch|oklab|hwb|color-mix)\(/],
  ['px value', /\d+px\b/],
  ['arbitrary utility value', /(?<![\w-])[a-z][\w-]*-\[[^\]]+\]/],
  [
    'non-token radius',
    /(?<![\w-])rounded(?:-[trblse]{1,2})?(?:-(?:none|xs|sm|md|lg|xl|[2-4]xl))?(?![\w-])/,
  ],
  // shadow-overlay (menus, dialogs, toasts) is the one shadow token.
  ['drop shadow', /(?<![\w-])(?:drop-)?shadow(?!-overlay(?![\w-]))(?:-[a-z0-9]+)?(?![\w-])/],
  // Four type sizes: xs, sm, lg, title. Others are reset in tokens.css and would render nothing.
  ['off-scale type size', /(?<![\w-])text-(?:base|xl|[2-9]xl|score)(?![\w-])/],
  [
    'default Tailwind palette',
    /(?<![\w-])(?:bg|text|border|ring|outline|fill|stroke|divide|from|via|to|decoration|accent|caret)-(?:black|white|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?![\w])/,
  ],
  ['gradient', /(?<![\w-])bg-(?:linear|radial|conic|gradient)-/],
  ['inline style value', /\b(?:color|background|fontFamily|fontSize|borderRadius|boxShadow)\s*:/],
];

function violations(source: string): string[] {
  const found = RULES.filter(([, re]) => re.test(source)).map(([name]) => name);
  const offScale = [...source.matchAll(SPACING)]
    .map((m) => m[1] ?? '')
    .filter((v) => !SPACING_STEPS.has(v));
  if (offScale.length > 0) found.push(`off-scale spacing ${offScale.join(', ')}`);
  return found;
}

const SRC = fileURLToPath(new URL('..', import.meta.url));

function componentFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'theme' ? [] : componentFiles(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

describe('style lint', () => {
  it('catches raw values (negative control)', () => {
    expect(violations('<p className="text-[#fff]" />')).toContain('raw hex color');
    expect(violations("const c = '#201F1A';")).toContain('raw hex color');
    expect(violations('style={{ color: "rgb(0 0 0)" }}')).toContain('raw color function');
    expect(violations('className="rounded-[6px]"')).toContain('px value');
    expect(violations('className="rounded-lg border"')).toContain('non-token radius');
    expect(violations('className="rounded"')).toContain('non-token radius');
    expect(violations('className="shadow-xl"')).toContain('drop shadow');
    expect(violations('className="bg-blue-500"')).toContain('default Tailwind palette');
    expect(violations('className="bg-black/50"')).toContain('default Tailwind palette');
    expect(violations('className="bg-linear-to-r"')).toContain('gradient');
    expect(violations('className="px-5 gap-1.5"')).toContain('off-scale spacing 5, 1.5');
    expect(violations('className="gap-3"')).toContain('off-scale spacing 3');
    expect(violations('className="text-base"')).toContain('off-scale type size');
    expect(violations('className="text-xl"')).toContain('off-scale type size');
  });

  it('accepts token utilities', () => {
    expect(
      violations(
        'className="rounded-pill rounded-card bg-panel text-muted border-line-control px-4 gap-2 p-4 font-display text-xs text-sm text-lg text-title shadow-overlay"',
      ),
    ).toEqual([]);
  });

  it('component files use tokens only', () => {
    const bad = componentFiles(SRC).flatMap((file) => {
      const found = violations(readFileSync(file, 'utf8'));
      return found.length === 0 ? [] : [`${relative(SRC, file)}: ${found.join('; ')}`];
    });
    expect(bad).toEqual([]);
  });
});
