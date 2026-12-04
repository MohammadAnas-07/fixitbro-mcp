import { describe, expect, it } from 'vitest';
import { FixRefusedError } from '../errors.js';
import { applyEdits, eolOf, spliceEdit, unifiedDiff } from './edits.js';

describe('applyEdits', () => {
  it('replaces a find that matches exactly once', () => {
    expect(applyEdits('a\nb\nc\n', [{ find: 'b', replace: 'B' }])).toBe('a\nB\nc\n');
  });

  it('refuses a find that matches 0 or 2 times', () => {
    expect(() => applyEdits('a\nb\n', [{ find: 'z', replace: 'y' }])).toThrow(FixRefusedError);
    expect(() => applyEdits('a\na\n', [{ find: 'a', replace: 'y' }])).toThrow(/2 times/);
    expect(() => applyEdits('a', [{ find: '', replace: 'y' }])).toThrow(FixRefusedError);
  });

  it('keeps CRLF files CRLF even when the edit uses LF', () => {
    const out = applyEdits('<head>\r\n</head>\r\n', [
      { find: '<head>\n', replace: '<head>\n  <title>x</title>\n' },
    ]);
    expect(out).toBe('<head>\r\n  <title>x</title>\r\n</head>\r\n');
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('keeps a missing trailing newline missing', () => {
    expect(applyEdits('a\nb', [{ find: 'a', replace: 'A' }])).toBe('A\nb');
  });

  it('creates a file from an empty find only when it does not exist', () => {
    expect(applyEdits(null, [{ find: '', replace: '.env*\n' }])).toBe('.env*\n');
    expect(() => applyEdits(null, [{ find: 'x', replace: 'y' }])).toThrow(FixRefusedError);
  });
});

describe('spliceEdit', () => {
  it('grows the find by whole lines until it is unique, and keeps the rest of those lines', () => {
    const text = 'a();\n  debugger;\nb();\n  debugger;\nc();\n';
    const second = text.lastIndexOf('  debugger;');
    const edit = spliceEdit(text, second, second + '  debugger;\n'.length, '');
    expect(edit).toEqual({ find: 'b();\n  debugger;\n', replace: 'b();\n' });
    expect(applyEdits(text, [edit])).toBe('a();\n  debugger;\nb();\nc();\n');
  });

  it('inserts at a line start using the following line as the anchor', () => {
    const text = '<head>\n</head>\n';
    const at = text.indexOf('</head>');
    const edit = spliceEdit(text, at, at, '  <title>x</title>\n');
    expect(applyEdits(text, [edit])).toBe('<head>\n  <title>x</title>\n</head>\n');
  });
});

describe('eolOf / unifiedDiff', () => {
  it('detects CRLF and renders a unified diff with line numbers', () => {
    expect(eolOf('a\r\nb\r\n')).toBe('\r\n');
    expect(eolOf('a\nb')).toBe('\n');
    const diff = unifiedDiff('index.html', 'a\nb\nc\n', 'a\nB\nc\n');
    expect(diff).toContain('--- a/index.html');
    expect(diff).toContain('@@ -1,3 +1,3 @@');
    expect(diff).toContain('-b\n+B');
  });
});
