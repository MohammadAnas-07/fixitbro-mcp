import { describe, expect, it } from 'vitest';
import { parseDiff, toSideBySide } from './diff';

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
