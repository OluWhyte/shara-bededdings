import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Head from 'next/head';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { fieldLabelClass, Input } from '@/components/ui/Field';
import LinkButton from '@/components/ui/LinkButton';
import PageHeader from '@/components/ui/PageHeader';
import Skeleton from '@/components/ui/Skeleton';
import { type Me, type Profile } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function ProfilePage() {
  const { user, loading: authLoading, configured, authedFetch } = useAuth();

  const [me, setMe] = useState<Me | null>(null);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await authedFetch<Me>('/api/me');
      setMe(data);
      setFullName(data.profile?.full_name ?? '');
      setPhone(data.profile?.phone ?? '');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load your profile.');
    } finally {
      setLoading(false);
    }
  }, [authedFetch]);

  useEffect(() => {
    if (!user) {
      setMe(null);
      setFullName('');
      setPhone('');
      return;
    }
    void load();
  }, [user, load]);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const name = fullName.trim();
    if (!name) {
      setError('Enter your full name.');
      return;
    }

    setSaving(true);
    try {
      await authedFetch<Profile>('/api/me', {
        method: 'PUT',
        body: JSON.stringify({ full_name: name, phone: phone.trim() })
      });
      const fresh = await authedFetch<Me>('/api/me');
      setMe(fresh);
      setFullName(fresh.profile?.full_name ?? name);
      setPhone(fresh.profile?.phone ?? phone.trim());
      setNotice('Profile updated.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  }

  if (authLoading) {
    return <Skeleton className="mx-auto h-64 max-w-xl" />;
  }

  if (!user) {
    return (
      <Card className="mx-auto max-w-md px-4 py-12 text-center sm:px-6 sm:py-16">
        <Head>
          <title>Profile | Shara Beddings</title>
        </Head>
        <h1 className="text-lg font-semibold">Sign in to view your profile</h1>
        <p className="mt-2 text-sm text-subtle">
          Your name and phone number are tied to your account.
        </p>
        <LinkButton href="/login?next=/profile" variant="primary" size="cta" className="mt-5">
          {configured ? 'Sign in' : 'Sign in (Supabase not configured)'}
        </LinkButton>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-xl">
      <Head>
        <title>Profile | Shara Beddings</title>
      </Head>
      <PageHeader
        title="Profile"
        description="Update the name and phone number we use for your orders."
      />

      {error && (
        <Alert tone="error" role="alert" className="mt-4">
          {error}
        </Alert>
      )}
      {notice && (
        <Alert tone="success" role="status" className="mt-4">
          {notice}
        </Alert>
      )}

      {loading && !me ? (
        <Skeleton className="mt-6 h-64" />
      ) : (
        <Card
          as="form"
          onSubmit={(event) => void saveProfile(event)}
          className="mt-6 space-y-4 p-5 sm:p-6"
        >
          <label className={fieldLabelClass}>
            Full name
            <Input
              required
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              autoComplete="name"
              placeholder="Ada Obi"
            />
          </label>
          <label className={fieldLabelClass}>
            Phone (optional)
            <Input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              autoComplete="tel"
              placeholder="+234 800 000 0000"
            />
          </label>
          <div>
            <span className={fieldLabelClass}>Email</span>
            <p className="mt-1 break-words rounded-control border border-line bg-canvas px-3 py-2 text-sm text-muted">
              {user.email}
            </p>
            <p className="mt-1 text-xs text-faint">
              Your email is part of your sign-in account and cannot be changed here.
            </p>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <Button type="submit" variant="primary" size="cta" disabled={saving}>
              {saving ? 'Saving…' : 'Save changes'}
            </Button>
            <LinkButton href="/account" variant="outline" size="cta">
              Back to my account
            </LinkButton>
          </div>
        </Card>
      )}
    </div>
  );
}