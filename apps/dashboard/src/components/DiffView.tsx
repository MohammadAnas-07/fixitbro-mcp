import { parseDiff, toSideBySide, type DiffLine } from '../lib/diff';

const MARK = { add: '+', del: '-', ctx: ' ' } as const;
const TONE = { add: 'bg-diff-add', del: 'bg-diff-del', ctx: '' } as const;

function Cell({ line, side }: { line: DiffLine | null; side: 'old' | 'new' }) {
  if (line === null) return <td colSpan={2} className="bg-raised" />;
  const no = side === 'old' ? line.oldNo : line.newNo;
  return (
    <>
      <td className="w-10 select-none pr-3 pl-2 text-right text-muted">{no}</td>
      <td className={`whitespace-pre-wrap break-all pr-2 ${TONE[line.kind]}`}>
        <span aria-hidden="true">{MARK[line.kind]} </span>
        <span className="sr-only">
          {line.kind === 'add' ? 'Added: ' : line.kind === 'del' ? 'Removed: ' : ''}
        </span>
        {line.text}
      </td>
    </>
  );
}

/** Lazy-loaded. Side-by-side on desktop, unified on mobile. Never edits anything. */
export function DiffView({ diff }: { diff: string }) {
  const lines = parseDiff(diff);
  return (
    <div
      className="overflow-x-auto rounded-card border border-line bg-bg py-1 font-mono text-xs leading-5"
      data-testid="diff"
    >
      <table className="hidden w-full border-collapse md:table">
        <caption className="sr-only">Suggested change, before and after</caption>
        <tbody>
          {toSideBySide(lines).map((row, i) => (
            <tr key={i}>
              <Cell line={row.left} side="old" />
              <Cell line={row.right} side="new" />
            </tr>
          ))}
        </tbody>
      </table>
      <table className="w-full border-collapse md:hidden">
        <caption className="sr-only">Suggested change</caption>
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
