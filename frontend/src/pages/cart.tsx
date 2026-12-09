import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { formatPrice, toNumber, type CartItem } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function CartPage() {
  const { user, loading: authLoading, authedFetch } = useAuth();

  const [items, setItems] = useState<CartItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(await authedFetch<CartItem[]>('/api/cart'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load your cart.');
    } finally {
      setLoading(false);
    }
  }, [authedFetch]);

  useEffect(() => {
    if (!user) {
      setItems([]);
      return;
    }
    void load();
  }, [user, load]);

  async function setQuantity(item: CartItem, quantity: number) {
    setBusyId(item.id);
    setError(null);
    try {
      if (quantity < 1) {
        await authedFetch(`/api/cart/${item.id}`, { method: 'DELETE' });
      } else {
        await authedFetch(`/api/cart/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ quantity })
        });
      }
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not update that item.');
    } finally {
      setBusyId(null);
    }
  }

  if (authLoading) {
    return <div className="h-64 animate-pulse rounded-xl border border-stone-200 bg-white" />;
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-md rounded-xl border border-stone-200 bg-white px-6 py-16 text-center">
        <h1 className="text-lg font-semibold">Sign in to see your cart</h1>
        <p className="mt-2 text-sm text-stone-500">
          Carts are private to each account, so nothing is stored on this device.
        </p>
        <Link
          href="/login?next=/cart"
          className="mt-5 inline-block rounded-lg bg-stone-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-stone-700"
        >
          Sign in
        </Link>
      </div>
    );
  }

  if (loading && items.length === 0) {
    return <div className="h-64 animate-pulse rounded-xl border border-stone-200 bg-white" />;
  }

  const subtotal = items.reduce(
    (total, item) => total + toNumber(item.products?.price) * item.quantity,
    0
  );

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-2xl font-semibold tracking-tight">Your cart</h1>

      {error && (
        <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}

      {items.length === 0 ? (
        <div className="mt-6 rounded-xl border border-dashed border-stone-300 bg-white px-6 py-16 text-center">
          <p className="text-stone-600">Your cart is empty.</p>
          <Link href="/" className="mt-4 inline-block text-sm font-medium underline">
            Browse the catalogue
          </Link>
        </div>
      ) : (
        <>
          <ul className="mt-6 divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-200 bg-white">
            {items.map((item) => {
              const product = item.products;
              const unitPrice = toNumber(product?.price);
              return (
                <li key={item.id} className="flex flex-wrap items-center gap-4 p-4">
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-stone-100">
                    {product?.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={product.image_url}
                        alt={product.name}
                        className="h-full w-full object-cover"
                      />
                    ) : null}
                  </div>

                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/product/${product?.slug ?? ''}`}
                      className="font-medium hover:underline"
                    >
                      {product?.name ?? 'Unavailable product'}
                    </Link>
                    <p className="text-sm text-stone-500">{formatPrice(unitPrice)} each</p>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void setQuantity(item, item.quantity - 1)}
                      disabled={busyId === item.id}
                      aria-label="Decrease quantity"
                      className="h-8 w-8 rounded-md border border-stone-300 text-sm hover:bg-stone-100 disabled:opacity-50"
                    >
                      −
                    </button>
                    <span className="w-8 text-center text-sm font-medium">{item.quantity}</span>
                    <button
                      type="button"
                      onClick={() => void setQuantity(item, item.quantity + 1)}
                      disabled={busyId === item.id}
                      aria-label="Increase quantity"
                      className="h-8 w-8 rounded-md border border-stone-300 text-sm hover:bg-stone-100 disabled:opacity-50"
                    >
                      +
                    </button>
                  </div>

                  <div className="w-24 text-right font-semibold">
                    {formatPrice(unitPrice * item.quantity)}
                  </div>

                  <button
                    type="button"
                    onClick={() => void setQuantity(item, 0)}
                    disabled={busyId === item.id}
                    className="text-sm text-stone-400 hover:text-red-600 disabled:opacity-50"
                  >
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-stone-200 bg-white p-4">
            <div>
              <p className="text-sm text-stone-500">Subtotal</p>
              <p className="text-xl font-semibold">{formatPrice(subtotal)}</p>
            </div>
            <button
              type="button"
              disabled
              title="Checkout is the next piece to build (POST /api/orders)."
              className="cursor-not-allowed rounded-lg bg-stone-900 px-5 py-2.5 text-sm font-medium text-white opacity-50"
            >
              Checkout (not built yet)
            </button>
          </div>

          <p className="mt-3 text-xs text-stone-400">
            Tax and shipping are calculated server-side when the order is created; the API never
            trusts prices sent by the browser.
          </p>
        </>
      )}
    </div>
  );
}
