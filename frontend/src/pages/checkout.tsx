import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import { Checkbox, fieldLabelClass, Input, Textarea } from '@/components/ui/Field';
import LinkButton from '@/components/ui/LinkButton';
import PageHeader from '@/components/ui/PageHeader';
import Skeleton from '@/components/ui/Skeleton';
import SummaryRow from '@/components/ui/SummaryRow';
import {
  formatPrice,
  notifyCartUpdated,
  startOrderPayment,
  toNumber,
  type CartItem,
  type CartTotals,
  type Me,
  type Order,
  type Profile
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

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [line1, setLine1] = useState('');
  const [line2, setLine2] = useState('');
  const [city, setCity] = useState('');
  const [region, setRegion] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('');
  const [saveAddressToBook, setSaveAddressToBook] = useState(true);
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
      setFirstName('');
      setLastName('');
      setPhone('');
      setLine1('');
      setLine2('');
      setCity('');
      setRegion('');
      setPostalCode('');
      setCountry('');
      setSaveAddressToBook(true);
      setNotes('');
      return;
    }
    void load();
  }, [user, load]);

  // Prefill the delivery contact and default address from the signed-in
  // customer's profile. Only fill fields that are still blank so anything typed
  // before this resolves is never overwritten; every field stays editable.
  useEffect(() => {
    if (!user) return;
    let active = true;
    authedFetch<Me>('/api/me')
      .then((data) => {
        if (!active || !data.profile) return;
        const { first_name, last_name, phone: profilePhone, address: savedAddress } = data.profile;
        setFirstName((current) => current || first_name || '');
        setLastName((current) => current || last_name || '');
        setPhone((current) => current || profilePhone || '');
        if (savedAddress) {
          setLine1((current) => current || savedAddress.line1 || '');
          setLine2((current) => current || savedAddress.line2 || '');
          setCity((current) => current || savedAddress.city || '');
          setRegion((current) => current || savedAddress.region || '');
          setPostalCode((current) => current || savedAddress.postal_code || '');
          setCountry((current) => current || savedAddress.country || '');
        }
      })
      .catch(() => {
        // Profile prefill is a convenience; checkout still works without it.
      });
    return () => {
      active = false;
    };
  }, [user, authedFetch]);

  async function placeOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || items.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      const cleanFirstName = firstName.trim();
      const cleanLastName = lastName.trim();
      const delivery_address = {
        first_name: cleanFirstName,
        last_name: cleanLastName,
        full_name: [cleanFirstName, cleanLastName].filter(Boolean).join(' '),
        phone: phone.trim() || null,
        line1: line1.trim(),
        line2: line2.trim() || null,
        city: city.trim(),
        region: region.trim() || null,
        postal_code: postalCode.trim() || null,
        country: country.trim()
      };
      const result = await authedFetch<{ success: boolean; order: Order }>('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          items: items.map((item) => ({ product_id: item.product_id, quantity: item.quantity })),
          delivery_address,
          email: user.email ?? undefined,
          phone: phone.trim() || undefined,
          notes: notes.trim() || undefined
        })
      });
      notifyCartUpdated();

      if (saveAddressToBook) {
        try {
          await authedFetch<Profile>('/api/me', {
            method: 'PUT',
            body: JSON.stringify({
              address: {
                line1: delivery_address.line1,
                line2: delivery_address.line2,
                city: delivery_address.city,
                region: delivery_address.region,
                postal_code: delivery_address.postal_code,
                country: delivery_address.country
              }
            })
          });
        } catch {
          // The order is already placed; updating the address book is best-effort.
        }
      }

      // ─────────────────────────────────────────────────────────────────────────
      // Payment (Paystack hosted checkout).
      //
      // The order row is already saved. Now ask the API to start hosted checkout
      // (POST /api/orders/:id/pay): it mints a payment reference and returns
      // Paystack's checkout URL for exactly the order total. Paystack sends the
      // shopper back to /orders?reference=…, where the payment is verified
      // server-side before the order turns 'paid'.
      //
      // Payment is the only way an order is completed - there is no manual or
      // WhatsApp fallback. If hosted checkout cannot be started the order stays
      // unpaid and the shopper is sent to "Your orders", where "Pay now" retries
      // it; an order is never confirmed without a verified payment.
      // ─────────────────────────────────────────────────────────────────────────
      const order = result.order;
      const orderRef = order.id.slice(0, 8).toUpperCase();

      try {
        const started = await startOrderPayment(authedFetch, order.id);
        if (started.authorization_url) {
          // Leave the storefront for Paystack's hosted page. Paystack returns
          // the shopper to /orders?reference=…, where the payment is verified.
          window.location.assign(started.authorization_url);
          return;
        }
        throw new Error('The payment page could not be opened. Please try again.');
      } catch (caught) {
        // The order exists, so do not let the shopper think checkout failed:
        // send them to their orders, where "Pay now" retries the payment.
        const problem =
          caught instanceof Error ? caught.message : 'The online payment could not be started.';
        setError(
          `Your order #${orderRef} is saved but not paid yet: ${problem} Use "Pay now" on your orders page to try again.`
        );
        await router.push(`/orders?placed=${order.id}`);
      }
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'Could not place your order.';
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
          <title>Checkout | AffordableComfort</title>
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

  const deliveryFee = totals ? toNumber(totals.delivery_fee) : 0;
  const freeDeliveryThreshold = totals?.free_delivery_threshold ?? null;
  const orderCurrency = totals?.currency ?? items[0]?.products?.currency ?? undefined;

  return (
    <div className="mx-auto max-w-4xl">
      <Head>
        <title>Checkout | AffordableComfort</title>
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
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className={fieldLabelClass}>
                First name
                <Input required value={firstName} onChange={(e) => setFirstName(e.target.value)} autoComplete="given-name" placeholder="Ada" />
              </label>
              <label className={fieldLabelClass}>
                Surname
                <Input required value={lastName} onChange={(e) => setLastName(e.target.value)} autoComplete="family-name" placeholder="Obi" />
              </label>
            </div>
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
            <label className="flex items-start gap-2 text-sm text-muted">
              <Checkbox
                checked={saveAddressToBook}
                onChange={(e) => setSaveAddressToBook(e.target.checked)}
                className="mt-0.5"
              />
              Save this address to my address book for next time
            </label>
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
                    {formatPrice(
                      toNumber(item.products?.price) * item.quantity,
                      item.products?.currency ?? orderCurrency
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <div className="space-y-1 border-t border-line pt-2 text-sm">
              <SummaryRow label="Subtotal">
                {formatPrice(totals?.subtotal, orderCurrency)}
              </SummaryRow>
              <SummaryRow label="Delivery fee">
                {deliveryFee === 0 ? 'Free' : formatPrice(deliveryFee, orderCurrency)}
              </SummaryRow>
              <SummaryRow label="Tax">{formatPrice(totals?.tax, orderCurrency)}</SummaryRow>
              <SummaryRow
                label="Total"
                emphasis
                className="border-t border-line pt-1 text-base font-semibold"
              >
                {formatPrice(totals?.total, orderCurrency)}
              </SummaryRow>
            </div>
            <Button type="submit" variant="primary" size="block" disabled={submitting}>
              {submitting ? 'Placing order…' : 'Place order'}
            </Button>
            <p className="text-xs text-faint">
              After placing your order you will be taken to our secure Paystack checkout to pay by
              card, bank transfer or USSD, then brought back to your orders to confirm it. Your
              order is only confirmed once that payment succeeds.
              {freeDeliveryThreshold !== null && freeDeliveryThreshold > 0
                ? ` Free delivery on orders of ${formatPrice(freeDeliveryThreshold, orderCurrency)} or more.`
                : ''}
            </p>
          </Card>
        </form>
      )}
    </div>
  );
}
