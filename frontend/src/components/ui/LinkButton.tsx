import Link from 'next/link';
import type { ComponentProps } from 'react';
import { buttonClass, type ButtonSize, type ButtonVariant } from './Button';

type Props = ComponentProps<typeof Link> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

/** Next.js Link styled as a button; shares variants and sizes with `Button`. */
export default function LinkButton({
  variant = 'primary',
  size = 'sm',
  className = '',
  ...props
}: Props) {
  return <Link className={buttonClass(variant, size, className)} {...props} />;
}