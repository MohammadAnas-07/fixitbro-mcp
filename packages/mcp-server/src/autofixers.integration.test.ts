import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Issue } from '@fixitbro/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './test-helpers.js';

/**
 * One test per autofixer on a broken-app copy. Each defect is planted in the temp copy only
 * (the repo fixture is never changed): scan finds it -> apply_fix -> FixItBro's re-check clears it.
 */
describe('autofixers on broken-app', () => {
  let h: Harness;

  const plant = (root: string): void => {
    const file = (p: string) => join(root, p);
    const html = readFileSync(file('index.html'), 'utf8')
      .replace('<html lang="en">', '<html>')
      // Push the hero image below the fold: lazy + alt defects on one tag.
      .replace(
        '<img src="/hero.bmp" />',
        '<div style="height: 3000px"></div>\n    <img src="/hero.bmp" />',
      );
    writeFileSync(file('index.html'), html);
    writeFileSync(
      file('app.js'),
      `${readFileSync(file('app.js'), 'utf8')}\nfunction pause() {\n  debugger;\n}\nwindow.__pause = pause;\n`,
    );
    writeFileSync(file('.env'), 'NODE_ENV=development\n');
    writeFileSync(file('vite.config.js'), 'export default { build: { sourcemap: true } };\n');
    const pkg = JSON.parse(readFileSync(file('package.json'), 'utf8')) as Record<string, unknown>;
    writeFileSync(
      file('package.json'),
      `${JSON.stringify({ ...pkg, dependencies: { express: '4.21.2' } }, null, 2)}\n`,
    );
    writeFileSync(
      file('api.js'),
      "import express from 'express';\nconst app = express();\nexport { app };\n",
    );
  };

  beforeAll(async () => {
    h = await startHarness();
    plant(h.root);
    await h.call('run_full_scan', {});
  }, 90_000);
  afterAll(async () => {
    await h.close();
  });

  // Pick by file too: broken-app has a debugger in app.js and in the built /assets/bundle.js, and
  // their store order depends on which script response arrives first.
  const issue = (scanner: string, rule: string, file?: string): Issue => {
    const found = h.app.session.store
      .listIssues()
      .find(
        (i) =>
          i.details['scanner'] === scanner &&
          i.details['rule'] === rule &&
          (file === undefined || i.file?.replace(/^\//, '') === file.replace(/^\//, '')),
      );
    if (found === undefined) throw new Error(`no ${scanner}/${rule} issue`);
    return found;
  };

  const apply = async (i: Issue) => {
    const res = await h.call('apply_fix', { issueId: i.id, confirm: true });
    if (res.isError) throw new Error(`apply_fix failed: ${res.text}`);
    return res.json as { status: string; reason?: string; files: string[] };
  };

  it.each([
    ['seo', 'lang_missing', 'index.html'],
    ['seo', 'viewport_missing', 'index.html'],
    ['seo', 'title_missing', 'index.html'],
    ['seo', 'description_missing', 'index.html'],
    ['seo', 'canonical_missing', 'index.html'],
    ['seo', 'og_tags', 'index.html'],
    ['seo', 'twitter_tags', 'index.html'],
    ['assets', 'lazy', 'index.html'],
    ['assets', 'alt', 'index.html'],
    ['prod_risk', 'debugger', 'app.js'],
    ['project_secrets', 'gitignore_env', '.gitignore'],
  ])(
    '%s/%s: found -> applied -> re-check clears it',
    async (scanner, rule, path) => {
      const target = issue(scanner, rule, scanner === 'prod_risk' ? path : undefined);
      expect(target.fix_kind).toBe('autofix');
      const fix = await apply(target);
      expect(fix, fix.reason).toMatchObject({ status: 'verified', files: [path] });
      expect(h.app.session.getIssue(target.id).status).toBe('verified');
    },
    60_000,
  );

  it('a debugger in a built bundle is assisted, not autofix (no source file to edit)', () => {
    const bundle = issue('prod_risk', 'debugger', '/assets/bundle.js');
    expect(bundle.fix_kind).toBe('assisted');
  });

  // These take effect only after a dev-server restart / build, and the fixture is plain node:http,
  // so the re-check cannot clear them: the fix is written and reported as "fixed", not verified.
  it('marks a conditional fix (sourcemap in a detected config) autofix; plain-http headers stay assisted', () => {
    expect(issue('exposure', 'sourcemap').fix_kind).toBe('autofix');
    const header = h.app.session.store.listIssues().find((i) => i.details['scanner'] === 'headers');
    expect(header?.fix_kind).toBe('assisted');
  });

  it('exposure/sourcemap: turns off sourcemap in vite.config.js (restart needed)', async () => {
    const fix = await apply(issue('exposure', 'sourcemap'));
    expect(fix, fix.reason).toMatchObject({ status: 'fixed', files: ['vite.config.js'] });
    expect(fix.reason).toMatch(/Restart/);
    expect(readFileSync(join(h.root, 'vite.config.js'), 'utf8')).toContain('sourcemap: false');
  }, 60_000);

  it('headers/nosniff: adds the header middleware to the single Express app', async () => {
    const fix = await apply(issue('headers', 'nosniff'));
    expect(fix).toMatchObject({ status: 'fixed', files: ['api.js'] });
    expect(readFileSync(join(h.root, 'api.js'), 'utf8')).toContain(
      "res.setHeader('X-Content-Type-Options', 'nosniff')",
    );
  }, 60_000);

  it('final page keeps the planted structure and gains the fixes', () => {
    const html = readFileSync(join(h.root, 'index.html'), 'utf8');
    expect(html).toMatch(/<html lang="en">/);
    expect(html).toMatch(/<img src="\/hero\.bmp" loading="lazy" alt="Hero" \/>|alt="Hero"/);
    expect(readFileSync(join(h.root, '.gitignore'), 'utf8')).toMatch(/^\.env\*$/m);
  });
});
