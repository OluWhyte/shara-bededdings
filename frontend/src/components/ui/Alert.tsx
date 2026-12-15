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
};

/** Notice for errors, confirmations and configuration warnings. */
export default function Alert({
  tone = 'error',
  theme = 'light',
  className = '',
  ...props
}: Props) {
  return (
    <div className={`${alertClass(tone, theme)} break-words ${className}`.trim()} {...props} />
  );
}
