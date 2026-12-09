import { IssueStatusSchema, IssueTypeSchema, type Severity } from '@fixitbro/shared/wire';
import { useEffect, useRef, useState } from 'react';
import { useUi } from '../hooks/context';
import { useDebounced } from '../hooks/timing';
import { hasFilters, SEVERITIES, SORT_LABEL, type Filters, type Sort } from '../lib/filters';
import { SEVERITY_LABEL, STATUS_LABEL, TYPE_LABEL } from '../lib/format';
import { Button } from './Button';

const control = 'min-h-11 border border-line-control bg-bg text-sm text-fg';
const field = `${control} rounded-card px-4`;
const filter = `${control} rounded-pill px-4`;

function Select<K extends string>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: K;
  options: readonly (readonly [K, string])[];
  onChange: (v: K) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="label-mono">
        {label}
      </label>
      <select
        id={id}
        className={filter}
        value={value}
        onChange={(e) => {
          onChange(e.target.value as K);
        }}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Left/Right (and Home/End) move between the severity tabs; Enter or Space picks one. */
function moveFocus(e: React.KeyboardEvent<HTMLDivElement>) {
  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
  if (!keys.includes(e.key)) return;
  const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (at === -1) return;
  e.preventDefault();
  const next =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? buttons.length - 1
        : (at + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next]?.focus();
}

/** Severity as tabs with counts: the filter used most, one click away. */
function SeverityTabs({
  value,
  counts,
  onChange,
}: {
  value: Severity | 'any';
  counts: Record<Severity | 'any', number>;
  onChange: (v: Severity | 'any') => void;
}) {
  const tabs: readonly (readonly [Severity | 'any', string])[] = [
    ['any', 'All'],
    ...SEVERITIES.map((s) => [s, SEVERITY_LABEL[s]] as const),
  ];
  return (
    <div
      role="group"
      aria-label="Severity"
      onKeyDown={moveFocus}
      className="flex w-full gap-1 overflow-x-auto"
      data-testid="severity-tabs"
    >
      {tabs.map(([v, text]) => {
        const on = value === v;
        return (
          <button
            key={v}
            type="button"
            aria-pressed={on}
            onClick={() => {
              onChange(v);
            }}
            className={`press inline-flex min-h-11 shrink-0 items-center gap-2 rounded-pill border px-4 text-sm ${on ? 'border-line-control bg-raised font-medium text-fg' : 'border-transparent text-muted hover:bg-raised hover:text-fg'}`}
          >
            {text}
            <span className="font-mono text-xs tabular-nums">{counts[v]}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Severity tabs, debounced text search, then category, status, file and sort (behind a
 * "Filters" toggle on mobile). Clear all shows only while something is narrowed.
 */
export function FiltersBar({ counts }: { counts: Record<Severity | 'any', number> }) {
  const { ui, dispatch } = useUi();
  const f = ui.filters;
  const set = (patch: Partial<Filters>) => {
    dispatch({ type: 'filter', patch });
  };
  const [text, setText] = useState(f.text);
  const [file, setFile] = useState(f.file);
  const debouncedText = useDebounced(text, 200);
  const debouncedFile = useDebounced(file, 200);
  useEffect(() => {
    dispatch({ type: 'filter', patch: { text: debouncedText, file: debouncedFile } });
  }, [debouncedText, debouncedFile, dispatch]);
  useEffect(() => {
    // Clear all resets the inputs too.
    if (f.text === '') setText('');
    if (f.file === '') setFile('');
  }, [f.text, f.file]);
  const [open, setOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  // Filters hidden behind the mobile toggle; the search box is always visible.
  const narrowed = [f.type !== 'any', f.status !== 'open', file !== ''].filter(Boolean).length;
  const active = hasFilters(f) || text !== '' || file !== '';

  return (
    <form
      role="search"
      aria-label="Filter issues"
      className="flex flex-wrap items-end gap-2 border-b border-line px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault();
      }}
    >
      <SeverityTabs
        value={f.severity}
        counts={counts}
        onChange={(severity) => {
          set({ severity });
        }}
      />
      <div className="flex min-w-48 flex-1 flex-col gap-1">
        <label htmlFor="f-text" className="label-mono">
          Search
        </label>
        <input
          ref={search}
          id="f-text"
          type="search"
          className={field}
          placeholder="Title or hint"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
          }}
        />
      </div>
      <Button
        className="md:hidden"
        aria-expanded={open}
        aria-controls="filter-fields"
        onClick={() => {
          setOpen((o) => !o);
        }}
      >
        Filters{narrowed > 0 && ` (${String(narrowed)})`}
      </Button>
      {/* `contents` on desktop: the fields sit in the form's row exactly as before. */}
      <div
        id="filter-fields"
        className={`${open ? 'flex w-full flex-wrap items-end gap-2' : 'hidden'} md:contents`}
      >
        <Select
          id="f-type"
          label="Category"
          value={f.type}
          options={[
            ['any', 'Any'],
            ...IssueTypeSchema.options.map((t) => [t, TYPE_LABEL[t]] as const),
          ]}
          onChange={(type) => {
            set({ type });
          }}
        />
        <Select
          id="f-status"
          label="Status"
          value={f.status}
          options={[
            ['open', 'Not ignored'],
            ['any', 'Any'],
            ...IssueStatusSchema.options.map((s) => [s, STATUS_LABEL[s]] as const),
          ]}
          onChange={(status) => {
            set({ status });
          }}
        />
        <div className="flex flex-col gap-1">
          <label htmlFor="f-file" className="label-mono">
            File
          </label>
          <input
            id="f-file"
            className={`${field} w-36`}
            placeholder="src/app"
            value={file}
            onChange={(e) => {
              setFile(e.target.value);
            }}
          />
        </div>
        <Select
          id="f-sort"
          label="Sort"
          value={f.sort}
          options={Object.entries(SORT_LABEL) as [Sort, string][]}
          onChange={(sort) => {
            set({ sort });
          }}
        />
      </div>
      {active && (
        <Button
          onClick={() => {
            setText('');
            setFile('');
            dispatch({ type: 'clearFilters' });
            // The button goes away with the filters: keep focus in the form.
            search.current?.focus();
          }}
        >
          Clear all filters
        </Button>
      )}
    </form>
  );
}
