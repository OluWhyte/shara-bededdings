import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { fieldLabelClass, Input } from '@/components/ui/Field';
import LinkButton from '@/components/ui/LinkButton';
import Skeleton from '@/components/ui/Skeleton';
import { type Me, type Profile } from '@/lib/api';
import { useAuth } from '@/lib/auth';

type Section = 'overview' | 'profile' | 'address';

type AddressForm = {
  line1: string;
  line2: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
};

const EMPTY_ADDRESS_FORM: AddressForm = {
  line1: '',
  line2: '',
  city: '',
  region: '',
  postalCode: '',
  country: ''
};

function addressFormFromProfile(profile: Profile | null): AddressForm {
  const saved = profile?.address;
  return {
    line1: saved?.line1 ?? '',
    line2: saved?.line2 ?? '',
    city: saved?.city ?? '',
    region: saved?.region ?? '',
    postalCode: saved?.postal_code ?? '',
    country: saved?.country ?? ''
  };
}

const NAV_ITEMS: { id: Section; label: string; icon: React.ReactNode }[] = [
  {
    id: 'overview',
    label: 'My account',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0" aria-hidden>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
      </svg>
    ),
  },
  {
    id: 'profile',
    label: 'Account management',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0" aria-hidden>
        <path d="M12 20h9" /><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
      </svg>
    ),
  },
  {
    id: 'address',
    label: 'Address book',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0" aria-hidden>
        <path d="M12 22s-8-4.5-8-11.8A8 8 0 0 1 12 2a8 8 0 0 1 8 8.2c0 7.3-8 11.8-8 11.8z" />
        <circle cx="12" cy="10" r="3" />
      </svg>
    ),
  },
];

export default function AccountPage() {
  const router = useRouter();
  const { user, loading: authLoading, configured, signOut, authedFetch } = useAuth();
  const [section, setSection] = useState<Section>('overview');

  const [me, setMe] = useState<Me | null>(null);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [addressForm, setAddressForm] = useState<AddressForm>(EMPTY_ADDRESS_FORM);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Set by the sign-up flow (`?welcome=1`); dismissed as soon as the customer
  // acts on it, so it never becomes permanent furniture on the page.
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await authedFetch<Me>('/api/me');
      setMe(data);
      setFirstName(data.profile?.first_name ?? '');
      setLastName(data.profile?.last_name ?? '');
      setPhone(data.profile?.phone ?? '');
      setAddressForm(addressFormFromProfile(data.profile));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load your account.');
    } finally {
      setLoading(false);
    }
  }, [authedFetch]);

  useEffect(() => {
    if (!user) {
      setMe(null);
      setAddressForm(EMPTY_ADDRESS_FORM);
      return;
    }
    void load();
  }, [user, load]);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null); setNotice(null);
    const first = firstName.trim();
    const last = lastName.trim();
    if (!first) { setError('Enter your first name.'); return; }
    if (!last) { setError('Enter your surname.'); return; }
    setSaving(true);
    try {
      await authedFetch<Profile>('/api/me', {
        method: 'PUT',
        body: JSON.stringify({ first_name: first, last_name: last, phone: phone.trim() }),
      });
      const fresh = await authedFetch<Me>('/api/me');
      setMe(fresh);
      setFirstName(fresh.profile?.first_name ?? first);
      setLastName(fresh.profile?.last_name ?? last);
      setPhone(fresh.profile?.phone ?? phone.trim());
      setNotice('Profile updated.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  }

  async function saveAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null); setNotice(null);
    const line1 = addressForm.line1.trim();
    const line2 = addressForm.line2.trim();
    const city = addressForm.city.trim();
    const region = addressForm.region.trim();
    const postalCode = addressForm.postalCode.trim();
    const country = addressForm.country.trim();
    if (!line1) { setError('Enter your street address.'); return; }
    if (!city) { setError('Enter your city.'); return; }
    if (!country) { setError('Enter your country.'); return; }
    setSaving(true);
    try {
      await authedFetch<Profile>('/api/me', {
        method: 'PUT',
        body: JSON.stringify({
          address: {
            line1,
            line2: line2 || null,
            city,
            region: region || null,
            postal_code: postalCode || null,
            country
          }
        })
      });
      const fresh = await authedFetch<Me>('/api/me');
      setMe(fresh);
      setAddressForm(addressFormFromProfile(fresh.profile));
      setNotice('Address saved.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save your address.');
    } finally {
      setSaving(false);
    }
  }

  const savedAddress = me?.profile?.address ?? null;
  const showWelcome =
    router.query.welcome === '1' && !welcomeDismissed && section === 'overview';

  if (authLoading) return <Skeleton className="mx-auto h-64 max-w-5xl" />;

  if (!user) {
    return (
      <Card className="mx-auto max-w-md px-4 py-12 text-center sm:px-6 sm:py-16">
        <Head><title>My account | AffordableComfort</title></Head>
        <h1 className="text-lg font-semibold">Sign in to view your account</h1>
        <p className="mt-2 text-sm text-subtle">Your profile, cart and orders are tied to your account.</p>
        <LinkButton href="/login?next=/account" variant="primary" size="cta" className="mt-5">
          {configured ? 'Sign in' : 'Sign in (Supabase not configured)'}
        </LinkButton>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-5xl">
      <Head><title>My account | AffordableComfort</title></Head>

      <div className="flex flex-col gap-6 sm:flex-row sm:items-start">

        {/* ── Sidebar ── */}
        <aside className="w-full shrink-0 sm:w-56">
          <Card className="overflow-hidden p-0">
            {/* User header */}
            <div className="border-b border-line bg-[#5a1a2a]/8 px-4 py-4">
              <p className="text-xs text-muted">Signed in as</p>
              <p className="mt-0.5 truncate text-sm font-semibold text-ink">{me?.profile?.full_name || user.email}</p>
            </div>
            {/* Nav */}
            <nav className="p-2">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => { setSection(item.id); setError(null); setNotice(null); }}
                  className={`flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-sm transition-colors ${
                    section === item.id
                      ? 'bg-[#5a1a2a]/8 font-semibold text-[#5a1a2a]'
                      : 'text-muted hover:bg-canvas hover:text-ink'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
              <div className="mt-2 border-t border-line pt-2">
                <Link href="/orders" className="flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-sm text-muted transition-colors hover:bg-canvas hover:text-ink">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0" aria-hidden>
                    <path d="M21 10V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7" />
                    <polyline points="16 2 16 8 19 8" />
                    <circle cx="18" cy="18" r="3" />
                    <path d="m22 22-1.5-1.5" />
                  </svg>
                  Orders
                </Link>
                <Link href="/cart" className="flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-sm text-muted transition-colors hover:bg-canvas hover:text-ink">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0" aria-hidden>
                    <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" />
                    <line x1="3" y1="6" x2="21" y2="6" />
                    <path d="M16 10a4 4 0 0 1-8 0" />
                  </svg>
                  Cart
                </Link>
              </div>
              <div className="mt-2 border-t border-line pt-2">
                <button
                  type="button"
                  onClick={() => void signOut().then(() => router.push('/'))}
                  className="flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-sm text-muted transition-colors hover:bg-canvas hover:text-ink"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0" aria-hidden>
                    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                    <polyline points="16 17 21 12 16 7" />
                    <line x1="21" y1="12" x2="9" y2="12" />
                  </svg>
                  Sign out
                </button>
              </div>
            </nav>
          </Card>
        </aside>

        {/* ── Main content ── */}
        <div className="min-w-0 flex-1">
          {showWelcome && (
            <Card tone="success" className="mb-5 p-5">
              <h2 className="text-base font-semibold text-ink">
                Welcome{me?.profile?.first_name ? `, ${me.profile.first_name}` : ''} — your account is ready.
              </h2>
              <p className="mt-1 text-sm text-muted">
                Your cart and orders are saved to this account and wait for you here. Add a
                delivery address to speed up checkout, or head straight to the catalogue.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <LinkButton href="/products" variant="primary" size="cta">
                  Start shopping
                </LinkButton>
                <Button
                  variant="outline"
                  size="cta"
                  onClick={() => {
                    setWelcomeDismissed(true);
                    setSection('address');
                  }}
                >
                  Add delivery address
                </Button>
              </div>
            </Card>
          )}
          {error && <Alert tone="error" role="alert" className="mb-4">{error}</Alert>}
          {notice && <Alert tone="success" role="status" className="mb-4">{notice}</Alert>}

          {/* Overview */}
          {section === 'overview' && (
            <div>
              <h1 className="mb-5 text-xl font-semibold text-ink">Account Overview</h1>
              {loading ? (
                <Skeleton className="h-40" />
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Card className="p-5">
                    <h2 className="text-xs font-semibold uppercase tracking-wide text-faint">Account details</h2>
                    <p className="mt-3 font-medium text-ink">{me?.profile?.full_name || '—'}</p>
                    <p className="text-sm text-muted">{user.email}</p>
                    {me?.profile?.phone && <p className="text-sm text-muted">{me.profile.phone}</p>}
                    <button
                      type="button"
                      onClick={() => setSection('profile')}
                      className="mt-3 text-xs font-medium text-[#5a1a2a] hover:underline"
                    >
                      Edit details →
                    </button>
                  </Card>
                  <Card className="p-5">
                    <h2 className="text-xs font-semibold uppercase tracking-wide text-faint">Address book</h2>
                    {savedAddress ? (
                      <>
                        <p className="mt-3 text-sm text-muted">{savedAddress.line1}</p>
                        {savedAddress.line2 && <p className="text-sm text-muted">{savedAddress.line2}</p>}
                        <p className="text-sm text-muted">
                          {[savedAddress.city, savedAddress.region, savedAddress.postal_code]
                            .filter(Boolean)
                            .join(', ')}
                        </p>
                        <p className="text-sm text-muted">{savedAddress.country}</p>
                      </>
                    ) : (
                      <p className="mt-3 text-sm text-subtle">No default address saved yet.</p>
                    )}
                    <button
                      type="button"
                      onClick={() => setSection('address')}
                      className="mt-3 text-xs font-medium text-[#5a1a2a] hover:underline"
                    >
                      {savedAddress ? 'Edit address →' : 'Add address →'}
                    </button>
                  </Card>
                  <Card className="flex flex-col p-5">
                    <h2 className="text-xs font-semibold uppercase tracking-wide text-faint">Your orders</h2>
                    <p className="mt-3 flex-1 text-sm text-subtle">Track your deliveries and view past purchases.</p>
                    <LinkButton href="/orders" variant="outline" className="mt-4 self-start">
                      View orders
                    </LinkButton>
                  </Card>
                  <Card className="flex flex-col p-5">
                    <h2 className="text-xs font-semibold uppercase tracking-wide text-faint">Cart</h2>
                    <p className="mt-3 flex-1 text-sm text-subtle">Review the items you have saved for checkout.</p>
                    <LinkButton href="/cart" variant="outline" className="mt-4 self-start">
                      Open cart
                    </LinkButton>
                  </Card>
                </div>
              )}
            </div>
          )}

          {/* Profile / Account management */}
          {section === 'profile' && (
            <div>
              <h1 className="mb-5 text-xl font-semibold text-ink">Account management</h1>
              {loading ? (
                <Skeleton className="h-64" />
              ) : (
                <Card as="form" onSubmit={(e) => void saveProfile(e)} className="space-y-4 p-5 sm:p-6">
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
                  <div>
                    <span className={fieldLabelClass}>Email</span>
                    <p className="mt-1 break-words rounded-control border border-line bg-canvas px-3 py-2 text-sm text-muted">{user.email}</p>
                    <p className="mt-1 text-xs text-faint">Email cannot be changed here.</p>
                  </div>
                  <Button type="submit" variant="primary" size="cta" disabled={saving}>
                    {saving ? 'Saving…' : 'Save changes'}
                  </Button>
                </Card>
              )}
            </div>
          )}

          {/* Address book */}
          {section === 'address' && (
            <div>
              <h1 className="mb-5 text-xl font-semibold text-ink">Address book</h1>
              <Card as="form" onSubmit={(e) => void saveAddress(e)} className="space-y-4 p-5 sm:p-6">
                <p className="text-sm text-subtle">
                  Your default delivery address is saved to your account and pre-fills checkout. You can still edit it in checkout for an individual order.
                </p>
                <label className={fieldLabelClass}>
                  Address line 1
                  <Input
                    required
                    value={addressForm.line1}
                    onChange={(e) => setAddressForm((current) => ({ ...current, line1: e.target.value }))}
                    autoComplete="address-line1"
                    placeholder="12 Adesanya Street"
                  />
                </label>
                <label className={fieldLabelClass}>
                  Address line 2 (optional)
                  <Input
                    value={addressForm.line2}
                    onChange={(e) => setAddressForm((current) => ({ ...current, line2: e.target.value }))}
                    autoComplete="address-line2"
                    placeholder="Flat 3"
                  />
                </label>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className={fieldLabelClass}>
                    City
                    <Input
                      required
                      value={addressForm.city}
                      onChange={(e) => setAddressForm((current) => ({ ...current, city: e.target.value }))}
                      autoComplete="address-level2"
                      placeholder="Osogbo"
                    />
                  </label>
                  <label className={fieldLabelClass}>
                    State / region (optional)
                    <Input
                      value={addressForm.region}
                      onChange={(e) => setAddressForm((current) => ({ ...current, region: e.target.value }))}
                      autoComplete="address-level1"
                      placeholder="Osun"
                    />
                  </label>
                  <label className={fieldLabelClass}>
                    Postal code (optional)
                    <Input
                      value={addressForm.postalCode}
                      onChange={(e) => setAddressForm((current) => ({ ...current, postalCode: e.target.value }))}
                      autoComplete="postal-code"
                      placeholder="230001"
                    />
                  </label>
                  <label className={fieldLabelClass}>
                    Country
                    <Input
                      required
                      value={addressForm.country}
                      onChange={(e) => setAddressForm((current) => ({ ...current, country: e.target.value }))}
                      autoComplete="country-name"
                      placeholder="Nigeria"
                    />
                  </label>
                </div>
                <Button type="submit" variant="primary" size="cta" disabled={saving}>
                  {saving ? 'Saving…' : 'Save address'}
                </Button>
              </Card>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
