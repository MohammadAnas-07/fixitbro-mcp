import type { FixAllPreview } from '@fixitbro/shared/wire';
import { Button } from '../Button';
import { Dialog } from '../Dialog';
import { Icon } from '../Icon';

/** Confirm dialog for Fix all: files that will change, the backup promise, what is skipped. */
export function FixAllDialog({
  preview,
  starting,
  error,
  onConfirm,
  onClose,
}: {
  preview: FixAllPreview;
  starting: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const count = preview.plans.length;
  const skipped = preview.manual.length + preview.needs_ai.length;
  return (
    <Dialog title="Fix all issues" onClose={onClose}>
      <div className="flex min-h-0 flex-col gap-2 overflow-y-auto p-4" data-testid="fix-all-dialog">
        <h2 className="text-lg font-medium">Fix all issues</h2>
        {count === 0 ? (
          <p className="text-sm">Nothing FixItBro can fix by itself right now.</p>
        ) : (
          <>
            <p className="text-sm">
              {count} {count === 1 ? 'fix' : 'fixes'} will change {preview.files.length}{' '}
              {preview.files.length === 1 ? 'file' : 'files'}. A backup of each file is made first;
              you can undo the whole run.
            </p>
            <ul
              className="max-h-file-list overflow-auto rounded-card bg-raised p-2 font-mono text-xs"
              aria-label="Files that will change"
            >
              {preview.files.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </>
        )}
        {skipped > 0 && (
          <p className="text-xs text-muted">
            Not included: {preview.needs_ai.length} need an AI patch, {preview.manual.length} need
            you (for example rotating a leaked key).
          </p>
        )}
        {error !== null && (
          <p role="alert" className="text-xs text-sev-critical">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={onConfirm} loading={starting} disabled={count === 0}>
            <Icon name="wrench" />
            Fix {count} {count === 1 ? 'issue' : 'issues'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
