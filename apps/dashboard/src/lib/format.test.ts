import { describe, expect, it } from 'vitest';
import { where } from './format';

describe('where', () => {
  it('shows file and line for source issues', () => {
    expect(where({ file: 'src/app.js', line: 5, details: {} })).toBe('src/app.js:5');
    expect(where({ file: 'src/app.js', line: null, details: {} })).toBe('src/app.js');
  });

  it('falls back to the request path or location detail, never "No source file"', () => {
    expect(where({ file: null, line: null, details: { path: '/api/user', url: 'x' } })).toBe(
      '/api/user',
    );
    expect(where({ file: null, line: null, details: { location: 'localStorage' } })).toBe(
      'localStorage',
    );
  });

  it('returns null when there is nothing useful, so the row hides the line', () => {
    expect(where({ file: null, line: null, details: {} })).toBeNull();
    expect(where({ file: null, line: null, details: { path: '' } })).toBeNull();
  });
});
