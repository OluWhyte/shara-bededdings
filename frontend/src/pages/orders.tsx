import { useCallback, useEffect, useRef, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import LinkButton from '@/components/ui/LinkButton';
import Skeleton from '@/components/ui/Skeleton';
import {
  ApiError,
  formatPrice,
  startOrderPayment,
  toNumber,
  verifyPaymentReference,
  type Order
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { lineDetailSummary, lineName, linePhoto } from '@/lib/orderLine';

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

function PaymentBadge({ status }: { status: Order['payment_status'] }) {
  const styles: Record<Order['payment_status'], string> = {
    paid:     'bg-success-50 text-success-700',
    pending:  'bg-sand-100 text-sand-700',
    failed:   'bg-danger-50 text-danger-700',
    refunded: 'bg-blue-50 text-blue-700',
  };
  const labels: Record<Order['payment_status'], string> = {
    paid:     'Paid',
    pending:  'Payment pending',
    failed:   'Payment failed',
    refunded: 'Refunded',
  };
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${styles[status]}`}>
      {labels[status]}
    </span>
  );
}

type PaymentNotice = { tone: 'success' | 'warning' | 'error'; message: string };

/** A channel code from the gateway ("bank_transfer") as readable text. */
function channelLabel(channel: string | null | undefined): string | null {
  if (!channel) return null;
  return channel.replace(/_/g, ' ');
}

/**
 * Whether the shopper may (re)start hosted checkout for this order. Cancelled
 * and already-settled orders are never offered a pay button; the API refuses
 * them anyway (409), this just keeps the button off the card.
 */
function canPayOnline(order: Order): boolean {
  if (order.status === 'cancelled') return false;
  return order.payment_status === 'pending' || order.payment_status === 'failed';
}

/**
 * The payment reference Paystack puts on the return URL. Paystack appends
 * `?trxref=<ref>&reference=<ref>`, but a repeated or malformed parameter can
 * arrive as an array (or with its tail glued on), so normalise before verifying
 * — otherwise the confirmation step would be skipped silently.
 */
function paymentReferenceFromQuery(query: {
  reference?: string | string[] | undefined;
  trxref?: string | string[] | undefined;
}): string | null {
  for (const value of [query.reference, query.trxref]) {
    const candidates = Array.isArray(value) ? value : value ? [value] : [];
    for (const candidate of candidates) {
      const cleaned = String(candidate).split('?')[0].trim();
      if (cleaned) return cleaned;
    }
  }
  return null;
}

export default function OrdersPage() {
  const router = useRouter();
  const { user, loading: authLoading, configured, authedFetch } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('ongoing');
  // Paystack returns the shopper to /orders?reference=…; the reference is
  // verified with the API before anything is shown as paid.
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<PaymentNotice | null>(null);
  const [payingOrderId, setPayingOrderId] = useState<string | null>(null);
  const checkedReference = useRef<string | null>(null);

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

  // Confirms a payment reference with the API. The API asks Paystack what really
  // happened and settles the order through the restricted database role, so the
  // status shown here always comes from the server, never from the URL.
  const confirmPayment = useCallback(
    async (paymentReference: string) => {
      setConfirming(true);
      setNotice(null);
      try {
        const result = await verifyPaymentReference(authedFetch, paymentReference);
        const orderRef = (result.order_id || '').slice(0, 8).toUpperCase();
        if (result.status === 'paid') {
          setNotice({
            tone: 'success',
            message: orderRef
              ? `Payment confirmed for order #${orderRef}. Thank you — we will arrange delivery shortly.`
              : 'Payment confirmed. Thank you — we will arrange delivery shortly.'
          });
        } else if (result.status === 'pending') {
          setNotice({
            tone: 'warning',
            message:
              result.error ||
              'We have not received confirmation of this payment yet. If you were charged, it can take a few minutes — refresh this page shortly.'
          });
        } else {
          setNotice({
            tone: 'error',
            message:
              result.error || 'The payment was not successful. You can try paying again below.'
          });
        }
      } catch (caught) {
        setNotice({
          tone: 'error',
          message: caught instanceof Error ? caught.message : 'Could not confirm the payment.'
        });
      } finally {
        setConfirming(false);
        void load();
        // Drop ?reference= so a refresh does not verify the same payment again.
        void router.replace('/orders', undefined, { shallow: true });
      }
    },
    [authedFetch, load, router]
  );

  // Paystack sends the shopper back here with ?trxref=…&reference=…; verify once.
  const returnReference = router.isReady ? paymentReferenceFromQuery(router.query) : null;
  useEffect(() => {
    if (!user || !returnReference) return;
    if (checkedReference.current === returnReference) return;
    checkedReference.current = returnReference;
    void confirmPayment(returnReference);
  }, [returnReference, user, confirmPayment]);

  // Checkout sends the shopper here with ?placed=<orderId> when the order was
  // saved but hosted checkout could not be started. Say so once, so an unpaid
  // order is never mistaken for a paid one; "Pay now" on the card retries it.
  useEffect(() => {
    if (!router.isReady || !user) return;
    const placed = typeof router.query.placed === 'string' ? router.query.placed : null;
    if (!placed) return;
    setNotice({
      tone: 'warning',
      message: `Order #${placed.slice(0, 8).toUpperCase()} was saved, but the online payment could not be started. Use "Pay now" below to try again.`
    });
    // Drop ?placed= so a refresh does not show the notice again.
    void router.replace('/orders', undefined, { shallow: true });
  }, [router.isReady, router.query.placed, user, router]);

  // Starts (or restarts) hosted checkout for an unpaid order and sends the
  // browser to Paystack's page. The API decides the amount from the order row.
  const payNow = useCallback(
    async (order: Order) => {
      setPayingOrderId(order.id);
      setNotice(null);
      try {
        const started = await startOrderPayment(authedFetch, order.id);
        if (!started.authorization_url) {
          throw new Error('The payment page could not be opened. Please try again.');
        }
        window.location.assign(started.authorization_url);
      } catch (caught) {
        if (caught instanceof ApiError && (caught.status === 409 || caught.status === 503)) {
          // Already paid/cancelled/refunded, or payments are switched off: show
          // the API's explanation and refresh so the card shows the real state.
          setNotice({ tone: 'warning', message: caught.message });
          if (caught.status === 409) void load();
        } else {
          setNotice({
            tone: 'error',
            message: caught instanceof Error ? caught.message : 'Could not start the payment.'
          });
        }
      } finally {
        setPayingOrderId(null);
      }
    },
    [authedFetch, load]
  );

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

        {/* Payment confirmation in flight (returning from Paystack) */}
        {confirming && (
          <Card className="mb-4 p-4 text-sm text-muted" role="status">
            Confirming your payment with the payment provider…
          </Card>
        )}

        {/* Payment result of the ?reference= confirmation */}
        {notice && (
          <Alert
            tone={notice.tone}
            role={notice.tone === 'error' ? 'alert' : 'status'}
            className="mb-4"
            onDismiss={() => setNotice(null)}
          >
            {notice.message}
          </Alert>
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
                    {order.paid_at && (
                      <p className="mt-1 text-xs text-faint">
                        Paid{' '}
                        {new Date(order.paid_at).toLocaleDateString('en-NG', {
                          day: 'numeric', month: 'short', year: 'numeric',
                        })}
                        {channelLabel(order.payment_channel)
                          ? ` · ${channelLabel(order.payment_channel)}`
                          : ''}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <StatusBadge status={order.status} />
                    <PaymentBadge status={order.payment_status} />
                  </div>
                </div>

                {order.order_items && order.order_items.length > 0 && (
                  <div className="mt-4 space-y-2">
                    {order.order_items.slice(0, 3).map((item) => {
                      // Read from the line's checkout snapshot: the picture,
                      // name and specs the customer bought, not today's
                      // product row.
                      const photo = linePhoto(item);
                      const details = lineDetailSummary(item);
                      return (
                      <div key={item.id} className="flex items-center gap-3">
                        {photo ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={photo}
                            alt={lineName(item)}
                            className="h-12 w-12 rounded-control object-cover"
                          />
                        ) : (
                          <div className="h-12 w-12 rounded-control bg-canvas" />
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink">
                            {lineName(item)}
                            {item.products?.deleted && (
                              <span className="ml-2 text-xs font-normal text-faint">
                                no longer sold
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-muted">
                            Qty {item.quantity} ·{' '}
                            {formatPrice(toNumber(item.price), order.currency)}
                          </p>
                          {details && <p className="truncate text-xs text-faint">{details}</p>}
                        </div>
                      </div>
                      );
                    })}
                    {order.order_items.length > 3 && (
                      <p className="text-xs text-faint">+{order.order_items.length - 3} more item{order.order_items.length - 3 > 1 ? 's' : ''}</p>
                    )}
                  </div>
                )}

                {canPayOnline(order) && (
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <Button
                      variant="primary"
                      size="md"
                      onClick={() => void payNow(order)}
                      disabled={payingOrderId === order.id}
                    >
                      {payingOrderId === order.id
                        ? 'Opening payment page…'
                        : order.payment_status === 'failed'
                          ? 'Try payment again'
                          : 'Pay now'}
                    </Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
