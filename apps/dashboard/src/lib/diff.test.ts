import { describe, expect, it } from 'vitest';
import { parseDiff, toSideBySide, visible } from './diff';

const DIFF = `--- a/app.js
+++ b/app.js
@@ -4,3 +4,3 @@
 function show(user) {
-  el.textContent = user.profile.name;
+  el.textContent = user.profile?.name;
 }`;

describe('diff', () => {
  it('numbers old and new lines', () => {
    const lines = parseDiff(DIFF);
    expect(lines.map((l) => [l.kind, l.oldNo, l.newNo])).toEqual([
      ['ctx', 4, 4],
      ['del', 5, null],
      ['add', null, 5],
      ['ctx', 6, 6],
    ]);
  });

  it('pairs a deletion with its addition side by side', () => {
    const rows = toSideBySide(parseDiff(DIFF));
    expect(rows).toHaveLength(3);
    expect(rows[1]?.left?.text).toContain('profile.name');
    expect(rows[1]?.right?.text).toContain('profile?.name');
  });
});

describe('changed characters', () => {
  it('marks only the characters that differ on a paired line', () => {
    const [, del, add] = parseDiff(DIFF);
    expect(del?.text.slice(del.change?.start, del.change?.end)).toBe('');
    expect(add?.text.slice(add.change?.start, add.change?.end)).toBe('?');
    expect(add?.change?.start).toBe(del?.change?.start);
  });

  it('leaves context and unpaired lines unmarked', () => {
    const lines = parseDiff('@@ -1,2 +1,2 @@\n ctx\n+only added');
    expect(lines.map((l) => l.change)).toEqual([null, null]);
  });

  it('shows short lines whole', () => {
    const add = parseDiff(DIFF)[2];
    expect(add && visible(add)).toEqual({
      head: false,
      before: '  el.textContent = user.profile',
      changed: '?',
      after: '.name;',
      tail: false,
    });
  });

  it('clips a long line to the change with whole-word context on each side', () => {
    const pad = (w: string) => Array.from({ length: 30 }, () => w).join(' ');
    const diff = `@@ -1 +1 @@\n-${pad('alpha')} old ${pad('omega')}\n+${pad('alpha')} new ${pad('omega')}`;
    const add = parseDiff(diff)[1];
    const shown = add && visible(add);
    expect(shown?.changed).toBe('new');
    expect(shown?.head).toBe(true);
    expect(shown?.tail).toBe(true);
    // No word is cut in half at either clip edge.
    expect(shown?.before).toMatch(/^alpha( alpha)* $/);
    expect(shown?.after).toMatch(/^ omega( omega)*$/);
    expect((shown?.before.length ?? 0) + (shown?.after.length ?? 0)).toBeLessThan(100);
  });
});
