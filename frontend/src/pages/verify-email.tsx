import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import AuthLayout from '@/components/auth/AuthLayout';
import OtpInput from '@/components/auth/OtpInput';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { fieldLabelClass, Input } from '@/components/ui/Field';
import Skeleton from '@/components/ui/Skeleton';
import {
  AUTH_OTP_LENGTH,
  AUTH_RESEND_COOLDOWN_SECONDS,
  AuthFlowError,
  useAuth
} from '@/lib/auth';
import { authUrl, safeNextPath } from '@/lib/authRedirect';
import { getSupabase } from '@/lib/supabase';
import { useResendCooldown } from '@/lib/useResendCooldown';

export default function VerifyEmailPage() {
  const router = useRouter();
  const { user, isAdmin, loading, configured, verifySignupOtp, resendSignupOtp } = useAuth();
  const next = safeNextPath(router.query.next);
  const queryEmail = typeof router.query.email === 'string' ? router.query.email.trim() : '';
  const sentFromSignup = router.query.sent === '1';
  const { remaining, start } = useResendCooldown(AUTH_RESEND_COOLDOWN_SECONDS);

  const [manualEmail, setManualEmail] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [codeInvalid, setCodeInvalid] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);

  const email = queryEmail || manualEmail;

  useEffect(() => {
    if (router.isReady && queryEmail && sentFromSignup) start();
  }, [router.isReady, queryEmail, sentFromSignup, start]);

  useEffect(() => {
    if (!loading && user) {
      void router.replace(isAdmin ? '/admin/dashboard' : next);
    }
  }, [loading, user, isAdmin, next, router]);

  async function handleSendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const cleanEmail = manualEmail.trim();
    if (!cleanEmail) {
      setError('Enter your email address.');
      return;
    }
    setResending(true);
    try {
      await resendSignupOtp(cleanEmail);
      setManualEmail(cleanEmail);
      start();
      setNotice('Verification code sent. Check your inbox.');
    } catch (caught) {
      if (caught instanceof AuthFlowError && caught.code === 'rate_limit') start();
      setError(caught instanceof Error ? caught.message : 'Could not send the code.');
    } finally {
      setResending(false);
    }
  }

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setCodeInvalid(false);

    if (!email) {
      setError('Enter the email address you signed up with.');
      return;
    }
    if (code.length !== AUTH_OTP_LENGTH) {
      setCodeInvalid(true);
      setError(`Enter the ${AUTH_OTP_LENGTH}-digit code from your email.`);
      return;
    }

    setSubmitting(true);
    try {
      await verifySignupOtp(email, code);
      const { data } = await getSupabase().auth.getSession();
      const role = (data.session?.user.app_metadata as { role?: string } | undefined)?.role;
      await router.replace(role === 'admin' ? '/admin/dashboard' : next);
    } catch (caught) {
      if (caught instanceof AuthFlowError && caught.code === 'invalid_otp') {
        setCodeInvalid(true);
      }
      setError(caught instanceof Error ? caught.message : 'Could not verify the code.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResend() {
    if (!email || remaining > 0 || resending) return;
    setError(null);
    setNotice(null);
    setCodeInvalid(false);
    setResending(true);
    try {
      await resendSignupOtp(email);
      start();
      setNotice('A new verification code is on its way.');
    } catch (caught) {
      if (caught instanceof AuthFlowError && caught.code === 'rate_limit') start();
      setError(caught instanceof Error ? caught.message : 'Could not resend the code.');
    } finally {
      setResending(false);
    }
  }

  if (loading || user) {
    return <Skeleton className="mx-auto h-64 max-w-md" />;
  }

  return (
    <AuthLayout
      title="Verify your email"
      description="Enter the one-time code we emailed you to finish setting up your account."
      headTitle="Verify your email | AffordableComfort"
      configured={configured}
      footer={
        <>
          Wrong email?{' '}
          <Link
            href={authUrl('/signup', { next })}
            className="font-medium text-ink underline underline-offset-2"
          >
            Start over
          </Link>{' '}
          ·{' '}
          <Link
            href={authUrl('/login', { next })}
            className="font-medium text-ink underline underline-offset-2"
          >
            Sign in
          </Link>
        </>
      }
    >
      {!email ? (
        <Card
          as="form"
          onSubmit={(event) => void handleSendCode(event)}
          className="space-y-4 p-5 sm:p-6"
        >
          <p className="text-sm text-subtle">
            Enter the email address you signed up with and we&apos;ll send a new verification code.
          </p>
          <label className={fieldLabelClass}>
            Email
            <Input
              type="email"
              required
              value={manualEmail}
              onChange={(event) => setManualEmail(event.target.value)}
              autoComplete="email"
              placeholder="you@example.com"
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
          <Button
            type="submit"
            variant="primary"
            size="block"
            disabled={resending || !configured}
          >
            {resending ? 'Sending…' : 'Send verification code'}
          </Button>
        </Card>
      ) : (
        <Card
          as="form"
          onSubmit={(event) => void handleVerify(event)}
          className="space-y-4 p-5 sm:p-6"
        >
          <p className="text-sm text-muted">
            {sentFromSignup ? 'We sent' : 'Enter the'} {AUTH_OTP_LENGTH}-digit verification code{' '}
            {sentFromSignup ? 'to' : 'sent to'}{' '}
            <span className="font-medium break-all text-ink">{email}</span>.
          </p>

          <div>
            <span className={fieldLabelClass}>Verification code</span>
            <div className="mt-1">
              <OtpInput
                value={code}
                onChange={(value) => {
                  setCode(value);
                  if (codeInvalid) setCodeInvalid(false);
                }}
                length={AUTH_OTP_LENGTH}
                disabled={submitting || resending}
                invalid={codeInvalid}
                autoFocus
              />
            </div>
          </div>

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

          <Button
            type="submit"
            variant="primary"
            size="block"
            disabled={submitting || resending || !configured}
          >
            {submitting ? 'Verifying…' : 'Verify email'}
          </Button>

          <div className="text-center text-sm text-subtle">
            Didn&apos;t get the code?{' '}
            {remaining > 0 ? (
              <span className="text-faint">Resend in {remaining}s</span>
            ) : (
              <Button
                variant="link"
                size="inline"
                onClick={() => void handleResend()}
                disabled={resending || !configured}
                className="text-sm"
              >
                {resending ? 'Sending…' : 'Resend code'}
              </Button>
            )}
          </div>
          <p className="text-center text-xs text-faint">
            Check your spam or promotions folder if you don&apos;t see it.
          </p>
        </Card>
      )}
    </AuthLayout>
  );
}
