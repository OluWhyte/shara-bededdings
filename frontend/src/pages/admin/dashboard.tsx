import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import AdminLayout from '@/components/admin/AdminLayout';
import AdminToast from '@/components/admin/AdminToast';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import {
  CURRENCY,
  formatPrice,
  normalizeCurrency,
  toNumber,
  type Order,
  type Product
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { describeError, type FriendlyError } from '@/lib/errors';
import { orderStatusTone, paymentStatusTone } from '@/lib/status';

function StatCard({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <Card className="p-5">
      <p className="text-xs font-semibold uppercase tracking-wider text-faint">{label}</p>
      <p className="mt-2 text-2xl font-semibold tracking-tight">{value}</p>
      <p className="mt-1 text-xs text-subtle">{hint}</p>
    </Card>
  );
}

export default function AdminDashboardPage() {
  const { user, isAdmin, authedFetch } = useAuth();

  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);

  const loadAll = useCallback(async () => {
    if (!user || !isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const [nextProducts, nextOrders] = await Promise.all([
        authedFetch<Product[]>('/api/admin/products'),
        authedFetch<Order[]>('/api/admin/orders')
      ]);
      setProducts(nextProducts);
      setOrders(nextOrders);
    } catch (caught) {
      setError(describeError(caught, 'Could not load admin data.'));
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, authedFetch]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeProducts = products.filter((product) => product.is_active);
  const lowStock = products
    .filter((product) => product.stock_quantity <= (product.low_stock_threshold ?? 5))
    .sort((a, b) => a.stock_quantity - b.stock_quantity);
  const outOfStock = lowStock.filter((product) => product.stock_quantity <= 0);
  const openOrders = orders.filter((order) =>
    ['pending', 'processing', 'shipped'].includes(order.status)
  );
  const paidOrders = orders.filter((order) => order.payment_status === 'paid');
  // Never add Naira and Dollar totals together; show paid revenue per currency.
  const paidRevenueByCurrency = paidOrders.reduce<Record<string, number>>((totals, order) => {
    const currency = normalizeCurrency(order.currency);
    totals[currency] = (totals[currency] ?? 0) + toNumber(order.total);
    return totals;
  }, {});
  const paidRevenueLabel =
    Object.keys(paidRevenueByCurrency).length > 0
      ? Object.entries(paidRevenueByCurrency)
          .map(([currency, amount]) => formatPrice(amount, currency))
          .join(' + ')
      : formatPrice(0, CURRENCY);
  const recentOrders = [...orders]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 5);

  return (
    <AdminLayout
      title="Overview"
      subtitle="Your store at a glance."
      actions={
        <Button onClick={() => void loadAll()} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      }
    >
      <AdminToast error={error} onDismissError={() => setError(null)} />
      <div className="mt-6 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard
          label="Products"
          value={String(products.length)}
          hint={`${activeProducts.length} active in the shop`}
        />
        <StatCard
          label="Low stock"
          value={String(lowStock.length)}
          hint={`${outOfStock.length} out of stock`}
        />
        <StatCard
          label="Orders"
          value={String(orders.length)}
          hint={`${openOrders.length} still open`}
        />
        <StatCard
          label="Paid revenue"
          value={paidRevenueLabel}
          hint={`${paidOrders.length} paid orders`}
        />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card as="section" className="lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-4 sm:px-5">
            <h2 className="font-medium">Recent orders</h2>
            <Link
              href="/admin/orders"
              className="text-sm text-subtle underline hover:text-ink"
            >
              View all
            </Link>
          </div>
          {recentOrders.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-subtle sm:px-5">
              {loading
                ? 'Loading orders…'
                : 'No orders yet. They appear here as soon as a customer checks out.'}
            </p>
          ) : (
            <ul className="divide-y divide-sand-100">
              {recentOrders.map((order) => (
                <li
                  key={order.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5"
                >
                  <div className="min-w-0 flex-1 basis-full sm:basis-0">
                    <p className="text-sm font-medium">Order {order.id.slice(0, 8)}</p>
                    <p className="truncate text-xs text-faint">
                      {new Date(order.created_at).toLocaleDateString(undefined, {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric'
                      })}{' '}
                      · {order.email ?? 'no email'}
                    </p>
                  </div>
                  <Badge tone={paymentStatusTone(order.payment_status)}>
                    {order.payment_status}
                  </Badge>
                  <Badge tone={orderStatusTone(order.status)}>{order.status}</Badge>
                  <span className="ml-auto w-20 shrink-0 text-right text-sm font-semibold sm:ml-0">
                    {formatPrice(order.total, order.currency)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="space-y-6">
          <Card as="section" className="p-5">
            <h2 className="font-medium">Quick actions</h2>
            <div className="mt-3 space-y-2">
              <Link
                href="/admin/products"
                className="block rounded-control border border-line px-3 py-2.5 hover:border-ink hover:bg-sand-50"
              >
                <p className="text-sm font-medium">Manage products</p>
                <p className="text-xs text-subtle">Catalogue, pricing, stock and photos</p>
              </Link>
              <Link
                href="/admin/orders"
                className="block rounded-control border border-line px-3 py-2.5 hover:border-ink hover:bg-sand-50"
              >
                <p className="text-sm font-medium">Manage orders</p>
                <p className="text-xs text-subtle">Fulfilment and payment status</p>
              </Link>
              <Link
                href="/admin/users"
                className="block rounded-control border border-line px-3 py-2.5 hover:border-ink hover:bg-sand-50"
              >
                <p className="text-sm font-medium">Manage users</p>
                <p className="text-xs text-subtle">Accounts, roles and order history</p>
              </Link>
              <Link
                href="/admin/delivery"
                className="block rounded-control border border-line px-3 py-2.5 hover:border-ink hover:bg-sand-50"
              >
                <p className="text-sm font-medium">Delivery fee</p>
                <p className="text-xs text-subtle">Fees and free-delivery thresholds</p>
              </Link>
              <Link
                href="/"
                className="block rounded-control border border-line px-3 py-2.5 hover:border-ink hover:bg-sand-50"
              >
                <p className="text-sm font-medium">Open the storefront</p>
                <p className="text-xs text-subtle">See the shop as customers do</p>
              </Link>
            </div>
          </Card>

          <Card as="section" className="p-5">
            <h2 className="font-medium">Low stock</h2>
            {lowStock.length === 0 ? (
              <p className="mt-3 text-sm text-subtle">
                {loading ? 'Loading products…' : 'Everything is above its low-stock threshold.'}
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {lowStock.slice(0, 5).map((product) => (
                  <li key={product.id} className="flex items-center justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate text-label">{product.name}</span>
                    <span
                      className={
                        product.stock_quantity <= 0
                          ? 'shrink-0 font-semibold text-danger-600'
                          : 'shrink-0 font-semibold text-accent-700'
                      }
                    >
                      {product.stock_quantity} left
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {lowStock.length > 5 && (
              <Link
                href="/admin/products"
                className="mt-3 inline-block text-xs text-subtle underline hover:text-ink"
              >
                View all {lowStock.length} low-stock products
              </Link>
            )}
          </Card>
        </div>
      </div>
    </AdminLayout>
  );
}
