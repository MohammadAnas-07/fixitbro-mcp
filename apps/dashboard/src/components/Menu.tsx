import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button, type ButtonProps } from './Button';
import { Icon, type IconName } from './Icon';

export interface MenuItem {
  id: string;
  label: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  /** Marks the page the user is on (navigation menus). */
  current?: boolean;
}

/** "More" menu: arrow keys move, Escape closes and returns focus to the trigger. */
export function Menu({
  label,
  items,
  align = 'start',
  side = 'top',
  variant = 'tertiary',
  icon,
  className,
}: {
  label: string;
  items: readonly MenuItem[];
  /** Which trigger edge the list lines up with; "end" keeps it on screen at the right edge. */
  align?: 'start' | 'end';
  /** Opens above the trigger (bottom bars, panel footers) or below it (the top bar). */
  side?: 'top' | 'bottom';
  variant?: ButtonProps['variant'];
  /** Icon before the label; the plain text label is the default. */
  icon?: IconName;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close(true);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const buttons = [
      ...(list.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? []),
    ];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = (at + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <Button
        ref={trigger}
        variant={variant}
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen((o) => !o);
        }}
      >
        {icon !== undefined && <Icon name={icon} />}
        {label}
      </Button>
      {open && (
        <ul
          ref={list}
          id={id}
          role="menu"
          aria-label={label}
          onKeyDown={onKeyDown}
          className={`anim-pop absolute z-30 flex min-w-menu flex-col rounded-card border border-line-strong bg-panel p-1 shadow-overlay ${side === 'top' ? 'bottom-full mb-1' : 'top-full mt-1'} ${align === 'end' ? 'right-0' : 'left-0'}`}
        >
          {items.map((item) => (
            <li key={item.id} role="none">
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                aria-current={item.current === true ? 'page' : undefined}
                onClick={() => {
                  close(true);
                  item.onSelect();
                }}
                className={`flex min-h-11 w-full items-center gap-2 rounded-pill px-4 text-left text-sm hover:bg-raised disabled:cursor-not-allowed disabled:opacity-60 ${item.current === true ? 'bg-raised font-medium' : ''}`}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
