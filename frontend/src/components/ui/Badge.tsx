import type { ReactNode } from 'react';

export type BadgeTone =
  | 'neutral'
  | 'warning'
  | 'success'
  | 'info'
  | 'progress'
  | 'danger'
  | 'inverse'
  | 'sale';
export type BadgeShape = 'pill' | 'chip';

const TONES: Record<BadgeTone, string> = {
  neutral: 'bg-sand-200 text-muted',
  warning: 'bg-accent-100 text-accent-800',
  success: 'bg-success-100 text-success-800',
  info: 'bg-info-100 text-info-800',
  progress: 'bg-progress-100 text-progress-800',
  danger: 'bg-danger-100 text-danger-700',
  inverse: 'bg-shell/80 text-surface',
  sale: 'bg-accent-500 text-surface'
};

const SHAPES: Record<BadgeShape, string> = {
  pill: 'rounded-pill',
  chip: 'rounded-chip'
};

type Props = {
  tone?: BadgeTone;
  shape?: BadgeShape;
  className?: string;
  children: ReactNode;
};

/** Label used for order, payment, account and product statuses. */
export default function Badge({
  tone = 'neutral',
  shape = 'pill',
  className = '',
  children
}: Props) {
  return (
    <span
      className={`${SHAPES[shape]} inline-block whitespace-nowrap px-2 py-0.5 text-xs font-semibold ${TONES[tone]} ${className}`.trim()}
    >
      {children}
    </span>
  );
}
