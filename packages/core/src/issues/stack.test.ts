import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { firstMapped, mapFrame, parseStack } from './stack.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-stack-')));
mkdirSync(join(root, 'public'));
mkdirSync(join(root, 'node_modules', 'lib'), { recursive: true });
writeFileSync(join(root, 'server.js'), 'x\n');
writeFileSync(join(root, 'public', 'logo.js'), 'x\n');
writeFileSync(join(root, 'bundle.js'), 'x\n//# sourceMappingURL=bundle.js.map\n');
writeFileSync(join(root, 'node_modules', 'lib', 'index.js'), 'x\n');
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});
const ctx = { projectRoot: root, targetOrigin: 'http://127.0.0.1:3000' };
const frame = (url: string) => ({ fn: null, url, line: 3, column: 7 });

describe('parseStack', () => {
  it('reads named, anonymous and Windows-path frames', () => {
    const frames = parseStack(
      [
        'TypeError: boom',
        '    at showUser (http://127.0.0.1:3000/app.js:5:59)',
        '    at http://127.0.0.1:3000/app.js:16:1',
        '    at Object.<anonymous> (C:\\proj\\server.js:10:3)',
        '    at async Promise.all (index 0)',
      ].join('\n'),
    );
    expect(frames).toEqual([
      { fn: 'showUser', url: 'http://127.0.0.1:3000/app.js', line: 5, column: 59 },
      { fn: null, url: 'http://127.0.0.1:3000/app.js', line: 16, column: 1 },
      { fn: 'Object.<anonymous>', url: 'C:\\proj\\server.js', line: 10, column: 3 },
    ]);
  });
});

describe('mapFrame', () => {
  it('maps target URLs, public assets and file URLs inside root', () => {
    expect(mapFrame(frame('http://127.0.0.1:3000/server.js?v=1'), ctx)?.file).toBe('server.js');
    expect(mapFrame(frame('http://127.0.0.1:3000/logo.js'), ctx)?.file).toBe('public/logo.js');
    const fileUrl = pathToFileURL(join(root, 'server.js')).href;
    expect(mapFrame(frame(fileUrl), ctx)).toEqual({ file: 'server.js', line: 3, column: 7 });
  });

  it.each([
    'http://127.0.0.1:3000/bundle.js',
    'http://127.0.0.1:3000/assets/index-3f2a.js',
    'http://127.0.0.1:3000/../../etc/passwd',
    'http://127.0.0.1:3000/%2e%2e/%2e%2e/etc/passwd',
    'http://127.0.0.1:9999/server.js',
    'https://cdn.example.com/server.js',
    'webpack-internal:///./src/app.js',
    'node:internal/modules/cjs/loader',
    'file:///etc/passwd',
  ])('returns unmapped for %s', (url) => {
    expect(mapFrame(frame(url), ctx)).toBeNull();
  });

  it('skips dependency frames and picks the first project frame', () => {
    const frames = [
      frame(pathToFileURL(join(root, 'node_modules', 'lib', 'index.js')).href),
      frame(pathToFileURL(join(root, 'server.js')).href),
    ];
    expect(firstMapped(frames, ctx)?.file).toBe('server.js');
  });
});
