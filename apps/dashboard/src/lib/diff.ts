export interface DiffLine {
  kind: 'add' | 'del' | 'ctx';
  text: string;
  oldNo: number | null;
  newNo: number | null;
  /** Characters that differ from the paired line ([start, end) may be empty); null when unpaired. */
  change: { start: number; end: number } | null;
}

/** Parses a unified diff (hunks only) into numbered lines. Headers are skipped. */
export function parseDiff(diff: string): DiffLine[] {
  const lines = parseLines(diff);
  for (const row of toSideBySide(lines)) {
    if (row.left?.kind === 'del' && row.right?.kind === 'add') markChange(row.left, row.right);
  }
  return lines;
}

/** Common prefix and suffix of the two lines; what is left in between is the change. */
function markChange(del: DiffLine, add: DiffLine): void {
  const a = del.text;
  const b = add.text;
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p += 1;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s])
    s += 1;
  del.change = { start: p, end: a.length - s };
  add.change = { start: p, end: b.length - s };
}

export interface Visible {
  /** True when text before `before` was cut off (render "…"). */
  head: boolean;
  before: string;
  changed: string;
  after: string;
  tail: boolean;
}

/** Longer lines are clipped to the change plus about CONTEXT characters on each side. */
const MAX_LINE = 120;
const CONTEXT = 40;

/**
 * What to show for a line so the change is always on screen: short lines whole, long changed lines
 * clipped around the change at word boundaries. Unchanged and unpaired lines are shown whole.
 */
export function visible(line: DiffLine): Visible {
  const { text, change } = line;
  if (change === null) return { head: false, before: text, changed: '', after: '', tail: false };
  let from = 0;
  let to = text.length;
  if (text.length > MAX_LINE) {
    from = Math.max(0, change.start - CONTEXT);
    to = Math.min(text.length, change.end + CONTEXT);
    // Start and end on whole words: move inward to the nearest space, but never into the change.
    if (from > 0) {
      const space = text.indexOf(' ', from);
      from = space === -1 || space >= change.start ? change.start : space + 1;
    }
    if (to < text.length) {
      const space = text.lastIndexOf(' ', to);
      to = space < change.end ? change.end : space;
    }
  }
  return {
    head: from > 0,
    before: text.slice(from, change.start),
    changed: text.slice(change.start, change.end),
    after: text.slice(change.end, to),
    tail: to < text.length,
  };
}

function parseLines(diff: string): DiffLine[] {
  const out: DiffLine[] = [];
  let oldNo = 0;
  let newNo = 0;
  for (const line of diff.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk !== null) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      continue;
    }
    if (line.startsWith('---') || line.startsWith('+++') || line === '') continue;
    const text = line.slice(1);
    if (line.startsWith('+'))
      out.push({ kind: 'add', text, oldNo: null, newNo: newNo++, change: null });
    else if (line.startsWith('-'))
      out.push({ kind: 'del', text, oldNo: oldNo++, newNo: null, change: null });
    else out.push({ kind: 'ctx', text, oldNo: oldNo++, newNo: newNo++, change: null });
  }
  return out;
}

export interface SideRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

/** Pairs deletions with the additions that follow them for a side-by-side view. */
export function toSideBySide(lines: readonly DiffLine[]): SideRow[] {
  const rows: SideRow[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (line === undefined) break;
    if (line.kind === 'ctx') {
      rows.push({ left: line, right: line });
      i += 1;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (lines[i]?.kind === 'del') dels.push(lines[i++] as DiffLine);
    while (lines[i]?.kind === 'add') adds.push(lines[i++] as DiffLine);
    for (let k = 0; k < Math.max(dels.length, adds.length); k += 1) {
      rows.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return rows;
}
