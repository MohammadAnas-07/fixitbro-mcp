import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button, type ButtonProps } from './Button';
import { Icon } from './Icon';

/** How long "Copied" and the copy toast stay up. */
export const COPIED_MS = 2000;

function manualCopyHint(): string {
  const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
  return `Press ${mac ? 'Cmd' : 'Ctrl'}+C to copy`;
}

interface CopyOptions {
  /** What was copied, for the announcement: "Prompt" -> "Prompt copied to clipboard". */
  what: string;
  /** Text already on screen to select when the clipboard is blocked; otherwise the toast shows it. */
  select?: HTMLTextAreaElement | null;
}

type Copy = (text: string, options: CopyOptions) => Promise<boolean>;

type Toast = { kind: 'copied'; message: string } | { kind: 'manual'; text: string | null };

const CopyContext = createContext<Copy | null>(null);

/** Selects the text so the user can copy it by hand. */
function selectAll(el: HTMLTextAreaElement): void {
  el.focus();
  el.select();
}

/**
 * Every copy goes through here: on success an aria-live announcement and one short toast; when the
 * clipboard is blocked the text is selected and the toast says to press Ctrl+C. Never silent.
 */
export function CopyProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const [live, setLive] = useState('');
  const manualRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (toast?.kind !== 'copied') return;
    const t = setTimeout(() => {
      setToast(null);
    }, COPIED_MS);
    return () => {
      clearTimeout(t);
    };
  }, [toast]);
  useEffect(() => {
    if (toast?.kind === 'manual' && manualRef.current !== null) selectAll(manualRef.current);
  }, [toast]);

  const copy = useCallback<Copy>(async (text, { what, select }) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const hint = manualCopyHint();
      if (select != null) selectAll(select);
      setToast({ kind: 'manual', text: select == null ? text : null });
      setLive(hint);
      return false;
    }
    const message = `${what} copied to clipboard`;
    setToast({ kind: 'copied', message });
    setLive(message);
    return true;
  }, []);

  return (
    <CopyContext.Provider value={copy}>
      {children}
      <div aria-live="polite" className="sr-only" data-testid="copy-announcer">
        {live}
      </div>
      {toast !== null && (
        <div
          data-testid="copy-toast"
          className="anim-slide fixed bottom-4 left-4 z-50 flex max-w-sm flex-col gap-2 rounded-card border border-line-strong bg-raised p-4 shadow-overlay max-md:bottom-20"
        >
          <div className="flex items-center gap-2">
            <Icon name={toast.kind === 'copied' ? 'check' : 'info'} className="size-4" />
            <p className="flex-1 text-sm">
              {toast.kind === 'copied' ? toast.message : manualCopyHint()}
            </p>
            {toast.kind === 'manual' && (
              <Button
                variant="ghost"
                onClick={() => {
                  setToast(null);
                }}
                aria-label="Dismiss"
              >
                <Icon name="close" />
              </Button>
            )}
          </div>
          {toast.kind === 'manual' && toast.text !== null && (
            <textarea
              ref={manualRef}
              readOnly
              aria-label="Text to copy"
              value={toast.text}
              className="h-24 w-full resize-none rounded-card border border-line bg-panel p-2 font-mono text-xs"
            />
          )}
        </div>
      )}
    </CopyContext.Provider>
  );
}

export function useCopy(): Copy {
  const copy = useContext(CopyContext);
  if (copy === null) throw new Error('useCopy outside CopyProvider');
  return copy;
}

/**
 * A button that copies `text`. After a successful copy its label reads "Copied" with a check for
 * 2 s; both labels share one grid cell, so the button keeps its size.
 */
export function CopyButton({
  text,
  what,
  children,
  select,
  onCopied,
  ...props
}: Omit<ButtonProps, 'onClick' | 'children'> & {
  text: string | undefined;
  what: string;
  /** The idle label; omit for an icon-only button (then pass aria-label). */
  children?: ReactNode;
  select?: () => HTMLTextAreaElement | null;
  onCopied?: () => void;
}) {
  const copy = useCopy();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => {
      setCopied(false);
    }, COPIED_MS);
    return () => {
      clearTimeout(t);
    };
  }, [copied]);

  const iconOnly = children === undefined;
  return (
    <Button
      {...props}
      data-copied={copied || undefined}
      disabled={props.disabled === true || text === undefined}
      onClick={() => {
        if (text === undefined) return;
        void copy(text, { what, select: select?.() ?? null }).then((ok) => {
          if (!ok) return;
          setCopied(true);
          onCopied?.();
        });
      }}
    >
      <span className="grid">
        <span
          className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-2 ${copied ? 'invisible' : ''}`}
        >
          <Icon name="copy" />
          {children}
        </span>
        <span
          className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-2 ${copied ? '' : 'invisible'}`}
        >
          <Icon name="check" />
          {!iconOnly && 'Copied'}
        </span>
      </span>
    </Button>
  );
}
