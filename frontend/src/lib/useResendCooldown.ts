import { useCallback, useEffect, useState } from 'react';

/**
 * Tracks the resend cooldown for email OTPs. Supabase's email rate limit is one
 * message per minute for this project, so the UI mirrors that window.
 */
export function useResendCooldown(seconds = 60) {
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (expiresAt <= Date.now()) return;
    setNow(Date.now());
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= expiresAt) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  const start = useCallback(() => {
    const current = Date.now();
    setNow(current);
    setExpiresAt(current + seconds * 1000);
  }, [seconds]);

  const remaining = expiresAt > now ? Math.ceil((expiresAt - now) / 1000) : 0;
  return { remaining, start };
}
