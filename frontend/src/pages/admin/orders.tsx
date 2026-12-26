import { useCallback, useEffect, useState } from 'react';
import AdminLayout from '@/components/admin/AdminLayout';
import AdminToast from '@/components/admin/AdminToast';
import Button from '@/components/ui/Button';
import EmptyState from '@/components/ui/EmptyState';
import { formatPrice, latestPaymentReference, toNumber, type Order } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { describeError, type FriendlyError } from '@/lib/errors';

type TabStatus = 'all' | 'pending' | 'processing' | 'shipped' | 'delivered' | 'cancelled';

const STATUS_BADGE: Record<string, string> = {
  pending:    'bg-yellow-100 text-yellow-700',
  processing: 'bg-blue-100 text-blue-700',
  shipped:    'bg-purple-100 text-purple-700',
  delivered:  'bg-green-100 text-green-700',
  cancelled:  'bg-red-100 text-red-700',
};

const PAYMENT_BADGE: Record<string, string> = {
  pending:  'bg-yellow-100 text-yellow-700',
  paid:     'bg-green-100 text-green-700',
  failed:   'bg-red-100 text-red-700',
  refunded: 'bg-gray-100 text-gray-700',
};

function StatusBadge({ value, type = 'order' }: { value: string; type?: 'order' | 'payment' }) {
  const map = type === 'payment' ? PAYMENT_BADGE : STATUS_BADGE;
  const cls = map[value] ?? 'bg-gray-100 text-gray-600';
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${cls}`}>
      {value}
    </span>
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

  async function updateStatus(orderId: string, status: string) {
    const order = orders.find((o) => o.id === orderId);
    if (!order) return;
    setUpdatingOrderId(orderId);
    setError(null);
    setNotice(null);
    try {
      await authedFetch(`/api/admin/orders/${orderId}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status, payment_status: order.payment_status })
      });
      await loadAll();
      setNotice('Order updated.');
    } catch (caught) {
      setError(describeError(caught, 'Could not update the order.'));
    } finally {
      setUpdatingOrderId(null);
    }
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

      {/* ── Status tabs ── */}
      <div className="mt-6 flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`shrink-0 border-b-2 px-4 pb-3 pt-1 text-sm font-medium transition-colors ${
              activeTab === tab.id
                ? 'border-ink text-ink'
                : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            {tab.label}
            {tabCounts[tab.id] > 0 && (
              <span className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
                activeTab === tab.id ? 'bg-ink text-white' : 'bg-canvas text-muted'
              }`}>
                {tabCounts[tab.id]}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ── Search ── */}
      <div className="mt-4 flex items-center gap-3">
        <div className="flex h-9 flex-1 items-center rounded-control border border-line-strong bg-surface px-3 focus-within:border-ink sm:max-w-sm">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="mr-2 h-4 w-4 shrink-0 text-faint" aria-hidden>
            <circle cx="11" cy="11" r="7" /><path d="m21 21-4.35-4.35" />
          </svg>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by ID, email, product…"
            aria-label="Search orders"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
          />
        </div>
      </div>

      {/* ── Order list ── */}
      <div className="mt-4 space-y-3">
        {!loading && filtered.length === 0 && (
          <EmptyState className="py-12">
            {search ? `No orders match "${search}".` : 'No orders in this category yet.'}
          </EmptyState>
        )}

        {filtered.map((order) => {
          const isUpdating = updatingOrderId === order.id;
          const ref = latestPaymentReference(order);
          const canCancel = order.status !== 'cancelled' && order.status !== 'delivered';

          return (
            <div key={order.id} className="overflow-hidden rounded-panel border border-line bg-surface">

              {/* Order header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas px-4 py-2.5">
                <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
                  <span>
                    <span className="font-medium text-ink">{order.email ?? 'Unknown customer'}</span>
                    {order.phone && <span className="ml-1">· {order.phone}</span>}
                  </span>
                  <span>
                    Date of order:{' '}
                    <span className="font-medium text-ink">
                      {new Date(order.created_at).toLocaleDateString('en-NG', {
                        day: 'numeric', month: 'short', year: 'numeric'
                      })}
                    </span>
                  </span>
                </div>
                <span className="text-xs text-faint">
                  Order ID: <span className="font-mono font-medium text-ink">{order.id.slice(0, 8).toUpperCase()}</span>
                </span>
              </div>

              {/* Order items */}
              {(order.order_items ?? []).map((item, idx) => (
                <div
                  key={item.id}
                  className={`flex flex-wrap items-center gap-4 px-4 py-4 ${
                    idx > 0 ? 'border-t border-dashed border-line' : ''
                  }`}
                >
                  {/* Product image */}
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-control bg-canvas">
                    {item.products?.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={item.products.image_url} alt={item.products.name ?? ''} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-6 w-6 text-faint" aria-hidden>
                          <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" />
                        </svg>
                      </div>
                    )}
                  </div>

                  {/* Product details */}
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-ink">
                      {item.products?.name ?? 'Product no longer available'}
                    </p>
                    <p className="mt-0.5 text-xs text-muted">
                      Qty: {item.quantity}
                      {item.selected_options && Object.keys(item.selected_options).length > 0 && (
                        <span className="ml-2">
                          {Object.entries(item.selected_options)
                            .map(([k, v]) => `${k}: ${v}`)
                            .join(' · ')}
                        </span>
                      )}
                    </p>
                  </div>

                  {/* Price */}
                  <div className="shrink-0 text-right">
                    <p className="font-semibold text-ink">
                      {formatPrice(toNumber(item.price) * item.quantity, order.currency)}
                    </p>
                    <p className="text-xs text-muted">
                      {formatPrice(toNumber(item.price), order.currency)} each
                    </p>
                  </div>

                  {/* Payment method */}
                  <div className="shrink-0 text-sm text-muted">
                    {order.payment_channel
                      ? order.payment_channel.replace(/_/g, ' ')
                      : order.payment_status === 'paid'
                        ? 'Online'
                        : 'WhatsApp'}
                  </div>

                  {/* Status */}
                  <div className="shrink-0 text-center">
                    <StatusBadge value={order.status} />
                    <p className="mt-1 text-[10px] text-faint">
                      {order.status === 'pending' && 'Awaiting payment'}
                      {order.status === 'processing' && 'Being prepared'}
                      {order.status === 'shipped' && 'On the way'}
                      {order.status === 'delivered' && 'Delivered'}
                      {order.status === 'cancelled' && 'Cancelled'}
                    </p>
                    {order.payment_status !== 'pending' && (
                      <div className="mt-1">
                        <StatusBadge value={order.payment_status} type="payment" />
                      </div>
                    )}
                  </div>

                  {/* Actions — only on the first item row */}
                  {idx === 0 && (
                    <div className="flex shrink-0 flex-col gap-2">
                      {/* Advance status */}
                      {order.status === 'pending' && (
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={isUpdating}
                          onClick={() => void updateStatus(order.id, 'processing')}
                        >
                          {isUpdating ? '…' : 'Mark processing'}
                        </Button>
                      )}
                      {order.status === 'processing' && (
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={isUpdating}
                          onClick={() => void updateStatus(order.id, 'shipped')}
                        >
                          {isUpdating ? '…' : 'Mark shipped'}
                        </Button>
                      )}
                      {order.status === 'shipped' && (
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={isUpdating}
                          onClick={() => void updateStatus(order.id, 'delivered')}
                        >
                          {isUpdating ? '…' : 'Mark delivered'}
                        </Button>
                      )}
                      {/* Cancel */}
                      {canCancel && (
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={isUpdating}
                          onClick={() => {
                            if (window.confirm('Cancel this order? Stock will be returned.')) {
                              void updateStatus(order.id, 'cancelled');
                            }
                          }}
                        >
                          Cancel order
                        </Button>
                      )}
                      {/* WhatsApp enquiry */}
                      <a
                        href={`https://wa.me/2349021376882?text=Enquiry%20about%20order%20%23${order.id.slice(0, 8).toUpperCase()}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1.5 rounded-control border border-line px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-canvas hover:text-ink"
                      >
                        <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 text-[#25D366]" aria-hidden>
                          <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z" />
                        </svg>
                        WhatsApp
                      </a>
                    </div>
                  )}
                </div>
              ))}

              {/* Order footer — totals + ref */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-canvas px-4 py-2.5 text-xs text-muted">
                <div className="flex flex-wrap gap-4">
                  <span>Subtotal: <span className="font-medium text-ink">{formatPrice(toNumber(order.total) - toNumber(order.delivery_fee ?? 0), order.currency)}</span></span>
                  <span>Delivery: <span className="font-medium text-ink">{formatPrice(order.delivery_fee ?? 0, order.currency)}</span></span>
                  <span className="font-semibold text-ink">Total: {formatPrice(order.total, order.currency)}</span>
                </div>
                <div className="flex flex-wrap gap-4">
                  {order.paid_at && (
                    <span>Paid: {new Date(order.paid_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                  )}
                  {ref && <span className="font-mono">Ref: {ref}</span>}
                  {order.notes && <span>Note: {order.notes}</span>}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </AdminLayout>
  );
}
