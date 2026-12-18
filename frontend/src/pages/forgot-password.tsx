import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import AuthLayout from '@/components/auth/AuthLayout';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { fieldLabelClass, Input } from '@/components/ui/Field';
import { useAuth } from '@/lib/auth';
import { authUrl, safeNextPath } from '@/lib/authRedirect';

export default function ForgotPasswordPage() {
  const router = useRouter();
  const { requestPasswordReset, loading, configured } = useAuth();
  const next = safeNextPath(router.query.next);
  const isAdminFlow = next === '/admin/login';
  const backHref = isAdminFlow ? '/admin/login' : authUrl('/login', { next });

  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Enter your email address.');
      return;
    }

    setSubmitting(true);
    try {
      await requestPasswordReset(cleanEmail);
      await router.push(
        authUrl('/reset-password', { email: cleanEmail, next, sent: '1' })
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not send the reset code.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return <div className="mx-auto h-64 max-w-md" />;
  }

  return (
    <AuthLayout
      title="Forgot password"
      description="Enter your email and we'll send a one-time code to reset your password."
      headTitle="Forgot password | AffordableComfort"
      configured={configured}
      footer={
        <>
          Remembered it?{' '}
          <Link
            href={backHref}
            className="font-medium text-ink underline underline-offset-2"
          >
            Back to sign in
          </Link>
        </>
      }
    >
      <Card
        as="form"
        onSubmit={(event) => void handleSubmit(event)}
        className="space-y-4 p-5 sm:p-6"
      >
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

        {error && (
          <Alert tone="error" role="alert">
            {error}
          </Alert>
        )}

        <Button type="submit" variant="primary" size="block" disabled={submitting || !configured}>
          {submitting ? 'Sending code…' : 'Send reset code'}
        </Button>
      </Card>
    </AuthLayout>
  );
}
