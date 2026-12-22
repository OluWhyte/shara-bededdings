import { useEffect, useRef, type ReactNode } from 'react';
import type { AlertTone } from '@/components/ui/Alert';

const TONE_CLASS: Record<AlertTone, string> = {
  error: 'border-danger-200 bg-danger-50 text-danger-700',
  success: 'border-success-200 bg-success-50 text-success-800',
  warning: 'border-accent-500/40 bg-accent-100 text-accent-800'
};

const ICON_CLASS: Record<AlertTone, string> = {
  error: 'text-danger-600',
  success: 'text-success-800',
  warning: 'text-accent-700'
};

type Props = {
  tone?: AlertTone;
  /** Headline; stays visible until the toast is closed. */
  title: string;
  /** Optional detail lines under the headline. */
  children?: ReactNode;
  onDismiss: () => void;
  /** Milliseconds before the toast closes itself. Omit to keep it until dismissed. */
  autoDismissMs?: number;
};

/**
 * Message that floats above the page — and above open modals — until it is
 * closed with the × button, so an error can never sit behind a form.
 */
export default function Toast({
  tone = 'error',
  title,
  children,
  onDismiss,
  autoDismissMs
}: Props) {
  // Held in a ref so a parent that re-renders (and passes a fresh arrow
  // function) does not restart the auto-dismiss timer.
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (!autoDismissMs || autoDismissMs <= 0) return;
    const timer = window.setTimeout(() => dismissRef.current(), autoDismissMs);
    return () => window.clearTimeout(timer);
  }, [autoDismissMs]);

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      aria-live={tone === 'error' ? 'assertive' : 'polite'}
      className={`pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-card border px-4 py-3 shadow-lg ${TONE_CLASS[tone]}`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`mt-0.5 h-5 w-5 shrink-0 ${ICON_CLASS[tone]}`}
        aria-hidden
      >
        <circle cx="12" cy="12" r="9" />
        {tone === 'success' ? (
          <polyline points="8.5 12.5 11 15 15.5 10" />
        ) : (
          <>
            <line x1="12" y1="8" x2="12" y2="13" />
            <line x1="12" y1="16.2" x2="12" y2="16.3" />
          </>
        )}
      </svg>

      <div className="min-w-0 flex-1 break-words text-sm">
        <p className="font-semibold">{title}</p>
        {children}
      </div>

      <button
        type="button"
        onClick={onDismiss}
        aria-label="Close message"
        className="-mr-1 -mt-1 shrink-0 rounded-control p-1 opacity-70 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          className="h-4 w-4"
          aria-hidden
        >
          <line x1="6" y1="6" x2="18" y2="18" />
          <line x1="18" y1="6" x2="6" y2="18" />
        </svg>
      </button>
    </div>
  );
}

/** Stacks toasts at the top of the viewport, above the admin modals (z-50). */
export function ToastStack({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-x-3 top-3 z-[60] flex flex-col items-center gap-2 sm:top-5">
      {children}
    </div>
  );
}
