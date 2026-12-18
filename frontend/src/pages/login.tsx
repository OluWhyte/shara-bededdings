import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import AuthLayout from '@/components/auth/AuthLayout';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { fieldLabelClass, Input } from '@/components/ui/Field';
import Skeleton from '@/components/ui/Skeleton';
import { AuthFlowError, useAuth } from '@/lib/auth';
import { authUrl, safeNextPath } from '@/lib/authRedirect';
import { getSupabase } from '@/lib/supabase';

export default function LoginPage() {
  const router = useRouter();
  const { signIn, user, isAdmin, loading, configured } = useAuth();
  const next = safeNextPath(router.query.next);
  const resetComplete = router.query.reset === '1';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!loading && user && isAdmin) void router.replace('/admin/dashboard');
  }, [loading, user, isAdmin, router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setUnverifiedEmail(null);
    setSubmitting(true);
    const cleanEmail = email.trim();
    try {
      await signIn(cleanEmail, password);

      // Admins are sent to the admin panel; customers go to their intended page.
      const { data } = await getSupabase().auth.getSession();
      const role = (data.session?.user.app_metadata as { role?: string } | undefined)?.role;
      await router.replace(role === 'admin' ? '/admin/dashboard' : next);
    } catch (caught) {
      if (caught instanceof AuthFlowError && caught.code === 'email_not_confirmed') {
        setUnverifiedEmail(cleanEmail);
      }
      setError(caught instanceof Error ? caught.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return <Skeleton className="mx-auto h-64 max-w-md" />;
  }

  if (user) {
    if (isAdmin) return <Skeleton className="mx-auto h-64 max-w-md" />;
    return (
      <Card className="mx-auto max-w-md p-5 text-center sm:p-6">
        <p className="text-muted">
          You are already signed in{user.email ? ` as ${user.email}` : ''}.
        </p>
        <div className="mt-4 flex flex-col items-center gap-2">
          <Link href={next} className="text-sm font-medium text-ink underline">
            Continue
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <AuthLayout
      title="Sign in"
      description="Access your cart, orders and saved details."
      headTitle="Sign in | AffordableComfort"
      configured={configured}
      footer={
        <>
          No account yet?{' '}
          <Link
            href={authUrl('/signup', { next })}
            className="font-medium text-ink underline underline-offset-2"
          >
            Create one
          </Link>
        </>
      }
    >
      <Card
        as="form"
        onSubmit={(event) => void handleSubmit(event)}
        className="space-y-4 p-5 sm:p-6"
      >
        {resetComplete && (
          <Alert tone="success" role="status">
            Password updated. Sign in with your new password.
          </Alert>
        )}

        <label className={fieldLabelClass}>
          Email
          <Input
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            placeholder="you@example.com"
          />
        </label>

        <div>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="login-password" className={fieldLabelClass}>
              Password
            </label>
            <Link
              href={authUrl('/forgot-password', { next })}
              className="text-xs font-medium text-ink underline underline-offset-2"
            >
              Forgot password?
            </Link>
          </div>
          <Input
            id="login-password"
            type="password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            placeholder="At least 6 characters"
          />
        </div>

        {error && (
          <Alert tone="error" role="alert">
            {error}
            {unverifiedEmail && (
              <>
                {' '}
                <Link
                  href={authUrl('/verify-email', { email: unverifiedEmail, next })}
                  className="font-medium underline underline-offset-2"
                >
                  Verify your email
                </Link>
              </>
            )}
          </Alert>
        )}

        <Button type="submit" variant="primary" size="block" disabled={submitting || !configured}>
          {submitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </Card>
    </AuthLayout>
  );
}

