import { useState, type FormEvent } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { fieldLabelClass, Input } from '@/components/ui/Field';
import PageHeader from '@/components/ui/PageHeader';
import Skeleton from '@/components/ui/Skeleton';
import { supabaseConfigError } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';

type Mode = 'signin' | 'signup';

export default function LoginPage() {
  const router = useRouter();
  const { signIn, signUp, user, loading, configured } = useAuth();
  // Only in-app paths are accepted for the post-login redirect. An absolute URL
  // or protocol-relative path like "//evil.example" would make this page an
  // open redirect, so anything that is not a single-slash path becomes "/".
  const rawNext = typeof router.query.next === 'string' ? router.query.next : '/';
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/';

  const [mode, setMode] = useState<Mode>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      if (mode === 'signin') {
        await signIn(email.trim(), password);
        await router.push(next);
        return;
      }

      const { needsConfirmation } = await signUp(email.trim(), password, fullName.trim() || undefined);
      if (needsConfirmation) {
        setNotice(
          'Account created. Check your inbox for the confirmation link, then sign in here.'
        );
        setMode('signin');
        setPassword('');
      } else {
        await router.push(next);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return <Skeleton className="mx-auto h-64 max-w-md" />;
  }

  if (user) {
    return (
      <Card className="mx-auto max-w-md p-5 text-center sm:p-6">
        <p className="text-muted">You are already signed in.</p>
        <div className="mt-4 flex flex-col items-center gap-2">
          <Link href={next} className="text-sm font-medium text-ink underline">
            Continue
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-md">
      <Head>
        <title>
          {mode === 'signin' ? 'Sign in' : 'Create an account'} | Shara Beddings
        </title>
      </Head>
      <PageHeader
        title={mode === 'signin' ? 'Sign in' : 'Create an account'}
        description="Your cart and orders are tied to your account, so you need one to buy."
      />

      {!configured && (
        <Alert tone="warning" className="mt-4">
          {supabaseConfigError}
        </Alert>
      )}

      <Card
        as="form"
        onSubmit={(event) => void handleSubmit(event)}
        className="mt-6 space-y-4 p-5 sm:p-6"
      >
        {mode === 'signup' && (
          <label className={fieldLabelClass}>
            Full name
            <Input
              type="text"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              autoComplete="name"
              placeholder="Ada Obi"
            />
          </label>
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

        <label className={fieldLabelClass}>
          Password
          <Input
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            placeholder="At least 6 characters"
          />
        </label>

        {error && (
          <Alert tone="error" role="alert">
            {error}
          </Alert>
        )}
        {notice && (
          <Alert tone="success" role="status">
            {notice}
          </Alert>
        )}

        <Button type="submit" variant="primary" size="block" disabled={submitting || !configured}>
          {submitting
            ? 'Working…'
            : mode === 'signin'
              ? 'Sign in'
              : 'Create account'}
        </Button>
      </Card>

      <p className="mt-4 text-center text-sm text-subtle">
        {mode === 'signin' ? 'No account yet?' : 'Already registered?'}{' '}
        <Button
          variant="link"
          size="inline"
          onClick={() => {
            setMode(mode === 'signin' ? 'signup' : 'signin');
            setError(null);
            setNotice(null);
          }}
        >
          {mode === 'signin' ? 'Create one' : 'Sign in'}
        </Button>
      </p>
    </div>
  );
}
