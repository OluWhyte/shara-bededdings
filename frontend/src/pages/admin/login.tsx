import { useEffect, useState, type FormEvent } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { supabaseConfigError, getSupabase } from '@/lib/supabase';
import { AuthFlowError, useAuth } from '@/lib/auth';
import { authUrl } from '@/lib/authRedirect';
import Alert from '@/components/ui/Alert';
import BrandLogo from '@/components/BrandLogo';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import Skeleton from '@/components/ui/Skeleton';
import { Input } from '@/components/ui/Field';

export default function AdminLoginPage() {
  const router = useRouter();
  const { signIn, signOut, user, isAdmin, loading, configured } = useAuth();
  const resetComplete = router.query.reset === '1';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resetDismissed, setResetDismissed] = useState(false);

  // An admin who is already signed in has no reason to see the form again.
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
      // The form accepts any Supabase account, so the role is checked right
      // after signing in. A customer session is discarded immediately.
      const { data } = await getSupabase().auth.getSession();
      const role = (data.session?.user.app_metadata as { role?: string } | undefined)?.role;
      if (role !== 'admin') {
        await signOut();
        setPassword('');
        setError('That account does not have administrator access. Customers sign in at /login.');
        return;
      }
      await router.replace('/admin/dashboard');
    } catch (caught) {
      if (caught instanceof AuthFlowError && caught.code === 'email_not_confirmed') {
        setUnverifiedEmail(cleanEmail);
      }
      setError(caught instanceof Error ? caught.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-shell via-ink to-shell px-4 py-10 text-sand-100">
      <Head>
        <title>Admin sign-in · AffordableComfort</title>
      </Head>

      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-4 w-fit rounded-card bg-white px-5 py-3 shadow-lg">
            <BrandLogo className="h-14 w-auto" />
          </div>
          <p className="inline-block rounded-chip bg-accent px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-shell">
            Administrator access
          </p>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight">Admin sign-in</h1>
        </div>
        {loading ? (
          <Skeleton tone="dark" className="h-64" />
        ) : user && !isAdmin ? (
          <Card tone="dark" className="p-5 text-center sm:p-6">
            <p className="text-sm text-sand-300">
              You are signed in with a customer account.
            </p>
            <p className="mt-2 text-sm text-faint">
              Sign out, then use an administrator account to continue.
            </p>
            <Button
              variant="accent"
              size="block"
              className="mt-5 font-medium"
              onClick={() => {
                void signOut();
              }}
            >
              Sign out
            </Button>
            <Link
              href="/"
              className="mt-4 inline-block text-sm text-faint underline hover:text-white"
            >
              Back to the storefront
            </Link>
          </Card>
        ) : (
          <>
            {!configured && (
              <Alert tone="warning" theme="dark" className="mb-4">
                {supabaseConfigError}
              </Alert>
            )}
            <Card
              as="form"
              tone="dark"
              onSubmit={(event) => void handleSubmit(event)}
              className="space-y-4 p-5 shadow-2xl sm:p-6"
            >
              {resetComplete && !resetDismissed && (
                <Alert
                  tone="success"
                  theme="dark"
                  role="status"
                  onDismiss={() => setResetDismissed(true)}
                >
                  Password updated. Sign in with your new password.
                </Alert>
              )}

              <label className="block text-sm">
                <span className="font-medium text-sand-300">Admin email</span>
                <Input
                  tone="dark"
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
                  <label htmlFor="admin-password" className="block text-sm">
                    <span className="font-medium text-sand-300">Password</span>
                  </label>
                  <Link
                    href={authUrl('/forgot-password', { next: '/admin/login' })}
                    className="text-xs text-faint underline hover:text-sand-300"
                  >
                    Forgot password?
                  </Link>
                </div>
                <Input
                  id="admin-password"
                  tone="dark"
                  type="password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  placeholder="••••••••"
                />
              </div>

              {error && (
                <Alert
                  tone="error"
                  theme="dark"
                  role="alert"
                  onDismiss={() => {
                    setError(null);
                    setUnverifiedEmail(null);
                  }}
                >
                  {error}
                  {unverifiedEmail && (
                    <>
                      {' '}
                      <Link
                        href={authUrl('/verify-email', {
                          email: unverifiedEmail,
                          next: '/admin/login'
                        })}
                        className="underline"
                      >
                        Verify your email
                      </Link>
                    </>
                  )}
                </Alert>
              )}

              <Button
                type="submit"
                variant="accent"
                size="block"
                disabled={submitting || !configured}
                className="font-semibold"
              >
                {submitting ? 'Checking access…' : 'Sign in to admin'}
              </Button>
            </Card>
          </>
        )}

        <div className="mt-6 flex flex-wrap justify-between gap-2 text-xs text-subtle">
          <Link href="/" className="hover:text-sand-300 hover:underline">
            ← Back to storefront
          </Link>
          <Link href="/login" className="hover:text-sand-300 hover:underline">
            Customer sign-in
          </Link>
        </div>
      </div>
    </div>
  );
}
