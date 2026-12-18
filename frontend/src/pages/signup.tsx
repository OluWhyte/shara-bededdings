import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import AuthLayout from '@/components/auth/AuthLayout';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { fieldLabelClass, Input, PasswordInput } from '@/components/ui/Field';
import Skeleton from '@/components/ui/Skeleton';
import { AuthFlowError, useAuth } from '@/lib/auth';
import { authUrl, safeNextPath, welcomeDestination } from '@/lib/authRedirect';

export default function SignupPage() {
  const router = useRouter();
  const { signUp, user, isAdmin, loading, configured } = useAuth();
  const next = safeNextPath(router.query.next);

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [existingAccount, setExistingAccount] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // True while this form is creating the account. On the instant-session path
  // the session arrives before the redirect below runs, and the "already
  // signed in" effect would otherwise send the new customer to `next` without
  // the welcome flag.
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!loading && user && !submittingRef.current) {
      void router.replace(isAdmin ? '/admin/dashboard' : next);
    }
  }, [loading, user, isAdmin, next, router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setExistingAccount(false);

    const cleanFirstName = firstName.trim();
    const cleanLastName = lastName.trim();
    const cleanEmail = email.trim();
    if (!cleanFirstName) {
      setError('Enter your first name.');
      return;
    }
    if (!cleanLastName) {
      setError('Enter your surname.');
      return;
    }
    if (!cleanEmail) {
      setError('Enter your email address.');
      return;
    }
    if (password.length < 6) {
      setError('Use a password of at least 6 characters.');
      return;
    }

    setSubmitting(true);
    submittingRef.current = true;
    try {
      const result = await signUp(cleanEmail, password, cleanFirstName, cleanLastName);
      if (result.existingAccount) {
        submittingRef.current = false;
        setExistingAccount(true);
        setPassword('');
        return;
      }
      if (result.needsConfirmation) {
        await router.push(
          authUrl('/verify-email', {
            email: cleanEmail,
            next: welcomeDestination(next),
            sent: '1'
          })
        );
        return;
      }
      await router.replace(welcomeDestination(next));
    } catch (caught) {
      submittingRef.current = false;
      if (caught instanceof AuthFlowError && caught.code === 'user_exists') {
        setExistingAccount(true);
      } else {
        setError(caught instanceof Error ? caught.message : 'Something went wrong.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loading || user) {
    return <Skeleton className="mx-auto h-64 max-w-md" />;
  }

  return (
    <AuthLayout
      title="Create an account"
      description="We'll email you a one-time code to verify your address and finish signing up."
      headTitle="Create an account | AffordableComfort"
      configured={configured}
      footer={
        <>
          Already registered?{' '}
          <Link
            href={authUrl('/login', { next })}
            className="font-medium text-ink underline underline-offset-2"
          >
            Sign in
          </Link>
        </>
      }
    >
      <Card
        as="form"
        onSubmit={(event) => void handleSubmit(event)}
        className="space-y-4 p-5 sm:p-6"
      >
        {existingAccount && (
          <Alert tone="warning" role="status">
            That email already has an account.{' '}
            <Link
              href={authUrl('/login', { next })}
              className="font-medium underline underline-offset-2"
            >
              Sign in
            </Link>{' '}
            or{' '}
            <Link
              href={authUrl('/forgot-password', { next })}
              className="font-medium underline underline-offset-2"
            >
              reset your password
            </Link>
            .
          </Alert>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className={fieldLabelClass}>
            First name
            <Input
              type="text"
              required
              value={firstName}
              onChange={(event) => setFirstName(event.target.value)}
              autoComplete="given-name"
              placeholder="Ada"
            />
          </label>
          <label className={fieldLabelClass}>
            Surname
            <Input
              type="text"
              required
              value={lastName}
              onChange={(event) => setLastName(event.target.value)}
              autoComplete="family-name"
              placeholder="Obi"
            />
          </label>
        </div>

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
          <label htmlFor="signup-password" className={fieldLabelClass}>
            Password
          </label>
          <PasswordInput
            id="signup-password"
            required
            minLength={6}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            placeholder="At least 6 characters"
          />
        </div>

        {error && (
          <Alert tone="error" role="alert">
            {error}
          </Alert>
        )}

        <Button type="submit" variant="primary" size="block" disabled={submitting || !configured}>
          {submitting ? 'Creating account…' : 'Create account'}
        </Button>
      </Card>
    </AuthLayout>
  );
}
