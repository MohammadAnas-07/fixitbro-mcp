import type { PromptKind } from '@fixitbro/shared/wire';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useApi } from '../hooks/context';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

const COPIED_MS = 2000;

/**
 * "Get prompt": builds a fix prompt on request (never ahead of time) and shows it in a small panel
 * with Copy. `findingIds` narrows it to those findings; without it, every open finding of the kind.
 */
export function PromptButton({
  kind,
  findingIds,
  label = 'Get prompt',
  title,
  className = '',
}: {
  kind: PromptKind;
  findingIds?: readonly string[];
  label?: string;
  /** Tooltip: what the prompt asks the AI tool to do. */
  title?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        title={title}
        className={className}
        onClick={() => {
          setOpen(true);
        }}
      >
        {label}
      </Button>
      {open && (
        <PromptPanel
          kind={kind}
          findingIds={findingIds}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

function PromptPanel({
  kind,
  findingIds,
  onClose,
}: {
  kind: PromptKind;
  findingIds: readonly string[] | undefined;
  onClose: () => void;
}) {
  const api = useApi();
  const build = useMutation({ mutationFn: () => api.prompt(kind, findingIds) });
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const { mutate } = build;

  useEffect(() => {
    mutate();
  }, [mutate]);
  useEffect(() => {
    if (copied === null) return;
    const t = setTimeout(() => {
      setCopied(null);
    }, COPIED_MS);
    return () => {
      clearTimeout(t);
    };
  }, [copied]);

  const copy = () => {
    if (build.data === undefined) return;
    navigator.clipboard.writeText(build.data).then(
      () => {
        setCopied('ok');
      },
      () => {
        setCopied('failed');
      },
    );
  };

  return (
    <Dialog title="Fix prompt" onClose={onClose} className="max-w-2xl">
      <div className="flex flex-col gap-4 p-4" data-testid="prompt-panel">
        <h2 className="text-lg font-medium">Fix prompt</h2>
        <p className="text-sm text-muted">
          Paste this into your AI tool. Built from your findings.
        </p>
        {build.isError ? (
          <p role="alert" className="text-sm text-sev-critical">
            Could not build the prompt. Try again.
          </p>
        ) : (
          <textarea
            readOnly
            aria-label="Prompt text"
            aria-busy={build.isPending || undefined}
            value={build.data ?? 'Building the prompt...'}
            data-testid="prompt-text"
            className="h-72 w-full resize-y rounded-card border border-line bg-raised p-4 font-mono text-xs"
          />
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <p role="status" data-testid="prompt-toast" className="mr-auto text-sm text-muted">
            {copied === 'ok'
              ? 'Copied'
              : copied === 'failed'
                ? 'Copy failed. Select the text and copy it.'
                : ''}
          </p>
          <Button variant="primary" onClick={copy} disabled={build.data === undefined}>
            <Icon name="copy" />
            Copy prompt
          </Button>
          <Button onClick={onClose}>Close prompt</Button>
        </div>
      </div>
    </Dialog>
  );
}
