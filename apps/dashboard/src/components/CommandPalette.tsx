import { useState } from 'react';
import { Dialog } from './Dialog';

export interface Command {
  id: string;
  label: string;
  run: () => void;
  disabled?: boolean;
}

/** Ctrl/Cmd+K. Lists every action by name; arrows move, Enter runs. */
export function CommandPalette({
  commands,
  onClose,
}: {
  commands: Command[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [shake, setShake] = useState(false);
  const q = query.trim().toLowerCase();
  const list = commands.filter((c) => !c.disabled && c.label.toLowerCase().includes(q));
  const current = Math.min(active, Math.max(0, list.length - 1));

  const run = (cmd: Command | undefined) => {
    if (cmd === undefined) {
      setShake(true);
      return;
    }
    onClose();
    cmd.run();
  };

  return (
    <Dialog title="Command palette" onClose={onClose}>
      <div className="p-4">
        <label htmlFor="palette-input" className="label-mono">
          Type a command
        </label>
        <input
          id="palette-input"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={list[current] ? `cmd-${list[current].id}` : undefined}
          aria-describedby={list.length === 0 ? 'palette-empty' : undefined}
          aria-invalid={list.length === 0 || undefined}
          autoComplete="off"
          placeholder="Scan now, fix all, theme…"
          className={`mt-1 min-h-11 w-full rounded-card border border-line-control bg-bg px-4 text-sm ${shake ? 'anim-shake' : ''}`}
          value={query}
          onAnimationEnd={() => {
            setShake(false);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((current + 1) % Math.max(1, list.length));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((current - 1 + list.length) % Math.max(1, list.length));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(list[current]);
            }
          }}
        />
      </div>
      <ul
        id="palette-list"
        role="listbox"
        aria-label="Commands"
        className="max-h-80 min-h-0 overflow-y-auto px-2 pb-2"
      >
        {list.map((cmd, i) => (
          // Combobox pattern: keys go to the input (aria-activedescendant); a click is the mouse path.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events
          <li
            key={cmd.id}
            id={`cmd-${cmd.id}`}
            role="option"
            aria-selected={i === current}
            className={`flex min-h-11 cursor-pointer items-center rounded-pill px-4 text-sm ${i === current ? 'bg-raised text-fg' : 'text-muted'}`}
            onMouseMove={() => {
              setActive(i);
            }}
            onClick={() => {
              run(cmd);
            }}
          >
            {cmd.label}
          </li>
        ))}
      </ul>
      <p
        className="flex gap-4 border-t border-line px-4 py-2 font-mono text-xs text-muted"
        aria-hidden="true"
      >
        <span>
          <kbd className="text-fg">↑↓</kbd> move
        </span>
        <span>
          <kbd className="text-fg">Enter</kbd> run
        </span>
        <span>
          <kbd className="text-fg">Esc</kbd> close
        </span>
      </p>
      {list.length === 0 && (
        <p id="palette-empty" className="px-4 pb-4 text-sm text-muted">
          No command matches “{query}”.
        </p>
      )}
    </Dialog>
  );
}
