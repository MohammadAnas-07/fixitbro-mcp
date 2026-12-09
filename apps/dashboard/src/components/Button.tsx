import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';

/**
 * Three levels only (docs/design.md, Buttons). Primary: filled, at most one per area. Secondary:
 * thin border, icon plus label. Tertiary: no border, underlined text with an icon, for
 * low-priority actions such as More.
 */
export type Variant = 'primary' | 'secondary' | 'tertiary';

// Underline sits on the text itself: it does not reach into inline-flex children of the button.
const UNDERLINE =
  'underline decoration-line-control underline-offset-4 group-hover:decoration-current';

/** Look and states of each level, without layout: custom-layout buttons reuse these. */
export const BUTTON: Record<Variant, string> = {
  primary:
    'press cursor-pointer border border-transparent bg-accent text-on-accent hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60',
  secondary:
    'press cursor-pointer border border-line-control text-fg hover:bg-raised disabled:cursor-not-allowed disabled:opacity-60',
  tertiary: `group press cursor-pointer border border-transparent text-fg hover:bg-raised disabled:cursor-not-allowed disabled:opacity-60 ${UNDERLINE}`,
};

/**
 * Sidebar nav items are not buttons and have no border: icon plus label, a subtle fill on hover,
 * and NAV_CURRENT (filled) on the current page. Only inside the Sections nav (docs/design.md).
 */
export const NAV_ITEM =
  'press cursor-pointer border border-transparent hover:bg-raised hover:text-fg disabled:cursor-not-allowed disabled:opacity-60';
export const NAV_CURRENT = 'bg-raised font-medium text-fg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `nav` is for sidebar nav items only (the mobile More tab); never for actions. */
  variant?: Variant | 'nav';
  /** Shows a spinner inside, keeps the width, disables the button. */
  loading?: boolean;
  /** Why the button is disabled, shown as a tooltip while it is (never a silent grey button). */
  disabledReason?: string | null;
  children: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = 'secondary',
  loading = false,
  disabled,
  disabledReason = null,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const button = (
    <button
      type={type}
      disabled={disabled === true || loading}
      aria-busy={loading || undefined}
      className={`relative inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-pill px-4 text-sm font-medium ${variant === 'nav' ? NAV_ITEM : BUTTON[variant]} ${className}`}
      {...rest}
    >
      <span
        className={`inline-flex items-center gap-2 ${variant === 'tertiary' ? UNDERLINE : ''} ${loading ? 'invisible' : ''}`}
      >
        {children}
      </span>
      {loading && (
        <span className="absolute inset-0 grid place-items-center" aria-hidden="true">
          <span className="spinner size-4 rounded-pill border-2 border-current border-t-transparent" />
        </span>
      )}
    </button>
  );
  // A disabled button gets no pointer events, so the tooltip sits on a wrapper.
  return disabled === true && !loading && disabledReason !== null ? (
    <span className="inline-flex" title={disabledReason} data-disabled-reason>
      {button}
    </span>
  ) : (
    button
  );
}
