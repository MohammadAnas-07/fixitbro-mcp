import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost';

const VARIANT: Record<Variant, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-hover border-transparent',
  secondary: 'bg-transparent text-fg border-line-control hover:bg-raised',
  ghost: 'bg-transparent text-fg border-transparent hover:bg-raised',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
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
      className={`press relative inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-pill border px-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60 ${VARIANT[variant]} ${className}`}
      {...rest}
    >
      <span className={`inline-flex items-center gap-2 ${loading ? 'invisible' : ''}`}>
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
