import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import AuthLayout from '@/components/auth/AuthLayout';
import OtpInput from '@/components/auth/OtpInput';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { fieldLabelClass, Input } from '@/components/ui/Field';
import {
  AUTH_OTP_LENGTH,
  AUTH_RESEND_COOLDOWN_SECONDS,
  AuthFlowError,
  useAuth
} from '@/lib/auth';
import { authUrl, safeNextPath } from '@/lib/authRedirect';
import { useResendCooldown } from '@/lib/useResendCooldown';

export default function ResetPasswordPage() {
  const router = useRouter();
  const { requestPasswordReset, verifyRecoveryOtp, updatePassword, signOut, configured } =
    useAuth();
  const next = safeNextPath(router.query.next);
  const isAdminFlow = next === '/admin/login';
  const queryEmail = typeof router.query.email === 'string' ? router.query.email.trim() : '';
  const sentFromRequest = router.query.sent === '1';
  const { remaining, start } = useResendCooldown(AUTH_RESEND_COOLDOWN_SECONDS);

  const [manualEmail, setManualEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [codeInvalid, setCodeInvalid] = useState(false);
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);

  const email = queryEmail || manualEmail;
  const backHref = isAdminFlow ? '/admin/login' : authUrl('/login', { next });

  useEffect(() => {
    if (router.isReady && queryEmail && sentFromRequest) start();
  }, [router.isReady, queryEmail, sentFromRequest, start]);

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
      await requestPasswordReset(cleanEmail);
      setManualEmail(cleanEmail);
      start();
      setNotice('Reset code sent. Enter it below with your new password.');
    } catch (caught) {
      if (caught instanceof AuthFlowError && caught.code === 'rate_limit') start();
      setError(caught instanceof Error ? caught.message : 'Could not send the reset code.');
    } finally {
      setResending(false);
    }
  }

  async function handleResend() {
    if (!email || remaining > 0 || resending) return;
    setError(null);
    setNotice(null);
    setCodeInvalid(false);
    setResending(true);
    try {
      await requestPasswordReset(email);
      start();
      setNotice('A new reset code is on its way.');
    } catch (caught) {
      if (caught instanceof AuthFlowError && caught.code === 'rate_limit') start();
      setError(caught instanceof Error ? caught.message : 'Could not resend the reset code.');
    } finally {
      setResending(false);
    }
  }

  async function handleReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setCodeInvalid(false);

    if (!email) {
      setError('Enter your email address.');
      return;
    }
    if (!recoveryReady && code.length !== AUTH_OTP_LENGTH) {
      setCodeInvalid(true);
      setError(`Enter the ${AUTH_OTP_LENGTH}-digit code from your email.`);
      return;
    }
    if (password.length < 6) {
      setError('Use a password of at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Those passwords do not match.');
      return;
    }

    setSubmitting(true);
    let verified = recoveryReady;
    try {
      if (!verified) {
        await verifyRecoveryOtp(email, code);
        verified = true;
        setRecoveryReady(true);
      }
      await updatePassword(password);

      // End the recovery session so the user signs in with the new password.
      try {
        await signOut();
      } catch {
        /* the password is already changed; a stale local session is harmless */
      }

      const destination = isAdminFlow
        ? authUrl('/admin/login', { reset: '1' })
        : authUrl('/login', { reset: '1', next });
      await router.replace(destination);
    } catch (caught) {
      if (verified) {
        setNotice('Code verified. Fix the password and try again.');
      } else if (caught instanceof AuthFlowError && caught.code === 'invalid_otp') {
        setCodeInvalid(true);
      }
      setError(caught instanceof Error ? caught.message : 'Could not reset your password.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Reset password"
      description="Enter the code from your email and choose a new password."
      headTitle="Reset password | AffordableComfort"
      configured={configured}
      footer={
        <>
          Remembered it?{' '}
          <Link href={backHref} className="font-medium text-ink underline underline-offset-2">
            Back to sign in
          </Link>
          {queryEmail && (
            <>
              {' '}
              ·{' '}
              <Link
                href={authUrl('/forgot-password', { next })}
                className="font-medium text-ink underline underline-offset-2"
              >
                Use a different email
              </Link>
            </>
          )}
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
            Enter your email address and we&apos;ll send a reset code.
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
            {resending ? 'Sending…' : 'Send reset code'}
          </Button>
        </Card>
      ) : (
        <Card
          as="form"
          onSubmit={(event) => void handleReset(event)}
          className="space-y-4 p-5 sm:p-6"
        >
          <p className="text-sm text-muted">
            {sentFromRequest ? 'We sent' : 'Enter the'} {AUTH_OTP_LENGTH}-digit reset code{' '}
            {sentFromRequest ? 'to' : 'sent to'}{' '}
            <span className="font-medium break-all text-ink">{email}</span>.
          </p>

          <div>
            <span className={fieldLabelClass}>Reset code</span>
            <div className="mt-1">
              <OtpInput
                value={code}
                onChange={(value) => {
                  setCode(value);
                  if (codeInvalid) setCodeInvalid(false);
                }}
                length={AUTH_OTP_LENGTH}
                disabled={recoveryReady || submitting || resending}
                invalid={codeInvalid}
                autoFocus
              />
            </div>
            {recoveryReady && <p className="mt-1 text-xs text-success-800">Code verified.</p>}
          </div>

          <label className={fieldLabelClass}>
            New password
            <Input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              placeholder="At least 6 characters"
            />
          </label>

          <label className={fieldLabelClass}>
            Confirm new password
            <Input
              type="password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              autoComplete="new-password"
              placeholder="Type it again"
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
            disabled={submitting || resending || !configured}
          >
            {submitting ? 'Resetting password…' : 'Reset password'}
          </Button>

          {!recoveryReady && (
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
          )}
        </Card>
      )}
    </AuthLayout>
  );
}
