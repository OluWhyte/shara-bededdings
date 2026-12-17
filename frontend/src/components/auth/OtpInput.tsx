import { useId, useRef, useState } from 'react';

type Props = {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  disabled?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
};

function moveCaretToEnd(input: HTMLInputElement) {
  const end = input.value.length;
  try {
    input.setSelectionRange(end, end);
  } catch {
    /* some mobile browsers do not expose selection on text inputs */
  }
}

/**
 * One-time-code field with individual digit boxes. A transparent input sits over
 * the boxes so paste, autofill (`one-time-code`) and backspace all work normally.
 */
export default function OtpInput({
  value,
  onChange,
  length = 8,
  disabled = false,
  invalid = false,
  autoFocus = false
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const [focused, setFocused] = useState(false);
  const digits = Array.from({ length }, (_, index) => value[index] ?? '');
  const activeIndex = value.length < length ? value.length : length - 1;

  return (
    <div className="relative">
      <label htmlFor={inputId} className="sr-only">
        Verification code
      </label>
      <div aria-hidden="true" className="flex items-center gap-1.5 sm:gap-2">
        {digits.map((digit, index) => {
          const active = focused && index === activeIndex;
          const filled = Boolean(digit);
          const boxClass = invalid
            ? 'border-danger-300 bg-danger-50 text-danger-700'
            : active
              ? 'border-ink bg-surface text-ink ring-2 ring-ink/10'
              : filled
                ? 'border-line-strong bg-surface text-ink'
                : 'border-line bg-canvas text-faint';
          return (
            <div
              key={index}
              className={`flex h-12 min-w-0 flex-1 items-center justify-center rounded-control border text-lg font-semibold transition-colors ${boxClass}`}
            >
              {digit || '·'}
            </div>
          );
        })}
      </div>
      <input
        ref={inputRef}
        id={inputId}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="one-time-code"
        maxLength={length}
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, length))}
        onFocus={(event) => {
          setFocused(true);
          moveCaretToEnd(event.currentTarget);
        }}
        onBlur={() => setFocused(false)}
        onClick={(event) => moveCaretToEnd(event.currentTarget)}
        disabled={disabled}
        autoFocus={autoFocus}
        spellCheck={false}
        autoCapitalize="none"
        aria-invalid={invalid || undefined}
        className="absolute inset-0 h-full w-full cursor-text opacity-0 disabled:cursor-not-allowed"
      />
    </div>
  );
}
