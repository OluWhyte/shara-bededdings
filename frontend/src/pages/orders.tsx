import { useCallback, useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import Card from '@/components/ui/Card';
import LinkButton from '@/components/ui/LinkButton';
import Skeleton from '@/components/ui/Skeleton';
import { ApiError, formatPrice, toNumber, type Order } from '@/lib/api';
import { useAuth } from '@/lib/auth';

type TabId = 'ongoing' | 'delivered' | 'cancelled' | 'returned';

const TABS: { id: TabId; label: string }[] = [
  { id: 'ongoing',   label: 'Ongoing' },
  { id: 'delivered', label: 'Delivered' },
  { id: 'cancelled', label: 'Cancelled' },
  { id: 'returned',  label: 'Returned' },
];

function statusToTab(status: Order['status']): TabId {
  if (status === 'delivered') return 'delivered';
  if (status === 'cancelled') return 'cancelled';
  return 'ongoing';
}

function StatusBadge({ status }: { status: Order['status'] }) {
  const styles: Record<Order['status'], string> = {
    pending:    'bg-sand-100 text-sand-700',
    processing: 'bg-blue-50 text-blue-700',
    shipped:    'bg-purple-50 text-purple-700',
    delivered:  'bg-success-50 text-success-700',
    cancelled:  'bg-danger-50 text-danger-700',
  };
  const labels: Record<Order['status'], string> = {
    pending:    'Pending',
    processing: 'Processing',
    shipped:    'Shipped',
    delivered:  'Delivered',
    cancelled:  'Cancelled',
  };
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${styles[status]}`}>
      {labels[status]}
    </span>
  );
}

export default function OrdersPage() {
  const { user, loading: authLoading, configured, authedFetch } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('ongoing');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await authedFetch<Order[]>('/api/orders');
      setOrders(data);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) return;
      setError(caught instanceof Error ? caught.message : 'Could not load orders.');
    } finally {
      setLoading(false);
    }
  }, [authedFetch]);

  useEffect(() => {
    if (user) void load();
    else { setOrders([]); setLoading(false); }
  }, [user, load]);

  if (authLoading) return <Skeleton className="mx-auto h-64 max-w-3xl" />;

  if (!user) {
    return (
      <Card className="mx-auto max-w-md px-4 py-12 text-center sm:px-6 sm:py-16">
        <Head><title>Your orders | AffordableComfort</title></Head>
        <h1 className="text-lg font-semibold">Sign in to see your orders</h1>
        <p className="mt-2 text-sm text-subtle">Your order history is tied to your account.</p>
        <LinkButton href="/login?next=/orders" variant="primary" size="cta" className="mt-5">
          {configured ? 'Sign in' : 'Sign in (Supabase not configured)'}
        </LinkButton>
      </Card>
    );
  }

  const visibleOrders = orders.filter((o) =>
    activeTab === 'returned' ? false : statusToTab(o.status) === activeTab
  );

  return (
    <>
      <Head><title>Your orders | AffordableComfort</title></Head>

      <div className="mx-auto max-w-3xl">
        {/* Header */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold text-ink">Your orders</h1>
          <Link href="/account" className="text-sm font-medium text-muted hover:text-ink hover:underline">
            ← Back to account
          </Link>
        </div>

        {/* Tabs */}
        <div className="mb-6 flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 border-b-2 px-4 pb-3 pt-1 text-sm font-medium transition-colors ${
                activeTab === tab.id
                  ? 'border-[#5a1a2a] text-[#5a1a2a]'
                  : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Error */}
        {error && (
          <Card className="mb-4 p-4 text-sm text-danger-600">{error}</Card>
        )}

        {/* Loading */}
        {loading && (
          <div className="space-y-4">
            {[0, 1, 2].map((k) => <Skeleton key={k} className="h-28" />)}
          </div>
        )}

        {/* Empty */}
        {!loading && !error && visibleOrders.length === 0 && (
          <div className="flex flex-col items-center py-16 text-center">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className="mb-4 h-12 w-12 text-faint" aria-hidden>
              <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" />
              <line x1="3" y1="6" x2="21" y2="6" />
              <path d="M16 10a4 4 0 0 1-8 0" />
            </svg>
            <p className="font-medium text-label">
              {activeTab === 'returned' ? 'No returned orders' : `No ${activeTab} orders`}
            </p>
            <p className="mt-1 text-sm text-subtle">
              {activeTab === 'ongoing' ? 'Your active orders will appear here.' : 'Nothing here yet.'}
            </p>
            {activeTab === 'ongoing' && (
              <LinkButton href="/" variant="primary" size="cta" className="mt-5">
                Start shopping
              </LinkButton>
            )}
          </div>
        )}

        {/* Order list */}
        {!loading && !error && visibleOrders.length > 0 && (
          <div className="space-y-4">
            {visibleOrders.map((order) => (
              <Card key={order.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-xs text-faint">
                      Order #{order.id.slice(0, 8).toUpperCase()} ·{' '}
                      {new Date(order.created_at).toLocaleDateString('en-NG', {
                        day: 'numeric', month: 'short', year: 'numeric',
                      })}
                    </p>
                    <p className="mt-1 font-semibold text-ink">
                      {formatPrice(toNumber(order.total), order.currency)}
                    </p>
                  </div>
                  <StatusBadge status={order.status} />
                </div>

                {order.order_items && order.order_items.length > 0 && (
                  <div className="mt-4 space-y-2">
                    {order.order_items.slice(0, 3).map((item) => (
                      <div key={item.id} className="flex items-center gap-3">
                        {item.products?.image_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.products.image_url}
                            alt={item.products.name}
                            className="h-12 w-12 rounded-control object-cover"
                          />
                        ) : (
                          <div className="h-12 w-12 rounded-control bg-canvas" />
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink">
                            {item.products?.name ?? 'Product'}
                          </p>
                          <p className="text-xs text-muted">
                            Qty {item.quantity} ·{' '}
                            {formatPrice(toNumber(item.price), order.currency)}
                          </p>
                        </div>
                      </div>
                    ))}
                    {order.order_items.length > 3 && (
                      <p className="text-xs text-faint">+{order.order_items.length - 3} more item{order.order_items.length - 3 > 1 ? 's' : ''}</p>
                    )}
                  </div>
                )}

                <div className="mt-4 flex flex-wrap gap-2">
                  <a
                    href={`https://wa.me/2349021376882?text=Hi%2C%20I%20want%20to%20enquire%20about%20order%20%23${order.id.slice(0, 8).toUpperCase()}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-control border border-line px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-canvas hover:text-ink"
                  >
                    <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 text-[#25D366]" aria-hidden>
                      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z" />
                    </svg>
                    Enquire on WhatsApp
                  </a>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
