import Toast, { ToastStack } from '@/components/ui/Toast';
import type { FriendlyError } from '@/lib/errors';

/** Successful saves close themselves; errors wait for the admin. */
const NOTICE_TIMEOUT_MS = 6000;

const NOOP = () => {};

type Props = {
  /** Failure to show; stays on screen until the admin closes it. */
  error?: FriendlyError | null;
  /** Confirmation shown after a successful save. */
  notice?: string | null;
  onDismissError?: () => void;
  onDismissNotice?: () => void;
};

/**
 * Error and success pop-ups shared by the admin pages. They float at the top
 * of the viewport, so a failure raised inside a modal is visible without
 * closing the form that produced it.
 */
export default function AdminToast({
  error,
  notice,
  onDismissError,
  onDismissNotice
}: Props) {
  if (!error && !notice) return null;

  return (
    <ToastStack>
      {error && (
        <Toast tone="error" title={error.title} onDismiss={onDismissError ?? NOOP}>
          {error.message && <p className="mt-1">{error.message}</p>}
          {error.hint && <p className="mt-1 text-xs opacity-80">{error.hint}</p>}
        </Toast>
      )}
      {notice && (
        <Toast
          tone="success"
          title={notice}
          onDismiss={onDismissNotice ?? NOOP}
          autoDismissMs={NOTICE_TIMEOUT_MS}
        />
      )}
    </ToastStack>
  );
}
