import { useCallback, useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Alert from '@/components/ui/Alert';
import Badge from '@/components/ui/Badge';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import LinkButton from '@/components/ui/LinkButton';
import PageHeader from '@/components/ui/PageHeader';
import Skeleton from '@/components/ui/Skeleton';
import SummaryRow from '@/components/ui/SummaryRow';
import { formatPrice, toNumber, type Order } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { orderStatusTone, paymentStatusTone } from '@/lib/status';

function addressLines(address: Record<string, unknown> | null): string[] {
  if (!address) return [];
  const keys = ['full_name', 'line1', 'line2', 'city', 'region', 'postal_code', 'country'];
  const lines = keys
    .map((key) => {
      const value = address[key];
      return typeof value === 'string' ? value.trim() : '';
    })
    .filter(Boolean);
  const phone = typeof address.phone === 'string' ? address.phone.trim() : '';
  if (phone) lines.push(phone);
  return lines;
}

export default function OrdersPage() {
  const router = useRouter();
  const placedId = typeof router.query.placed === 'string' ? router.query.placed : null;
  const { user, loading: authLoading, configured, authedFetch } = useAuth();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setOrders(await authedFetch<Order[]>('/api/orders'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load your orders.');
    } finally {
      setLoading(false);
    }
  }, [authedFetch]);

  useEffect(() => {
    if (!user) {
      setOrders([]);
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
          <title>Track your orders | Shara Beddings</title>
        </Head>
        <h1 className="text-lg font-semibold">Sign in to track your orders</h1>
        <p className="mt-2 text-sm text-subtle">
          Orders are tied to your account, so nothing is stored on this device.
        </p>
        <LinkButton href="/login?next=/orders" variant="primary" size="cta" className="mt-5">
          {configured ? 'Sign in' : 'Sign in (Supabase not configured)'}
        </LinkButton>
      </Card>
    );
  }

  if (loading && orders.length === 0) {
    return <Skeleton className="mx-auto h-64 max-w-3xl" />;
  }

  return (
    <div className="mx-auto max-w-3xl">
      <Head>
        <title>Track your orders | Shara Beddings</title>
      </Head>
      <PageHeader
        title="Track your orders"
        description="Follow the status of every order you have placed with Shara Beddings."
      />

      {error && (
        <Alert tone="error" role="alert" className="mt-4">
          {error}
        </Alert>
      )}

      {orders.length === 0 ? (
        <EmptyState className="mt-6 px-4 py-12 sm:px-6 sm:py-16">
          <p className="text-muted">You have not placed an order yet.</p>
          <Link href="/" className="mt-4 inline-block text-sm font-medium text-ink underline">
            Browse the catalogue
          </Link>
        </EmptyState>
      ) : (
        <ul className="mt-6 space-y-6">
          {orders.map((order) => {
            const lines = addressLines(order.shipping_address);
            const shipping = toNumber(order.shipping);
            return (
              <Card
                as="li"
                key={order.id}
                tone={placedId === order.id ? 'success' : 'light'}
                className="p-5"
              >
                {placedId === order.id && (
                  <Alert tone="success" role="status" className="mb-3">
                    Order placed — thank you! We will confirm payment and delivery by email or
                    phone.
                  </Alert>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">Order {order.id.slice(0, 8)}</p>
                    <p className="text-xs text-faint">
                      {new Date(order.created_at).toLocaleDateString(undefined, {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric'
                      })}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Badge tone={orderStatusTone(order.status)}>{order.status}</Badge>
                    <Badge tone={paymentStatusTone(order.payment_status)}>
                      payment: {order.payment_status}
                    </Badge>
                  </div>
                </div>

                <ul className="mt-4 divide-y divide-line text-sm">
                  {(order.order_items ?? []).map((item) => (
                    <li key={item.id} className="flex justify-between gap-4 py-2">
                      <span className="min-w-0 break-words text-muted">
                        {item.products?.slug ? (
                          <Link href={`/product/${item.products.slug}`} className="hover:underline">
                            {item.products.name}
                          </Link>
                        ) : (
                          item.products?.name ?? 'Product no longer available'
                        )}{' '}
                        × {item.quantity}
                      </span>
                      <span className="shrink-0">
                        {formatPrice(toNumber(item.price) * item.quantity)}
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
                  <SummaryRow label="Subtotal">{formatPrice(order.subtotal)}</SummaryRow>
                  <SummaryRow label="Shipping">
                    {shipping === 0 ? 'Free' : formatPrice(shipping)}
                  </SummaryRow>
                  <SummaryRow label="Tax">{formatPrice(order.tax)}</SummaryRow>
                  <SummaryRow
                    label="Total"
                    emphasis
                    className="border-t border-line pt-1 font-semibold"
                  >
                    {formatPrice(order.total)}
                  </SummaryRow>
                </div>

                {lines.length > 0 && (
                  <div className="mt-3 text-sm text-subtle">
                    <p className="font-medium text-muted">Delivering to</p>
                    <p className="break-words">{lines.join(', ')}</p>
                  </div>
                )}
                {order.notes && (
                  <p className="mt-2 break-words text-sm text-subtle">Notes: {order.notes}</p>
                )}
              </Card>
            );
          })}
        </ul>
      )}
    </div>
  );
}
