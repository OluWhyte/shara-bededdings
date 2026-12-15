import type { ComponentPropsWithoutRef, ElementType } from 'react';

type FilterPillOwnProps<E extends ElementType> = {
  as?: E;
  active?: boolean;
  className?: string;
};

type FilterPillProps<E extends ElementType> = FilterPillOwnProps<E> &
  Omit<ComponentPropsWithoutRef<E>, keyof FilterPillOwnProps<E>>;

/** Rounded toggle used for category filters. Pass `as` to keep semantics (e.g. Link). */
export default function FilterPill<E extends ElementType = 'span'>({
  as,
  active = false,
  className = '',
  ...props
}: FilterPillProps<E>) {
  const Component = (as ?? 'span') as ElementType;
  const tone = active
    ? 'bg-ink font-medium text-surface'
    : 'border border-line-strong bg-surface text-muted hover:bg-canvas';
  return (
    <Component
      className={`rounded-pill px-4 py-1.5 text-sm ${tone} ${className}`.trim()}
      {...props}
    />
  );
}