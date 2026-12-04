import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Issue } from '@fixitbro/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { applyEdits } from '../edits.js';
import { HTML_FIXERS } from './html.js';

const issue = (rule: string) =>
  ({ type: 'seo', details: { scanner: 'seo', rule } }) as unknown as Issue;

describe('html fixers on tags with ">" inside quoted attributes', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const fix = (rule: string, html: string): string => {
    const root = mkdtempSync(join(tmpdir(), 'fixitbro-html-'));
    dirs.push(root);
    writeFileSync(join(root, 'index.html'), html);
    const fixer = HTML_FIXERS.find((f) => f.matches(issue(rule)));
    if (fixer === undefined) throw new Error(`no fixer for ${rule}`);
    return applyEdits(html, fixer.plan(issue(rule), root).edits);
  };

  it('inserts the title after the whole <head> tag', () => {
    const html = '<html lang="en">\n  <head data-x="a>b">\n  </head>\n</html>\n';
    const out = fix('title_missing', html);
    expect(out).toContain('<head data-x="a>b">\n    <title>');
  });

  it('adds lang to the whole <html> tag', () => {
    const out = fix('lang_missing', "<html data-x='1>2'>\n<head></head>\n</html>\n");
    expect(out).toContain(`<html data-x='1>2' lang="en">`);
  });
});

describe('quote-aware tag scan stays linear', () => {
  it('an unclosed <head with many quotes is refused in under 100 ms', () => {
    const root = mkdtempSync(join(tmpdir(), 'fixitbro-html-'));
    try {
      const html = `<html lang="en"><head ${`a="x' `.repeat(20_000)}`;
      writeFileSync(join(root, 'index.html'), html);
      const fixer = HTML_FIXERS.find((f) => f.matches(issue('title_missing')));
      const t0 = performance.now();
      expect(() => fixer?.plan(issue('title_missing'), root)).toThrow();
      expect(performance.now() - t0).toBeLessThan(100);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
