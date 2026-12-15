import { useCallback, useEffect, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import LinkButton from '@/components/ui/LinkButton';
import PageHeader from '@/components/ui/PageHeader';
import Skeleton from '@/components/ui/Skeleton';
import { type Me } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function AccountPage() {
  const router = useRouter();
  const { user, loading: authLoading, configured, signOut, authedFetch } = useAuth();

  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setMe(await authedFetch<Me>('/api/me'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load your account.');
    } finally {
      setLoading(false);
    }
  }, [authedFetch]);

  useEffect(() => {
    if (!user) {
      setMe(null);
      return;
    }
    void load();
  }, [user, load]);

  if (authLoading) {
    return <Skeleton className="mx-auto h-64 max-w-3xl" />;
  }

  if (!user) {
    return (
      <Card className="mx-auto max-w-md px-4 py-12 text-center sm:px-6 sm:py-16">
        <Head>
          <title>My account | Shara Beddings</title>
        </Head>
        <h1 className="text-lg font-semibold">Sign in to view your account</h1>
        <p className="mt-2 text-sm text-subtle">
          Your profile, cart and orders are tied to your account.
        </p>
        <LinkButton href="/login?next=/account" variant="primary" size="cta" className="mt-5">
          {configured ? 'Sign in' : 'Sign in (Supabase not configured)'}
        </LinkButton>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      <Head>
        <title>My account | Shara Beddings</title>
      </Head>
      <PageHeader
        title="My account"
        description="Your details, orders and cart in one place."
      />

      {error && (
        <Alert tone="error" role="alert" className="mt-4">
          {error}
        </Alert>
      )}

      {loading && !me ? (
        <Skeleton className="mt-6 h-40" />
      ) : (
        <Card className="mt-6 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-faint">
                Signed in as
              </p>
              <p className="mt-1 break-words text-lg font-semibold">
                {me?.profile?.full_name || 'Customer'}
              </p>
              <p className="break-words text-sm text-subtle">{user.email}</p>
              {me?.profile?.phone && (
                <p className="mt-1 break-words text-sm text-subtle">{me.profile.phone}</p>
              )}
            </div>
            <LinkButton href="/profile" variant="outline">
              Edit profile
            </LinkButton>
          </div>
        </Card>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Card className="flex flex-col p-5">
          <h2 className="font-semibold">Cart</h2>
          <p className="mt-1 flex-1 text-sm text-subtle">
            Review the items you have saved for later.
          </p>
          <LinkButton href="/cart" variant="outline" className="mt-4 self-start">
            Open cart
          </LinkButton>
        </Card>
        <Card className="flex flex-col p-5">
          <h2 className="font-semibold">Track your orders</h2>
          <p className="mt-1 flex-1 text-sm text-subtle">
            See order status and what you have bought.
          </p>
          <LinkButton href="/orders" variant="outline" className="mt-4 self-start">
            Track orders
          </LinkButton>
        </Card>
      </div>

      <Card className="mt-4 p-5 sm:p-6">
        <h2 className="font-semibold">Sign out</h2>
        <p className="mt-1 text-sm text-subtle">
          Sign out of this device when you are done shopping.
        </p>
        <Button
          variant="outline"
          className="mt-4"
          onClick={() => {
            void signOut().then(() => router.push('/'));
          }}
        >
          Sign out
        </Button>
      </Card>
    </div>
  );
}