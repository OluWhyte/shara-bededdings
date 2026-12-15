import { useEffect } from 'react';
import { useRouter } from 'next/router';
import { useAuth } from '@/lib/auth';

/**
 * `/admin` itself renders nothing: administrators land on the dashboard and
 * everyone else is sent to the dedicated admin sign-in page.
 */
export default function AdminIndexPage() {
  const router = useRouter();
  const { user, isAdmin, loading } = useAuth();

  useEffect(() => {
    if (loading) return;
    void router.replace(user && isAdmin ? '/admin/dashboard' : '/admin/login');
  }, [loading, user, isAdmin, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-shell text-sm text-faint">
      Redirecting…
    </div>
  );
}
