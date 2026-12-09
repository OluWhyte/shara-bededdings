import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { supabaseConfigError } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';

type Mode = 'signin' | 'signup';

export default function LoginPage() {
  const router = useRouter();
  const { signIn, signUp, user, loading, configured } = useAuth();
  const next = typeof router.query.next === 'string' ? router.query.next : '/';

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
    return <div className="mx-auto h-64 max-w-md animate-pulse rounded-xl bg-white" />;
  }

  if (user) {
    return (
      <div className="mx-auto max-w-md rounded-xl border border-stone-200 bg-white p-6 text-center">
        <p className="text-stone-600">
          You are signed in as <span className="font-medium">{user.email}</span>.
        </p>
        <Link href={next} className="mt-4 inline-block text-sm font-medium underline">
          Continue
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md">
      <h1 className="text-2xl font-semibold tracking-tight">
        {mode === 'signin' ? 'Sign in' : 'Create an account'}
      </h1>
      <p className="mt-1 text-sm text-stone-500">
        Your cart and orders are tied to your account, so you need one to buy.
      </p>

      {!configured && (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {supabaseConfigError}
        </div>
      )}

      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="mt-6 space-y-4 rounded-xl border border-stone-200 bg-white p-6"
      >
        {mode === 'signup' && (
          <label className="block text-sm">
            <span className="font-medium text-stone-700">Full name</span>
            <input
              type="text"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              autoComplete="name"
              className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 outline-none focus:border-stone-900"
              placeholder="Ada Obi"
            />
          </label>
        )}

        <label className="block text-sm">
          <span className="font-medium text-stone-700">Email</span>
          <input
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 outline-none focus:border-stone-900"
            placeholder="you@example.com"
          />
        </label>

        <label className="block text-sm">
          <span className="font-medium text-stone-700">Password</span>
          <input
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 outline-none focus:border-stone-900"
            placeholder="At least 6 characters"
          />
        </label>

        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800" role="status">
            {notice}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting || !configured}
          className="w-full rounded-lg bg-stone-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting
            ? 'Working…'
            : mode === 'signin'
              ? 'Sign in'
              : 'Create account'}
        </button>
      </form>

      <p className="mt-4 text-center text-sm text-stone-500">
        {mode === 'signin' ? 'No account yet?' : 'Already registered?'}{' '}
        <button
          type="button"
          onClick={() => {
            setMode(mode === 'signin' ? 'signup' : 'signin');
            setError(null);
            setNotice(null);
          }}
          className="font-medium text-stone-900 underline"
        >
          {mode === 'signin' ? 'Create one' : 'Sign in'}
        </button>
      </p>
    </div>
  );
}
