import type {
  InputHTMLAttributes,
  SelectHTMLAttributes,
  TextareaHTMLAttributes
} from 'react';

export type FieldTone = 'light' | 'dark';
export type FieldVariant = 'field' | 'bare';

const LIGHT =
  'mt-1 w-full min-w-0 rounded-control border border-line-strong bg-surface px-3 py-2 text-sm outline-none focus:border-ink';
const LIGHT_BARE =
  'w-full min-w-0 rounded-control border border-line-strong bg-surface px-3 py-2 text-sm outline-none focus:border-ink';
const DARK =
  'mt-1 w-full min-w-0 rounded-control border border-sand-700 bg-shell px-3 py-2 text-sm text-white placeholder-sand-600 outline-none focus:border-accent';
const INLINE_SELECT =
  'min-w-0 max-w-full rounded-control border border-line-strong bg-surface px-2 py-1 text-sm font-normal';

export const fieldLabelClass = 'block min-w-0 text-sm font-medium text-label';
export const fileInputClass = 'mt-1 block w-full min-w-0 max-w-full text-sm text-muted';

function fieldClass(tone: FieldTone, variant: FieldVariant, className: string): string {
  const base = tone === 'dark' ? DARK : variant === 'bare' ? LIGHT_BARE : LIGHT;
  return `${base} ${className}`.trim();
}

type FieldProps = { tone?: FieldTone; variant?: FieldVariant };

export function Input({
  tone = 'light',
  variant = 'field',
  className = '',
  ...props
}: InputHTMLAttributes<HTMLInputElement> & FieldProps) {
  return <input className={fieldClass(tone, variant, className)} {...props} />;
}

export function Textarea({
  tone = 'light',
  variant = 'field',
  className = '',
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & FieldProps) {
  return <textarea className={fieldClass(tone, variant, className)} {...props} />;
}

export function Select({
  tone = 'light',
  variant = 'field',
  className = '',
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & {
  tone?: FieldTone;
  variant?: FieldVariant | 'inline';
}) {
  const base =
    variant === 'inline'
      ? INLINE_SELECT
      : tone === 'dark'
        ? DARK
        : variant === 'bare'
          ? LIGHT_BARE
          : LIGHT;
  return <select className={`${base} ${className}`.trim()} {...props} />;
}

export function Checkbox({
  className = '',
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return <input type="checkbox" className={`h-4 w-4 accent-ink ${className}`.trim()} {...props} />;
}

export function FileInput({
  className = '',
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return <input type="file" className={`${fileInputClass} ${className}`.trim()} {...props} />;
}
