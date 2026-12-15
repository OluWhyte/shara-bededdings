import type { ComponentPropsWithoutRef, ElementType } from 'react';

export type CardTone = 'light' | 'feature' | 'canvas' | 'dark' | 'success';

const TONES: Record<CardTone, string> = {
  light: 'border border-line bg-surface',
  feature: 'border border-line bg-surface',
  canvas: 'border border-line bg-canvas',
  dark: 'border border-sand-800 bg-sand-900',
  success: 'border border-success-400 bg-surface ring-1 ring-success-200'
};

const RADII: Record<CardTone, string> = {
  light: 'rounded-card',
  feature: 'rounded-panel',
  canvas: 'rounded-card',
  dark: 'rounded-panel',
  success: 'rounded-card'
};

type CardOwnProps<E extends ElementType> = {
  as?: E;
  tone?: CardTone;
  /** Remove rounded corners for flat-edged cards. */
  square?: boolean;
  className?: string;
};

type CardProps<E extends ElementType> = CardOwnProps<E> &
  Omit<ComponentPropsWithoutRef<E>, keyof CardOwnProps<E>>;

/** Bordered surface used for every panel and card. Pass `as` to keep semantics. */
export default function Card<E extends ElementType = 'div'>({
  as,
  tone = 'light',
  square = false,
  className = '',
  ...props
}: CardProps<E>) {
  const Component = (as ?? 'div') as ElementType;
  const radius = square ? 'rounded-none' : RADII[tone];
  return <Component className={`${TONES[tone]} ${radius} ${className}`.trim()} {...props} />;
}
