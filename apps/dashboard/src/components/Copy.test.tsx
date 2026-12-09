// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COPIED_MS, CopyButton, CopyProvider } from './Copy';
import { promptSize } from './PromptButton';

function mockClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

function renderButton() {
  render(
    <CopyProvider>
      <CopyButton variant="primary" text="the prompt" what="Prompt">
        Copy prompt
      </CopyButton>
    </CopyProvider>,
  );
  return screen.getByRole('button');
}

/** Lets the clipboard promise settle inside act. */
async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('CopyButton', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('shows Copied, announces it and shows a toast, then resets after 2 s', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    mockClipboard(writeText);
    const button = renderButton();
    expect(button.dataset.copied).toBeUndefined();

    fireEvent.click(button);
    await settle();

    expect(writeText).toHaveBeenCalledWith('the prompt');
    expect(button.dataset.copied).toBe('true');
    expect(button.textContent).toContain('Copied');
    expect(screen.getByTestId('copy-announcer').textContent).toBe('Prompt copied to clipboard');
    expect(screen.getByTestId('copy-toast').textContent).toContain('Prompt copied to clipboard');

    act(() => {
      vi.advanceTimersByTime(COPIED_MS);
    });
    expect(button.dataset.copied).toBeUndefined();
    expect(screen.queryByTestId('copy-toast')).toBeNull();
  });

  it('when the clipboard is blocked: selects the text and says Ctrl+C, never Copied', async () => {
    mockClipboard(() => Promise.reject(new Error('blocked')));
    const button = renderButton();

    fireEvent.click(button);
    await settle();

    expect(button.dataset.copied).toBeUndefined();
    expect(screen.getByTestId('copy-announcer').textContent).toMatch(/Press (Ctrl|Cmd)\+C to copy/);
    const toast = screen.getByTestId('copy-toast');
    expect(toast.textContent).toMatch(/Press (Ctrl|Cmd)\+C to copy/);
    const text = screen.getByLabelText<HTMLTextAreaElement>('Text to copy');
    expect(text.value).toBe('the prompt');
    expect(document.activeElement).toBe(text);
  });
});

describe('promptSize', () => {
  it('counts findings and about chars / 4 tokens', () => {
    expect(promptSize(3, 'x'.repeat(400))).toBe('3 findings, about 100 tokens');
    expect(promptSize(1, 'abcd')).toBe('1 finding, about 1 token');
  });
});
