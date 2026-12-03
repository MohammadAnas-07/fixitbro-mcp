import { useEffect, useRef } from 'react';

export interface ShortcutHandlers {
  palette: () => void;
  help: () => void;
  rescan: () => void;
  move: (delta: 1 | -1) => void;
  escape: () => void;
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

/** Ctrl/Cmd+K, j/k, r, ? and Escape. Single keys are ignored while typing or in a dialog. */
export function useShortcuts(handlers: ShortcutHandlers, dialogOpen: boolean): void {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const h = ref.current;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        h.palette();
        return;
      }
      if (e.key === 'Escape') {
        h.escape();
        return;
      }
      if (dialogOpen || isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'j') h.move(1);
      else if (e.key === 'k') h.move(-1);
      else if (e.key === 'r') h.rescan();
      else if (e.key === '?') h.help();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [dialogOpen]);
}
