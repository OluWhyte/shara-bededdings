import type { ButtonHTMLAttributes } from 'react';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'dark'
  | 'accent'
  | 'danger'
  | 'danger-ghost'
  | 'link';
export type ButtonSize =
  | 'xs'
  | 'sm'
  | 'md'
  | 'lg'
  | 'cta'
  | 'block'
  | 'hero'
  | 'icon'
  | 'inline'
  | 'inline-xs';

const BASE =
  'inline-flex items-center justify-center rounded-control text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-ink font-medium text-surface hover:bg-sand-700',
  secondary: 'border border-line-strong bg-surface text-muted hover:bg-canvas',
  outline: 'border border-line-strong hover:bg-canvas',
  ghost: 'font-medium text-muted hover:bg-canvas hover:text-ink',
  dark: 'border border-sand-700 text-sand-200 hover:bg-sand-800',
  accent: 'bg-accent text-shell hover:bg-accent-hover',
  danger: 'border border-danger-200 text-danger-600 hover:bg-danger-50',
  'danger-ghost': 'text-faint hover:text-danger-600',
  link: 'font-medium text-ink underline underline-offset-2 hover:text-sand-700'
};

const SIZES: Record<ButtonSize, string> = {
  xs: 'px-2.5 py-1.5',
  sm: 'px-3 py-1.5',
  md: 'px-4 py-1.5',
  lg: 'px-4 py-2',
  cta: 'px-5 py-2.5',
  block: 'w-full px-4 py-2.5',
  hero: 'w-full px-5 py-3',
  icon: 'h-8 w-8',
  inline: 'p-0',
  'inline-xs': 'p-0 text-xs'
};

export function buttonClass(
  variant: ButtonVariant = 'secondary',
  size: ButtonSize = 'sm',
  className = ''
): string {
  return `${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${className}`.trim();
}

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

export default function Button({
  variant = 'secondary',
  size = 'sm',
  type = 'button',
  className = '',
  ...props
}: Props) {
  return <button type={type} className={buttonClass(variant, size, className)} {...props} />;
}
