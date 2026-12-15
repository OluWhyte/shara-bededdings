import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import { fieldLabelClass, Input, Textarea } from '@/components/ui/Field';
import LinkButton from '@/components/ui/LinkButton';
import PageHeader from '@/components/ui/PageHeader';
import Skeleton from '@/components/ui/Skeleton';
import SummaryRow from '@/components/ui/SummaryRow';
import {
  formatPrice,
  notifyCartUpdated,
  toNumber,
  type CartItem,
  type CartTotals,
  type Order
} from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function CheckoutPage() {
  const router = useRouter();
  const { user, loading: authLoading, configured, authedFetch } = useAuth();

  const [items, setItems] = useState<CartItem[]>([]);
  const [totals, setTotals] = useState<CartTotals | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [line1, setLine1] = useState('');
  const [line2, setLine2] = useState('');
  const [city, setCity] = useState('');
  const [region, setRegion] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('');
  const [notes, setNotes] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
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
      setTotals(null);
      return;
    }
    void load();
  }, [user, load]);

  async function placeOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || items.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      const shipping_address = {
        full_name: fullName.trim(),
        phone: phone.trim() || null,
        line1: line1.trim(),
        line2: line2.trim() || null,
        city: city.trim(),
        region: region.trim() || null,
        postal_code: postalCode.trim() || null,
        country: country.trim()
      };
      // Only product ids and quantities are sent. The server prices every line,
      // applies the shipping/tax rules, checks and decrements stock, writes the
      // order and clears the cart in one transaction (public.create_order).
      const result = await authedFetch<{ success: boolean; order: Order }>('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          items: items.map((item) => ({ product_id: item.product_id, quantity: item.quantity })),
          shipping_address,
          email: user.email ?? undefined,
          phone: phone.trim() || undefined,
          notes: notes.trim() || undefined
        })
      });
      notifyCartUpdated();
      await router.push(`/orders?placed=${result.order.id}`);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'Could not place your order.';
      // Stock or cart may have changed while the form was open; refresh the quote.
      await load();
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }

  if (authLoading) {
    return <Skeleton className="mx-auto h-64 max-w-4xl" />;
  }

  if (!user) {
    return (
      <Card className="mx-auto max-w-md px-4 py-12 text-center sm:px-6 sm:py-16">
        <Head>
          <title>Checkout | Shara Beddings</title>
        </Head>
        <h1 className="text-lg font-semibold">Sign in to check out</h1>
        <p className="mt-2 text-sm text-subtle">
          Orders are tied to your account so you can follow their status.
        </p>
        <LinkButton href="/login?next=/checkout" variant="primary" size="cta" className="mt-5">
          {configured ? 'Sign in' : 'Sign in (Supabase not configured)'}
        </LinkButton>
      </Card>
    );
  }

  if (loading && items.length === 0) {
    return <Skeleton className="mx-auto h-64 max-w-4xl" />;
  }

  const shipping = totals ? toNumber(totals.shipping) : 0;

  return (
    <div className="mx-auto max-w-4xl">
      <Head>
        <title>Checkout | Shara Beddings</title>
      </Head>
      <PageHeader title="Checkout" />

      {error && (
        <Alert tone="error" role="alert" className="mt-4">
          {error}
        </Alert>
      )}

      {items.length === 0 ? (
        <EmptyState className="mt-6 px-4 py-12 sm:px-6 sm:py-16">
          <p className="text-muted">There is nothing to check out.</p>
          <Link href="/" className="mt-4 inline-block text-sm font-medium text-ink underline">
            Browse the catalogue
          </Link>
        </EmptyState>
      ) : (
        <form
          onSubmit={(event) => void placeOrder(event)}
          className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5"
        >
          <Card className="min-w-0 space-y-4 p-4 sm:p-5 lg:col-span-3">
            <h2 className="font-medium">Delivery address</h2>
            <label className={fieldLabelClass}>
              Full name
              <Input required value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" placeholder="Ada Obi" />
            </label>
            <label className={fieldLabelClass}>
              Phone (optional)
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" placeholder="+234 800 000 0000" />
            </label>
            <label className={fieldLabelClass}>
              Address line 1
              <Input required value={line1} onChange={(e) => setLine1(e.target.value)} autoComplete="address-line1" placeholder="12 Adeola Street" />
            </label>
            <label className={fieldLabelClass}>
              Address line 2 (optional)
              <Input value={line2} onChange={(e) => setLine2(e.target.value)} autoComplete="address-line2" placeholder="Flat 3" />
            </label>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className={fieldLabelClass}>
                City
                <Input required value={city} onChange={(e) => setCity(e.target.value)} autoComplete="address-level2" placeholder="Lagos" />
              </label>
              <label className={fieldLabelClass}>
                State / region (optional)
                <Input value={region} onChange={(e) => setRegion(e.target.value)} autoComplete="address-level1" placeholder="Lagos" />
              </label>
              <label className={fieldLabelClass}>
                Postal code (optional)
                <Input value={postalCode} onChange={(e) => setPostalCode(e.target.value)} autoComplete="postal-code" placeholder="100001" />
              </label>
              <label className={fieldLabelClass}>
                Country
                <Input required value={country} onChange={(e) => setCountry(e.target.value)} autoComplete="country-name" placeholder="Nigeria" />
              </label>
            </div>
            <label className={fieldLabelClass}>
              Order notes (optional)
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Delivery instructions…" />
            </label>
          </Card>

          <Card as="aside" className="h-fit min-w-0 space-y-3 p-4 sm:p-5 lg:col-span-2">
            <h2 className="font-medium">Order summary</h2>
            <ul className="space-y-2 text-sm">
              {items.map((item) => (
                <li key={item.id} className="flex justify-between gap-3">
                  <span className="min-w-0 break-words text-muted">
                    {item.products?.name ?? 'Unavailable product'} × {item.quantity}
                  </span>
                  <span className="shrink-0">
                    {formatPrice(toNumber(item.products?.price) * item.quantity)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="space-y-1 border-t border-line pt-2 text-sm">
              <SummaryRow label="Subtotal">{formatPrice(totals?.subtotal)}</SummaryRow>
              <SummaryRow label="Shipping">
                {shipping === 0 ? 'Free' : formatPrice(shipping)}
              </SummaryRow>
              <SummaryRow label="Tax">{formatPrice(totals?.tax)}</SummaryRow>
              <SummaryRow
                label="Total"
                emphasis
                className="border-t border-line pt-1 text-base font-semibold"
              >
                {formatPrice(totals?.total)}
              </SummaryRow>
            </div>
            <Button type="submit" variant="primary" size="block" disabled={submitting}>
              {submitting ? 'Placing order…' : 'Place order'}
            </Button>
            <p className="text-xs text-faint">
              Online payment is not connected yet: the order is recorded with payment pending and
              the shop will arrange payment and delivery with you. Totals are recalculated by the
              server when the order is placed.
            </p>
          </Card>
        </form>
      )}
    </div>
  );
}
