import { Button } from './Button';
import { Dialog } from './Dialog';

const SHORTCUTS = [
  ['Ctrl/Cmd + K', 'Open the command palette'],
  ['j / k', 'Next / previous issue'],
  ['Enter', 'Open the focused issue'],
  ['r', 'Scan now'],
  ['?', 'Show this help'],
  ['Esc', 'Close a dialog or the detail panel'],
] as const;

export function ShortcutList() {
  return (
    <dl className="grid grid-cols-label-value gap-x-4 gap-y-2 text-sm">
      {SHORTCUTS.map(([key, what]) => (
        <div key={key} className="contents">
          <dt>
            <kbd className="rounded-card border border-line-strong bg-raised px-2 py-1 font-mono text-xs">
              {key}
            </kbd>
          </dt>
          <dd className="text-muted">{what}</dd>
        </div>
      ))}
    </dl>
  );
}

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose}>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
        <h2 className="text-lg font-medium">Keyboard shortcuts</h2>
        <ShortcutList />
        <Button className="self-end" onClick={onClose}>
          Close help
        </Button>
      </div>
    </Dialog>
  );
}
