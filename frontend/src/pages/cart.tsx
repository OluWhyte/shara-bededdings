import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import Head from 'next/head';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import LinkButton from '@/components/ui/LinkButton';
import PageHeader from '@/components/ui/PageHeader';
import Skeleton from '@/components/ui/Skeleton';
import SummaryRow from '@/components/ui/SummaryRow';
import {
  formatPrice,
  notifyCartUpdated,
  toNumber,
  type CartItem,
  type CartTotals
} from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function CartPage() {
  const { user, loading: authLoading, authedFetch } = useAuth();

  const [items, setItems] = useState<CartItem[]>([]);
  const [totals, setTotals] = useState<CartTotals | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // The API's quote endpoint applies the same delivery-fee/tax rules that
      // create_order will use, so the cart never shows a total the server would
      // disagree with.
      const [nextItems, nextTotals] = await Promise.all([
        authedFetch<CartItem[]>('/api/cart'),
        authedFetch<CartTotals>('/api/cart/totals')
      ]);
      setItems(nextItems);
      setTotals(nextTotals);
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
      notifyCartUpdated();
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not update that item.');
    } finally {
      setBusyId(null);
    }
  }

  if (authLoading) {
    return <Skeleton className="h-64" />;
  }

  if (!user) {
    return (
      <Card className="mx-auto max-w-md px-4 py-12 text-center sm:px-6 sm:py-16">
        <h1 className="text-lg font-semibold">Sign in to see your cart</h1>
        <p className="mt-2 text-sm text-subtle">
          Carts are private to each account, so nothing is stored on this device.
        </p>
        <LinkButton href="/login?next=/cart" variant="primary" size="cta" className="mt-5">
          Sign in
        </LinkButton>
        <p className="mt-4 text-sm text-subtle">
          <Link href="/products" className="font-medium text-ink underline underline-offset-2">
            Continue shopping
          </Link>
        </p>
      </Card>
    );
  }

  if (loading && items.length === 0) {
    return <Skeleton className="h-64" />;
  }

  const subtotal = items.reduce(
    (total, item) => total + toNumber(item.products?.price) * item.quantity,
    0
  );

  const deliveryFee = totals ? toNumber(totals.delivery_fee) : 0;
  const threshold = totals?.free_delivery_threshold ?? null;
  const cartCurrency = totals?.currency ?? items[0]?.products?.currency ?? undefined;

  return (
    <div className="mx-auto max-w-3xl">
      <Head>
        <title>Your cart | AffordableComfort</title>
      </Head>
      <PageHeader title="Your cart" />

      {error && (
        <Alert tone="error" role="alert" className="mt-4">
          {error}
        </Alert>
      )}

      {items.length === 0 ? (
        <EmptyState className="mt-6 px-4 py-12 sm:px-6 sm:py-16">
          <p className="text-muted">Your cart is empty.</p>
          <LinkButton href="/products" variant="primary" size="cta" className="mt-4">
            Continue shopping
          </LinkButton>
        </EmptyState>
      ) : (
        <>
          <Card as="ul" className="mt-6 divide-y divide-line overflow-hidden">
            {items.map((item) => {
              const product = item.products;
              const unitPrice = toNumber(product?.price);
              return (
                <li
                  key={item.id}
                  className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-3 p-4 sm:flex sm:flex-wrap sm:gap-4"
                >
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-control bg-canvas">
                    {product?.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={product.image_url}
                        alt={product.name}
                        className="h-full w-full object-cover"
                      />
                    ) : null}
                  </div>

                  <div className="min-w-0 sm:flex-1">
                    <Link
                      href={`/product/${product?.slug ?? ''}`}
                      className="break-words font-medium hover:underline"
                    >
                      {product?.name ?? 'Unavailable product'}
                    </Link>
                    <p className="text-sm text-subtle">
                      {formatPrice(unitPrice, product?.currency)} each
                    </p>
                  </div>

                  <div className="col-span-2 flex flex-wrap items-center gap-3 sm:contents">
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => void setQuantity(item, item.quantity - 1)}
                        disabled={busyId === item.id}
                        aria-label="Decrease quantity"
                      >
                        −
                      </Button>
                      <span className="w-8 text-center text-sm font-medium">{item.quantity}</span>
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => void setQuantity(item, item.quantity + 1)}
                        disabled={busyId === item.id}
                        aria-label="Increase quantity"
                      >
                        +
                      </Button>
                    </div>

                    <div className="ml-auto w-24 shrink-0 text-right font-semibold sm:ml-0">
                      {formatPrice(unitPrice * item.quantity, product?.currency)}
                    </div>

                    <Button
                      variant="danger-ghost"
                      className="w-full sm:w-auto"
                      onClick={() => void setQuantity(item, 0)}
                      disabled={busyId === item.id}
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              );
            })}
          </Card>

          <Card className="mt-6 flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="w-full min-w-0 space-y-1 text-sm sm:w-auto sm:min-w-[12rem]">
              <SummaryRow label="Subtotal">
                {formatPrice(totals ? toNumber(totals.subtotal) : subtotal, cartCurrency)}
              </SummaryRow>
              <SummaryRow label="Delivery fee">
                {deliveryFee === 0 ? 'Free' : formatPrice(deliveryFee, cartCurrency)}
              </SummaryRow>
              <SummaryRow label="Tax">{formatPrice(totals?.tax, cartCurrency)}</SummaryRow>
              <SummaryRow
                label="Total"
                emphasis
                className="border-t border-line pt-1 text-base font-semibold"
              >
                {formatPrice(totals?.total ?? subtotal, cartCurrency)}
              </SummaryRow>
            </div>
            <LinkButton
              href="/checkout"
              variant="primary"
              size="cta"
              className="w-full sm:w-auto"
            >
              Checkout
            </LinkButton>
          </Card>

          <p className="mt-3 text-xs text-faint">
            Totals come from the API, which prices every line from the products table and applies
            the database&apos;s delivery-fee and tax rules. Prices sent by the browser are never trusted.
            {threshold !== null && threshold > 0
              ? ` Free delivery on orders of ${formatPrice(threshold, cartCurrency)} or more.`
              : ''}
          </p>
        </>
      )}
    </div>
  );
}
