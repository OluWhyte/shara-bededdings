import {
  useState,
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes
} from 'react';

export type FieldTone = 'light' | 'dark';
export type FieldVariant = 'field' | 'bare';

const LIGHT_BARE =
  'w-full min-w-0 rounded-control border border-line-strong bg-surface px-3 py-2 text-sm outline-none focus:border-ink';
const LIGHT = `mt-1 ${LIGHT_BARE}`;
const DARK_BARE =
  'w-full min-w-0 rounded-control border border-sand-700 bg-shell px-3 py-2 text-sm text-white placeholder-sand-600 outline-none focus:border-accent';
const DARK = `mt-1 ${DARK_BARE}`;
const INLINE_SELECT =
  'min-w-0 max-w-full rounded-control border border-line-strong bg-surface px-2 py-1 text-sm font-normal';

export const fieldLabelClass = 'block min-w-0 text-sm font-medium text-label';
export const fileInputClass = 'mt-1 block w-full min-w-0 max-w-full text-sm text-muted';

function fieldClass(tone: FieldTone, variant: FieldVariant, className: string): string {
  const base =
    tone === 'dark'
      ? variant === 'bare'
        ? DARK_BARE
        : DARK
      : variant === 'bare'
        ? LIGHT_BARE
        : LIGHT;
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

export function PasswordInput({
  tone = 'light',
  variant = 'field',
  className = '',
  ...props
}: InputHTMLAttributes<HTMLInputElement> & FieldProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className={`relative ${variant === 'field' ? 'mt-1' : ''}`.trim()}>
      <Input
        {...props}
        tone={tone}
        variant="bare"
        type={visible ? 'text' : 'password'}
        className={`pr-10 ${className}`.trim()}
      />
      <button
        type="button"
        onClick={() => setVisible((current) => !current)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        className={`absolute inset-y-0 right-0 flex w-10 items-center justify-center ${
          tone === 'dark' ? 'text-sand-500 hover:text-white' : 'text-faint hover:text-ink'
        }`}
      >
        {visible ? (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-4 w-4"
            aria-hidden
          >
            <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19" />
            <path d="M6.61 6.61A18.15 18.15 0 0 0 2 12s3 8 10 8a9.73 9.73 0 0 0 4.39-1.06" />
            <path d="m14.12 14.12a3 3 0 1 1-4.24-4.24" />
            <path d="m1 1 22 22" />
          </svg>
        ) : (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-4 w-4"
            aria-hidden
          >
            <path d="M2 12s3-8 10-8 10 8 10 8-3 8-10 8-10-8-10-8Z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        )}
      </button>
    </div>
  );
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
