import { useCallback, useEffect, useState } from 'react';
import AdminLayout from '@/components/admin/AdminLayout';
import AdminToast from '@/components/admin/AdminToast';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Field';
import { formatPrice, latestPaymentReference, toNumber, type Order } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { describeError, type FriendlyError } from '@/lib/errors';

const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];
const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded'];

export default function AdminOrdersPage() {
  const { user, isAdmin, authedFetch } = useAuth();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [statusDrafts, setStatusDrafts] = useState<
    Record<string, { status: string; payment_status: string }>
  >({});
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    if (!user || !isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const nextOrders = await authedFetch<Order[]>('/api/admin/orders');
      setOrders(nextOrders);
      setStatusDrafts((current) => {
        const next = { ...current };
        for (const order of nextOrders) {
          if (!next[order.id]) {
            next[order.id] = { status: order.status, payment_status: order.payment_status };
          }
        }
        return next;
      });
    } catch (caught) {
      setError(describeError(caught, 'Could not load orders.'));
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, authedFetch]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function saveOrderStatus(orderId: string) {
    const draft = statusDrafts[orderId];
    if (!draft) return;
    setUpdatingOrderId(orderId);
    setError(null);
    setNotice(null);
    try {
      await authedFetch(`/api/admin/orders/${orderId}/status`, {
        method: 'PUT',
        body: JSON.stringify(draft)
      });
      await loadAll();
      setNotice('Order updated.');
    } catch (caught) {
      setError(describeError(caught, 'Could not update the order.'));
    } finally {
      setUpdatingOrderId(null);
    }
  }

  return (
    <AdminLayout
      title="Orders"
      subtitle="Update fulfilment and payment status for customer orders."
      actions={
        <Button onClick={() => void loadAll()} disabled={loading}>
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

      <div className="mt-6 space-y-4">
        {orders.length === 0 && !loading && (
          <EmptyState className="px-4 py-10 sm:px-6 sm:py-12">
            No orders yet. They appear here as soon as a customer checks out.
          </EmptyState>
        )}
        {orders.map((order) => {
          const draft = statusDrafts[order.id] ?? {
            status: order.status,
            payment_status: order.payment_status
          };
          return (
            <Card as="article" key={order.id} className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium">Order {order.id.slice(0, 8)}</p>
                  <p className="break-words text-xs text-faint">
                    {new Date(order.created_at).toLocaleDateString(undefined, {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric'
                    })}{' '}
                    · {order.email ?? 'no email'}
                    {order.phone ? ` · ${order.phone}` : ''}
                  </p>
                </div>
                <p className="shrink-0 font-semibold">
                  {formatPrice(order.total, order.currency)}
                </p>
              </div>

              <ul className="mt-3 divide-y divide-sand-100 text-sm">
                {(order.order_items ?? []).map((item) => (
                  <li key={item.id} className="flex justify-between gap-4 py-1.5">
                    <span className="min-w-0 break-words text-muted">
                      {item.products?.name ?? 'Product no longer available'} × {item.quantity}
                    </span>
                    <span className="shrink-0">
                      {formatPrice(toNumber(item.price) * item.quantity, order.currency)}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="mt-2 flex justify-between gap-4 text-sm">
                <span className="text-muted">Delivery fee</span>
                <span>{formatPrice(order.delivery_fee, order.currency)}</span>
              </div>

              {order.notes && (
                <p className="mt-2 break-words text-sm text-subtle">Notes: {order.notes}</p>
              )}

              {(order.paid_at || order.payment_channel || latestPaymentReference(order)) && (
                <div className="mt-2 space-y-0.5 text-xs text-faint">
                  {order.paid_at && (
                    <p>
                      Paid{' '}
                      {new Date(order.paid_at).toLocaleString(undefined, {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                      {order.payment_channel ? ` · ${order.payment_channel.replace(/_/g, ' ')}` : ''}
                    </p>
                  )}
                  {latestPaymentReference(order) && (
                    <p className="break-all">
                      Payment reference: {latestPaymentReference(order)}
                    </p>
                  )}
                  {order.payment_gateway_response && (
                    <p className="break-words">Gateway response: {order.payment_gateway_response}</p>
                  )}
                </div>
              )}

              <div className="mt-4 flex flex-wrap items-end gap-3">
                <label className="inline-flex flex-wrap items-center gap-2 text-sm font-medium text-label">
                  Status
                  <Select
                    variant="inline"
                    value={draft.status}
                    onChange={(e) =>
                      setStatusDrafts((current) => ({
                        ...current,
                        [order.id]: { ...draft, status: e.target.value }
                      }))
                    }
                  >
                    {ORDER_STATUSES.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="inline-flex flex-wrap items-center gap-2 text-sm font-medium text-label">
                  Payment
                  <Select
                    variant="inline"
                    value={draft.payment_status}
                    onChange={(e) =>
                      setStatusDrafts((current) => ({
                        ...current,
                        [order.id]: { ...draft, payment_status: e.target.value }
                      }))
                    }
                  >
                    {PAYMENT_STATUSES.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </Select>
                </label>
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => void saveOrderStatus(order.id)}
                  disabled={updatingOrderId === order.id}
                >
                  {updatingOrderId === order.id ? 'Saving…' : 'Update'}
                </Button>
              </div>
            </Card>
          );
        })}
      </div>
    </AdminLayout>
  );
}
