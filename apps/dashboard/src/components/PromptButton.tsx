import type { PromptKind } from '@fixitbro/shared/wire';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useApi } from '../hooks/context';
import { Button } from './Button';
import { CopyButton, COPIED_MS } from './Copy';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

/** "N findings, about N tokens" (about 4 characters per token). */
export function promptSize(findings: number, text: string): string {
  const tokens = Math.round(text.length / 4);
  const plural = (n: number, word: string) => `${String(n)} ${word}${n === 1 ? '' : 's'}`;
  return `${plural(findings, 'finding')}, about ${plural(tokens, 'token')}`;
}

/**
 * "Get fix prompt": builds a fix prompt on request (never ahead of time) and shows it in a small
 * panel with Copy prompt. `findingIds` narrows it to those findings; without it, every open
 * finding of the kind.
 */
export function PromptButton({
  kind,
  findingIds,
  label = 'Get fix prompt',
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
        title={title}
        className={className}
        onClick={() => {
          setOpen(true);
        }}
      >
        <Icon name="copy" />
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

/** Title, one line of help, the read-only prompt, its size, then Copy prompt and Close prompt. */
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
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);
  const { mutate } = build;

  useEffect(() => {
    mutate();
  }, [mutate]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => {
      setCopied(false);
    }, COPIED_MS);
    return () => {
      clearTimeout(t);
    };
  }, [copied]);

  const prompt = build.data;
  return (
    <Dialog title="Fix prompt" onClose={onClose} className="max-w-2xl">
      <div className="flex min-h-0 flex-col" data-testid="prompt-panel">
        <div className="flex flex-col gap-2 px-4 pt-4">
          <h2 className="text-lg font-medium">Fix prompt</h2>
          <p className="text-sm text-muted">
            Paste this into your AI tool. Built from your findings.
          </p>
        </div>
        {/* The body scrolls on short screens; the footer below keeps its own space. */}
        <div
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4"
          data-testid="prompt-body"
        >
          {build.isError ? (
            <p role="alert" className="text-sm text-sev-critical">
              Could not build the prompt. Try again.
            </p>
          ) : (
            <textarea
              ref={textRef}
              readOnly
              aria-label="Prompt text"
              aria-busy={build.isPending || undefined}
              value={prompt?.text ?? 'Building the prompt...'}
              data-testid="prompt-text"
              className="h-72 w-full resize-none overflow-auto rounded-card border border-line bg-raised p-4 font-mono text-xs"
            />
          )}
          {prompt !== undefined && (
            <p className="text-sm text-muted" data-testid="prompt-size">
              {promptSize(prompt.findings, prompt.text)}
            </p>
          )}
        </div>
        <div
          className="flex flex-wrap items-center justify-end gap-2 border-t border-line p-4"
          data-testid="prompt-footer"
        >
          <p role="status" data-testid="prompt-toast" className="mr-auto text-sm text-muted">
            {copied ? 'Copied. Paste it into your AI tool.' : ''}
          </p>
          <CopyButton
            variant="primary"
            text={prompt?.text}
            what="Prompt"
            select={() => textRef.current}
            onCopied={() => {
              setCopied(true);
            }}
          >
            Copy prompt
          </CopyButton>
          <Button onClick={onClose}>Close prompt</Button>
        </div>
      </div>
    </Dialog>
  );
}
