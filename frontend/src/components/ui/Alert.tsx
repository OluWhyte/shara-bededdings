import type { HTMLAttributes } from 'react';

export type AlertTone = 'error' | 'success' | 'warning';
export type AlertTheme = 'light' | 'dark';

function alertClass(tone: AlertTone, theme: AlertTheme): string {
  if (tone === 'warning') {
    return theme === 'dark'
      ? 'rounded-card border border-accent-500/40 bg-accent-500/10 px-4 py-3 text-sm text-accent-200'
      : 'rounded-card border border-accent-500/40 bg-accent-100 px-4 py-3 text-sm text-accent-800';
  }
  if (theme === 'dark') {
    return tone === 'success'
      ? 'rounded-control bg-success-950/60 px-3 py-2 text-sm text-success-300'
      : 'rounded-control bg-danger-950/60 px-3 py-2 text-sm text-danger-300';
  }
  return tone === 'success'
    ? 'rounded-control bg-success-50 px-3 py-2 text-sm text-success-800'
    : 'rounded-control bg-danger-50 px-3 py-2 text-sm text-danger-700';
}

type Props = HTMLAttributes<HTMLDivElement> & {
  tone?: AlertTone;
  theme?: AlertTheme;
  /** Adds a close button when provided. */
  onDismiss?: () => void;
};

/** Notice for errors, confirmations and configuration warnings. */
export default function Alert({
  tone = 'error',
  theme = 'light',
  className = '',
  onDismiss,
  children,
  ...props
}: Props) {
  const classes = alertClass(tone, theme);

  if (!onDismiss) {
    return (
      <div className={`${classes} break-words ${className}`.trim()} {...props}>
        {children}
      </div>
    );
  }

  return (
    <div className={`${classes} flex items-start gap-3 ${className}`.trim()} {...props}>
      <div className="min-w-0 flex-1 break-words">{children}</div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Close message"
        className={`-mr-1 -mt-0.5 shrink-0 rounded-control p-1 opacity-70 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current ${theme === 'dark' ? 'text-sand-300' : 'text-muted'}`}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          className="h-4 w-4"
          aria-hidden
        >
          <line x1="6" y1="6" x2="18" y2="18" />
          <line x1="18" y1="6" x2="6" y2="18" />
        </svg>
      </button>
    </div>
  );
}
