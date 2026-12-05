import { parseDiff, toSideBySide, visible, type DiffLine, type Visible } from '../lib/diff';

const MARK = { add: '+', del: '-', ctx: ' ' } as const;
const TONE = { add: 'bg-diff-add', del: 'bg-diff-del', ctx: '' } as const;
const CHANGE_TONE = { add: 'bg-diff-add-mark', del: 'bg-diff-del-mark', ctx: '' } as const;

/** The line text with its changed characters marked; long lines clipped around the change. */
function Text({ kind, shown }: { kind: DiffLine['kind']; shown: Visible }) {
  return (
    <>
      {shown.head && <span aria-hidden="true">…</span>}
      {shown.before}
      {shown.changed !== '' && (
        <mark className={`text-fg${CHANGE_TONE[kind]}`}>{shown.changed}</mark>
      )}
      {shown.after}
      {shown.tail && <span aria-hidden="true">…</span>}
    </>
  );
}

/** Fixed table layout takes column widths from here: a narrow line-number gutter, code gets the rest. */
function Columns({ sides }: { sides: 1 | 2 }) {
  return (
    <colgroup>
      {Array.from({ length: sides }, (_, i) => [
        <col key={`no-${String(i)}`} className="w-10" />,
        <col key={`text-${String(i)}`} />,
      ])}
    </colgroup>
  );
}

function Cell({ line, side }: { line: DiffLine | null; side: 'old' | 'new' }) {
  if (line === null) return <td colSpan={2} className="bg-raised" />;
  const no = side === 'old' ? line.oldNo : line.newNo;
  const shown = visible(line);
  return (
    <>
      <td className="w-10 select-none pr-3 pl-2 align-top text-right text-muted">{no}</td>
      <td
        className={`pr-2 whitespace-pre-wrap break-words ${TONE[line.kind]}`}
        // A clipped line keeps its full text one hover away.
        title={shown.head || shown.tail ? line.text : undefined}
      >
        <span aria-hidden="true">{MARK[line.kind]} </span>
        <span className="sr-only">
          {line.kind === 'add' ? 'Added: ' : line.kind === 'del' ? 'Removed: ' : ''}
        </span>
        <Text kind={line.kind} shown={shown} />
      </td>
    </>
  );
}

/**
 * Lazy-loaded. Side-by-side only when its container is wide, unified otherwise. Lines wrap at word
 * boundaries; a long changed line is clipped around the change ("…") so it is always on screen.
 * Never edits anything.
 */
export function DiffView({ diff, label }: { diff: string; label: string }) {
  const lines = parseDiff(diff);
  return (
    <div
      // Focusable so keyboard users can scroll a long line into view.
      tabIndex={0}
      role="region"
      aria-label={label}
      className="@container overflow-x-auto rounded-card border border-line bg-bg py-1 font-mono text-xs leading-5"
      data-testid="diff"
    >
      <table className="hidden w-full table-fixed border-collapse @2xl:table">
        <caption className="sr-only">Suggested change, before and after</caption>
        <Columns sides={2} />
        <tbody>
          {toSideBySide(lines).map((row, i) => (
            <tr key={i}>
              <Cell line={row.left} side="old" />
              <Cell line={row.right} side="new" />
            </tr>
          ))}
        </tbody>
      </table>
      <table className="w-full table-fixed border-collapse @2xl:hidden">
        <caption className="sr-only">Suggested change</caption>
        <Columns sides={1} />
        <tbody>
          {lines.map((line, i) => (
            <tr key={i}>
              <Cell line={line} side={line.kind === 'del' ? 'old' : 'new'} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
