import type { UndoOffer } from '../../lib/fixes';
import { Button } from '../Button';
import { Icon } from '../Icon';

/** Bottom toast with Undo, shown for 10 s after a fix or Fix all finishes. */
export function UndoToast({
  offer,
  pending,
  error,
  onUndo,
  onDismiss,
}: {
  offer: UndoOffer;
  pending: boolean;
  error: string | null;
  onUndo: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      data-testid="undo-toast"
      className="anim-slide fixed right-4 bottom-4 z-50 flex max-w-sm items-center gap-2 rounded-card border border-line-strong bg-raised p-4 shadow-overlay max-md:bottom-20 max-md:left-4"
    >
      <p className="flex-1 text-sm">{error ?? offer.label}</p>
      <Button onClick={onUndo} loading={pending}>
        <Icon name="undo" />
        Undo
      </Button>
      <Button variant="ghost" onClick={onDismiss} aria-label="Dismiss">
        <Icon name="close" />
      </Button>
    </div>
  );
}
