import type { HTMLAttributes } from 'react';

export type SkeletonTone = 'light' | 'dark';

const TONES: Record<SkeletonTone, string> = {
  light: 'animate-pulse bg-surface',
  dark: 'animate-pulse bg-sand-900'
};

const BORDERS: Record<SkeletonTone, string> = {
  light: 'border border-line',
  dark: 'border border-sand-800'
};

const RADII: Record<SkeletonTone, string> = {
  light: 'rounded-card',
  dark: 'rounded-panel'
};

type Props = HTMLAttributes<HTMLDivElement> & {
  tone?: SkeletonTone;
  /** Remove rounded corners for flat-edged placeholders. */
  square?: boolean;
  bordered?: boolean;
};

/** Pulsing placeholder block; pass the height via `className` (e.g. `h-64`). */
export default function Skeleton({
  tone = 'light',
  square = false,
  bordered = true,
  className = '',
  ...props
}: Props) {
  const radius = square ? 'rounded-none' : RADII[tone];
  const border = bordered ? BORDERS[tone] : '';
  return <div className={`${TONES[tone]} ${border} ${radius} ${className}`.trim()} {...props} />;
}
