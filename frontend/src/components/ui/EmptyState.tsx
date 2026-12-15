import type { ComponentPropsWithoutRef, ElementType } from 'react';

type EmptyStateOwnProps<E extends ElementType> = {
  as?: E;
  className?: string;
};

type EmptyStateProps<E extends ElementType> = EmptyStateOwnProps<E> &
  Omit<ComponentPropsWithoutRef<E>, keyof EmptyStateOwnProps<E>>;

/** Dashed panel shown when a list has nothing to display. Pass the padding via `className`. */
export default function EmptyState<E extends ElementType = 'div'>({
  as,
  className = '',
  ...props
}: EmptyStateProps<E>) {
  const Component = (as ?? 'div') as ElementType;
  return (
    <Component
      className={`rounded-card border border-dashed border-line-strong bg-surface px-6 text-center text-sm text-subtle ${className}`.trim()}
      {...props}
    />
  );
}
