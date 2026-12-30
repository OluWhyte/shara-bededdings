import { useCallback, useEffect, useState } from 'react';
import AdminLayout from '@/components/admin/AdminLayout';
import AdminToast from '@/components/admin/AdminToast';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import EmptyState from '@/components/ui/EmptyState';
import { formatPrice, latestPaymentReference, toNumber, type Order } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { describeError, type FriendlyError } from '@/lib/errors';
import { lineDetailSummary, lineName, linePhoto } from '@/lib/orderLine';
import { orderStatusTone, paymentStatusTone } from '@/lib/status';

type TabStatus = 'all' | 'pending' | 'processing' | 'shipped' | 'delivered' | 'cancelled';

const STATUS_LABEL: Record<Order['status'], string> = {
  pending: 'Pending',
  processing: 'Processing',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled'
};

const PAYMENT_LABEL: Record<Order['payment_status'], string> = {
  pending: 'Payment pending',
  paid: 'Paid',
  failed: 'Payment failed',
  refunded: 'Refunded'
};

/** The single fulfilment step that moves an order forward; none once delivered/cancelled. */
const NEXT_STEP: Partial<Record<Order['status'], { status: Order['status']; label: string }>> = {
  pending: { status: 'processing', label: 'Mark processing' },
  processing: { status: 'shipped', label: 'Mark shipped' },
  shipped: { status: 'delivered', label: 'Mark delivered' }
};

/** Buttons share the row two-up on phones and shrink to their text from tablet up. */
const ACTION_BUTTON = 'min-h-10 flex-1 whitespace-nowrap sm:min-h-8 sm:flex-none';

/** How the customer paid: the gateway channel, or the fallback the order came in on. */
function paymentMethodLabel(order: Order): string {
  if (order.payment_channel) return order.payment_channel.replace(/_/g, ' ');
  return order.payment_status === 'paid' ? 'Online' : 'WhatsApp';
}

/**
 * The Cancel button is only offered while the order has not left the shop:
 * `pending` (no money taken yet) and `processing` (accepted, not dispatched).
 * Once it is `shipped` the courier has the parcel and it cannot be recalled —
 * that case is a return/refund, not a cancellation — and `delivered`/`cancelled`
 * orders are finished.
 */
function canCancelOrder(order: Order): boolean {
  return order.status === 'pending' || order.status === 'processing';
}

/**
 * A paid order that has already shipped or been delivered is closed with a
 * refund instead of a cancellation: the stock is out, so there is nothing to
 * put back. The money is refunded by hand in the Paystack dashboard; this only
 * records `payment_status = 'refunded'` on the order.
 */
function canRefundOrder(order: Order): boolean {
  return (
    (order.status === 'shipped' || order.status === 'delivered') &&
    order.payment_status === 'paid'
  );
}

export default function AdminOrdersPage() {
  const { user, isAdmin, authedFetch } = useAuth();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabStatus>('all');
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<'all' | Order['payment_status']>('all');

  const loadAll = useCallback(async () => {
    if (!user || !isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const nextOrders = await authedFetch<Order[]>('/api/admin/orders');
      setOrders(nextOrders);
    } catch (caught) {
      setError(describeError(caught, 'Could not load orders.'));
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, authedFetch]);

  useEffect(() => { void loadAll(); }, [loadAll]);

  async function saveOrder(
    orderId: string,
    updates: { status?: Order['status']; payment_status?: Order['payment_status'] },
    successNotice: string
  ) {
    setUpdatingOrderId(orderId);
    setError(null);
    setNotice(null);
    try {
      await authedFetch(`/api/admin/orders/${orderId}/status`, {
        method: 'PUT',
        body: JSON.stringify(updates)
      });
      await loadAll();
      setNotice(successNotice);
    } catch (caught) {
      setError(describeError(caught, 'Could not update the order.'));
    } finally {
      setUpdatingOrderId(null);
    }
  }

  async function updateStatus(orderId: string, status: Order['status']) {
    const order = orders.find((o) => o.id === orderId);
    if (!order) return;
    await saveOrder(orderId, { status, payment_status: order.payment_status }, 'Order updated.');
  }

  /** Records a refund the admin made by hand in Paystack; the status is untouched. */
  async function markRefunded(orderId: string) {
    await saveOrder(orderId, { payment_status: 'refunded' }, 'Order marked refunded.');
  }

  const tabCounts: Record<TabStatus, number> = {
    all:        orders.length,
    pending:    orders.filter((o) => o.status === 'pending').length,
    processing: orders.filter((o) => o.status === 'processing').length,
    shipped:    orders.filter((o) => o.status === 'shipped').length,
    delivered:  orders.filter((o) => o.status === 'delivered').length,
    cancelled:  orders.filter((o) => o.status === 'cancelled').length,
  };

  const TABS: { id: TabStatus; label: string }[] = [
    { id: 'all',        label: 'All orders' },
    { id: 'pending',    label: 'Pending' },
    { id: 'processing', label: 'Processing' },
    { id: 'shipped',    label: 'Shipped' },
    { id: 'delivered',  label: 'Delivered' },
    { id: 'cancelled',  label: 'Cancelled' },
  ];

  const filtered = orders
    .filter((o) => activeTab === 'all' || o.status === activeTab)
    .filter((o) => paymentFilter === 'all' || o.payment_status === paymentFilter)
    .filter((o) => {
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        o.id.toLowerCase().includes(q) ||
        (o.email ?? '').toLowerCase().includes(q) ||
        (o.phone ?? '').toLowerCase().includes(q) ||
        (o.order_items ?? []).some((item) =>
          (item.products?.name ?? '').toLowerCase().includes(q)
        )
      );
    });

  return (
    <AdminLayout
      title="All Orders"
      subtitle="Manage and update fulfilment for every customer order."
      actions={
        <Button variant="secondary" onClick={() => void loadAll()} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      }
    >
      <AdminToast
        error={error}
        notice={notice}
        onDismissError={() => setError(null)}
        onDismissNotice={() => setNotice(null)}
      />

      {/* ── Status tabs ──
          Phones scroll the strip edge-to-edge (negative margin cancels the page
          padding) and each tab is a 44px touch target; from tablet up it sits
          back inside the page grid. */}
      <div className="-mx-4 mt-4 flex gap-1 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] sm:mx-0 sm:mt-6 sm:px-0 [&::-webkit-scrollbar]:hidden">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors sm:min-h-0 sm:px-4 sm:pb-3 sm:pt-1 ${
              activeTab === tab.id
                ? 'border-ink text-ink'
                : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            {tab.label}
            {tabCounts[tab.id] > 0 && (
              <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
                activeTab === tab.id ? 'bg-ink text-white' : 'bg-canvas text-muted'
              }`}>
                {tabCounts[tab.id]}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ── Search ── */}
      <div className="mt-4 flex items-center gap-2 sm:gap-3">
        <div className="flex h-10 min-w-0 flex-1 items-center rounded-control border border-line-strong bg-surface px-3 focus-within:border-ink sm:h-9">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="mr-2 h-4 w-4 shrink-0 text-faint" aria-hidden>
            <circle cx="11" cy="11" r="7" /><path d="m21 21-4.35-4.35" />
          </svg>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search orders…"
            aria-label="Search orders"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="-mr-1 ml-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-control text-faint hover:bg-canvas hover:text-ink"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </div>
        <select
          value={paymentFilter}
          onChange={(e) => setPaymentFilter(e.target.value as typeof paymentFilter)}
          aria-label="Filter by payment status"
          className="h-10 w-32 shrink-0 rounded-control border border-line-strong bg-surface px-2 text-sm text-ink outline-none focus:border-ink sm:h-9 sm:w-40"
        >
          <option value="all">All payments</option>
          <option value="pending">Unpaid</option>
          <option value="paid">Paid</option>
          <option value="refunded">Refunded</option>
        </select>
      </div>

      {/* ── Order list ── */}
      <div className="mt-4 space-y-3">
        {loading && filtered.length === 0 && (
          <p className="py-12 text-center text-sm text-subtle">Loading orders…</p>
        )}
        {!loading && filtered.length === 0 && (
          <EmptyState className="py-12">
            {search ? `No orders match "${search}".` : 'No orders in this category yet.'}
          </EmptyState>
        )}

        {filtered.map((order) => {
          const isUpdating = updatingOrderId === order.id;
          const ref = latestPaymentReference(order);
          const next = NEXT_STEP[order.status];
          const canCancel = canCancelOrder(order);
          const canRefund = canRefundOrder(order);
          const items = order.order_items ?? [];

          return (
            <article
              key={order.id}
              className="overflow-hidden rounded-card border border-line bg-surface"
            >
              {/* Header — stacked on mobile, two-column on desktop */}
              <div className="border-b border-line bg-canvas px-4 py-3 sm:px-5">
                {/* Mobile: left info + right ID/badges */}
                <div className="flex items-start justify-between gap-3 sm:hidden">
                  <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                    {order.customer_name && (
                      <p className="text-sm font-semibold text-ink">{order.customer_name}</p>
                    )}
                    <p className={`break-all text-xs ${order.customer_name ? 'text-muted' : 'font-semibold text-ink'}`}>
                      {order.email ?? 'Unknown customer'}
                    </p>
                    {order.phone && <p className="text-xs text-muted">{order.phone}</p>}
                    <p className="text-xs text-muted">
                      {new Date(order.created_at).toLocaleDateString('en-NG', {
                        day: 'numeric', month: 'short', year: 'numeric'
                      })}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <p className="text-xs text-muted">
                      Order ID: <span className="font-mono font-medium text-ink">{order.id.slice(0, 8).toUpperCase()}</span>
                    </p>
                    <Badge tone={orderStatusTone(order.status)}>{STATUS_LABEL[order.status]}</Badge>
                    <Badge tone={paymentStatusTone(order.payment_status)}>{PAYMENT_LABEL[order.payment_status]}</Badge>
                  </div>
                </div>
                {/* Desktop: left info, right ID + badges */}
                <div className="hidden sm:flex sm:items-center sm:justify-between sm:gap-3">
                  <div className="min-w-0">
                    {order.customer_name && (
                      <p className="truncate text-sm font-semibold text-ink">{order.customer_name}</p>
                    )}
                    <p className={`truncate text-sm ${order.customer_name ? 'text-muted' : 'font-semibold text-ink'}`}>
                      {order.email ?? 'Unknown customer'}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                      <span>{new Date(order.created_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                      {order.phone && <span>{order.phone}</span>}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <span className="text-xs text-muted">
                      Order ID: <span className="font-mono font-medium text-ink">{order.id.slice(0, 8).toUpperCase()}</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Badge tone={orderStatusTone(order.status)}>{STATUS_LABEL[order.status]}</Badge>
                      <Badge tone={paymentStatusTone(order.payment_status)}>{PAYMENT_LABEL[order.payment_status]}</Badge>
                    </div>
                  </div>
                </div>
              </div>

              {/* Items — table layout: Product | Price | Payment | Status */}
              {items.length === 0 ? (
                <p className="px-4 py-4 text-sm text-subtle sm:px-5">
                  No items recorded for this order.
                </p>
              ) : (
                <div>
                  {/* Column headers — desktop only */}
                  <div className="hidden md:grid md:grid-cols-[1fr_120px_140px_110px] border-b border-line bg-canvas px-5 py-2 text-xs font-semibold uppercase tracking-wide text-muted">
                    <span>Product</span>
                    <span className="text-right">Price</span>
                    <span className="text-center">Payment</span>
                    <span className="text-center">Status</span>
                  </div>
                  <ul className="divide-y divide-line">
                    {items.map((item) => {
                      // The line is read from its checkout snapshot, so the
                      // panel keeps showing what the customer bought even if
                      // the product was edited or deleted since.
                      const photo = linePhoto(item);
                      const name = lineName(item, 'Product no longer available');
                      // Details from the snapshot (chosen colour first), then
                      // any other option the customer picked that the product
                      // page does not list.
                      const details = [
                        lineDetailSummary(item),
                        ...Object.entries(item.selected_options ?? {})
                          .filter(([key]) => !['color', 'colour'].includes(key.toLowerCase()))
                          .map(([key, value]) => `${key}: ${value}`)
                      ]
                        .filter(Boolean)
                        .join(' · ');

                      return (
                      <li key={item.id} className="grid grid-cols-[1fr_auto] items-center gap-3 px-4 py-3 md:grid-cols-[1fr_120px_140px_110px] md:gap-0 md:px-5">
                        {/* Product: image + name/qty */}
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="h-12 w-12 shrink-0 overflow-hidden rounded-control bg-canvas sm:h-14 sm:w-14">
                            {photo ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={photo}
                                alt={name}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-6 w-6 text-faint" aria-hidden>
                                  <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" />
                                </svg>
                              </div>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="break-words text-sm font-medium text-ink">
                              {name}
                              {item.products?.deleted && (
                                <span className="ml-2 text-xs font-normal text-faint">
                                  no longer sold
                                </span>
                              )}
                            </p>
                            <p className="mt-0.5 text-xs text-muted">
                              Qty {item.quantity}
                              {details && <span className="ml-2">{details}</span>}
                            </p>
                          </div>
                        </div>

                        {/* Price — mobile: right of image block; desktop: fixed 120px right-aligned */}
                        <div className="flex items-center justify-between md:block md:text-right">
                          <span className="text-xs font-semibold uppercase tracking-wide text-muted md:hidden">Price</span>
                          <div>
                            <p className="text-sm font-semibold text-ink">
                              {formatPrice(toNumber(item.price) * item.quantity, order.currency)}
                            </p>
                            {item.quantity > 1 && (
                              <p className="mt-0.5 text-xs text-muted">
                                {formatPrice(toNumber(item.price), order.currency)} each
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Payment method — desktop only, fixed 140px centred */}
                        <div className="hidden md:block md:text-center">
                          <p className="text-sm text-ink">{paymentMethodLabel(order)}</p>
                        </div>

                        {/* Order status — desktop only, fixed 110px centred */}
                        <div className="hidden md:flex md:items-center md:justify-center">
                          <Badge tone={orderStatusTone(order.status)}>{STATUS_LABEL[order.status]}</Badge>
                        </div>
                      </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* Footer — totals first, then how and when it was paid. */}
              <div className="space-y-2 border-t border-line bg-canvas px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs text-muted">
                  <span>
                    Subtotal{' '}
                    <span className="font-medium text-ink">
                      {formatPrice(toNumber(order.total) - toNumber(order.delivery_fee ?? 0), order.currency)}
                    </span>
                  </span>
                  <span>
                    Delivery{' '}
                    <span className="font-medium text-ink">
                      {formatPrice(order.delivery_fee ?? 0, order.currency)}
                    </span>
                    {(() => {
                      const parts = [
                        order.customer_name,
                        order.delivery_line1,
                        order.delivery_line2,
                        order.delivery_city,
                        order.delivery_region,
                        order.delivery_country,
                      ].filter(Boolean).join(', ');
                      return parts ? <span className="ml-1 break-words text-muted">— {parts}</span> : null;
                    })()}
                  </span>
                  {/* Total: inline on desktop, own line on mobile */}
                  <span className="hidden sm:ml-auto sm:inline sm:text-sm sm:font-semibold sm:text-ink">
                    Total {formatPrice(order.total, order.currency)}
                  </span>
                </div>
                {/* Total on its own line — mobile only */}
                <p className="text-sm font-semibold text-ink sm:hidden">
                  Total {formatPrice(order.total, order.currency)}
                </p>
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                  <span>
                    Payment: <span className="text-ink">{paymentMethodLabel(order)}</span>
                  </span>
                  {order.paid_at && (
                    <span>
                      Paid{' '}
                      <span className="text-ink">
                        {new Date(order.paid_at).toLocaleDateString('en-NG', {
                          day: 'numeric', month: 'short', year: 'numeric'
                        })}
                      </span>
                    </span>
                  )}
                  {ref && (
                    <span>
                      Ref <span className="font-mono text-ink">{ref}</span>
                    </span>
                  )}
                  {order.notes && (
                    <span className="w-full break-words">
                      Note: <span className="text-ink">{order.notes}</span>
                    </span>
                  )}
                </p>
              </div>

              {/* Actions — one bar per order, never one per item. On phones the
                  buttons split the row; from tablet up they tuck to the right. */}
              {(next || canCancel || canRefund) && (
                <div className="flex flex-wrap gap-2 border-t border-line px-4 py-3 sm:justify-end sm:px-5">
                  {next && (
                    <Button
                      variant="primary"
                      size="sm"
                      className={ACTION_BUTTON}
                      disabled={isUpdating}
                      onClick={() => void updateStatus(order.id, next.status)}
                    >
                      {isUpdating ? 'Saving…' : next.label}
                    </Button>
                  )}
                  {/* Cancel — pending / processing only */}
                  {canCancel && (
                    <Button
                      variant="danger"
                      size="sm"
                      className={ACTION_BUTTON}
                      disabled={isUpdating}
                      onClick={() => {
                        const message =
                          order.payment_status === 'paid'
                            ? 'Cancel this order? Stock will be returned. It was paid online, so refund the customer in Paystack as well — cancelling only closes the order.'
                            : 'Cancel this order? Stock will be returned.';
                        if (window.confirm(message)) {
                          void updateStatus(order.id, 'cancelled');
                        }
                      }}
                    >
                      {isUpdating ? 'Saving…' : 'Cancel order'}
                    </Button>
                  )}
                  {/* Refund — replaces cancel once the parcel has shipped */}
                  {canRefund && (
                    <Button
                      variant="danger"
                      size="sm"
                      className={ACTION_BUTTON}
                      disabled={isUpdating}
                      onClick={() => {
                        if (
                          window.confirm(
                            'Mark this order as refunded? Refund the money in your Paystack dashboard first — this only records it here and keeps the order status.'
                          )
                        ) {
                          void markRefunded(order.id);
                        }
                      }}
                    >
                      {isUpdating ? 'Saving…' : 'Mark refunded'}
                    </Button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </AdminLayout>
  );
}
