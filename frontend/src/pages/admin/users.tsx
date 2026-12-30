import { useCallback, useEffect, useState, type FormEvent } from 'react';
import AdminLayout from '@/components/admin/AdminLayout';
import AdminToast from '@/components/admin/AdminToast';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import { fieldLabelClass, Input, Select } from '@/components/ui/Field';
import Skeleton from '@/components/ui/Skeleton';
import {
  formatPrice,
  toNumber,
  type AdminUser,
  type AdminUserDetail
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { describeError, formError, type FriendlyError } from '@/lib/errors';
import { lineName } from '@/lib/orderLine';
import { orderStatusTone, paymentStatusTone } from '@/lib/status';

const USER_ROLES = ['customer', 'admin'];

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

function addressFormFromDetail(detail: AdminUserDetail): AddressForm {
  const saved = detail.profile?.address ?? detail.user.address;
  return {
    line1: saved?.line1 ?? '',
    line2: saved?.line2 ?? '',
    city: saved?.city ?? '',
    region: saved?.region ?? '',
    postalCode: saved?.postal_code ?? '',
    country: saved?.country ?? ''
  };
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
}

function formatDateTime(value: string | null): string {
  if (!value) return 'never';
  return new Date(value).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function ReviewStars({ rating }: { rating: number }) {
  const stars = Math.max(0, Math.min(5, Math.trunc(rating)));
  return (
    <span aria-label={`${stars} out of 5`} className="text-sm leading-none text-accent-500">
      {'★'.repeat(stars)}
      <span className="text-sand-300">{'★'.repeat(5 - stars)}</span>
    </span>
  );
}

type DetailPanelProps = {
  detail: AdminUserDetail;
  /** True when the account being viewed is the signed-in admin. */
  isSelf: boolean;
  authedFetch: <T>(path: string, init?: RequestInit) => Promise<T>;
  /** Reloads the list card and this panel after a profile or role change. */
  onChanged: () => Promise<void>;
};

function UserHistoryPanel({ detail, isSelf, authedFetch, onChanged }: DetailPanelProps) {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [addressForm, setAddressForm] = useState<AddressForm>(EMPTY_ADDRESS_FORM);
  const [roleDraft, setRoleDraft] = useState('customer');
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingRole, setSavingRole] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Re-fill the form whenever fresh detail arrives (first open, or after a
  // save refetches the account).
  useEffect(() => {
    setFirstName(detail.profile?.first_name ?? detail.user.first_name ?? '');
    setLastName(detail.profile?.last_name ?? detail.user.last_name ?? '');
    setPhone(detail.profile?.phone ?? detail.user.phone ?? '');
    setAddressForm(addressFormFromDetail(detail));
    setRoleDraft(detail.user.role === 'admin' ? 'admin' : 'customer');
  }, [detail]);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    const first = firstName.trim();
    const last = lastName.trim();
    const line1 = addressForm.line1.trim();
    const line2 = addressForm.line2.trim();
    const city = addressForm.city.trim();
    const region = addressForm.region.trim();
    const postalCode = addressForm.postalCode.trim();
    const country = addressForm.country.trim();

    if (!first) {
      setError(formError('Enter a first name.'));
      return;
    }
    if (!last) {
      setError(formError('Enter a surname.'));
      return;
    }
    // The address is optional, but once any line is filled it must be complete.
    const wantsAddress = Boolean(line1 || line2 || city || region || postalCode || country);
    if (wantsAddress && (!line1 || !city || !country)) {
      setError(
        formError(
          'A saved address needs a street, a city and a country. Clear every address field to remove it.'
        )
      );
      return;
    }

    setSavingProfile(true);
    try {
      await authedFetch(`/api/admin/users/${detail.user.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          first_name: first,
          last_name: last,
          phone: phone.trim(),
          address: wantsAddress
            ? {
                line1,
                line2: line2 || null,
                city,
                region: region || null,
                postal_code: postalCode || null,
                country
              }
            : null
        })
      });
      await onChanged();
      setNotice('Profile updated.');
    } catch (caught) {
      setError(describeError(caught, 'Could not save the profile.'));
    } finally {
      setSavingProfile(false);
    }
  }

  async function saveRole() {
    setError(null);
    setNotice(null);
    setSavingRole(true);
    try {
      await authedFetch(`/api/admin/users/${detail.user.id}/role`, {
        method: 'PUT',
        body: JSON.stringify({ role: roleDraft })
      });
      await onChanged();
      setNotice(
        `Role updated to ${roleDraft}. The user must sign out and back in before the new role takes effect.`
      );
    } catch (caught) {
      setError(describeError(caught, 'Could not update the role.'));
    } finally {
      setSavingRole(false);
    }
  }

  const currentRole = detail.user.role === 'admin' ? 'admin' : 'customer';
  const roleChanged = roleDraft !== currentRole;

  return (
    <div className="space-y-4">
      <AdminToast
        error={error}
        notice={notice}
        onDismissError={() => setError(null)}
        onDismissNotice={() => setNotice(null)}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <section>
          <h3 className="text-sm font-semibold">Account</h3>
          <dl className="mt-2 space-y-1.5 text-sm">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <dt className="w-24 shrink-0 text-faint">Email</dt>
              <dd className="min-w-0 break-words">
                {detail.user.email ?? 'No email on file'}{' '}
                {detail.user.email_confirmed ? (
                  <Badge tone="success">Verified</Badge>
                ) : (
                  <Badge tone="warning">Not verified</Badge>
                )}
              </dd>
            </div>
            <div className="flex items-center gap-2">
              <dt className="w-24 shrink-0 text-faint">Role</dt>
              <dd>
                <Badge tone={detail.user.role === 'admin' ? 'info' : 'neutral'}>
                  {detail.user.role}
                </Badge>
              </dd>
            </div>
            <div className="flex items-center gap-2">
              <dt className="w-24 shrink-0 text-faint">Joined</dt>
              <dd>{formatDate(detail.user.created_at)}</dd>
            </div>
            <div className="flex items-center gap-2">
              <dt className="w-24 shrink-0 text-faint">Last sign-in</dt>
              <dd>{formatDateTime(detail.user.last_sign_in_at)}</dd>
            </div>
            <div className="flex items-center gap-2">
              <dt className="w-24 shrink-0 text-faint">Orders</dt>
              <dd>
                {detail.orders.length}
                {detail.user.last_order_at
                  ? ` · last ${formatDate(detail.user.last_order_at)}`
                  : ''}
              </dd>
            </div>
          </dl>
        </section>

        <section>
          <h3 className="text-sm font-semibold">Role</h3>
          <p className="mt-1 text-xs text-subtle">
            Admins can open this panel and change products, orders, delivery settings, the
            landing page and other users. A new role reaches the user at their next sign-in.
          </p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="min-w-0">
              <span className={fieldLabelClass}>Access level</span>
              <Select
                value={roleDraft}
                onChange={(event) => setRoleDraft(event.target.value)}
                disabled={isSelf || savingRole}
              >
                {USER_ROLES.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            </label>
            <Button
              variant="primary"
              size="md"
              onClick={() => void saveRole()}
              disabled={isSelf || savingRole || !roleChanged}
            >
              {savingRole ? 'Saving…' : 'Update role'}
            </Button>
          </div>
          {isSelf && (
            <p className="mt-2 text-xs text-subtle">
              This is your own account, so its role cannot be changed here. Promote another
              admin first if you need to hand over.
            </p>
          )}
        </section>
      </div>

      <form onSubmit={saveProfile} className="border-t border-line pt-4">
        <h3 className="text-sm font-semibold">Profile details</h3>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <label className="min-w-0">
            <span className={fieldLabelClass}>First name</span>
            <Input value={firstName} onChange={(event) => setFirstName(event.target.value)} />
          </label>
          <label className="min-w-0">
            <span className={fieldLabelClass}>Surname</span>
            <Input value={lastName} onChange={(event) => setLastName(event.target.value)} />
          </label>
          <label className="min-w-0 sm:col-span-2">
            <span className={fieldLabelClass}>Phone</span>
            <Input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="e.g. 0801 234 5678"
            />
          </label>
        </div>

        <h4 className="mt-4 text-sm font-semibold">Saved delivery address</h4>
        <p className="text-xs text-subtle">Optional. Clear every field to remove the address.</p>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <label className="min-w-0 sm:col-span-2">
            <span className={fieldLabelClass}>Street address</span>
            <Input
              value={addressForm.line1}
              onChange={(event) =>
                setAddressForm((current) => ({ ...current, line1: event.target.value }))
              }
            />
          </label>
          <label className="min-w-0 sm:col-span-2">
            <span className={fieldLabelClass}>Apartment, suite, etc. (optional)</span>
            <Input
              value={addressForm.line2}
              onChange={(event) =>
                setAddressForm((current) => ({ ...current, line2: event.target.value }))
              }
            />
          </label>
          <label className="min-w-0">
            <span className={fieldLabelClass}>City</span>
            <Input
              value={addressForm.city}
              onChange={(event) =>
                setAddressForm((current) => ({ ...current, city: event.target.value }))
              }
            />
          </label>
          <label className="min-w-0">
            <span className={fieldLabelClass}>State / region</span>
            <Input
              value={addressForm.region}
              onChange={(event) =>
                setAddressForm((current) => ({ ...current, region: event.target.value }))
              }
            />
          </label>
          <label className="min-w-0">
            <span className={fieldLabelClass}>Postal code</span>
            <Input
              value={addressForm.postalCode}
              onChange={(event) =>
                setAddressForm((current) => ({ ...current, postalCode: event.target.value }))
              }
            />
          </label>
          <label className="min-w-0">
            <span className={fieldLabelClass}>Country</span>
            <Input
              value={addressForm.country}
              onChange={(event) =>
                setAddressForm((current) => ({ ...current, country: event.target.value }))
              }
            />
          </label>
        </div>

        <Button type="submit" variant="primary" size="md" className="mt-3" disabled={savingProfile}>
          {savingProfile ? 'Saving…' : 'Save profile'}
        </Button>
      </form>

      <section className="border-t border-line pt-4">
        <h3 className="text-sm font-semibold">Order history</h3>
        {detail.orders.length === 0 ? (
          <p className="mt-2 text-sm text-subtle">No orders yet.</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {detail.orders.map((order) => (
              <li key={order.id} className="rounded-control border border-line p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">Order {order.id.slice(0, 8)}</p>
                    <p className="break-words text-xs text-faint">
                      {formatDateTime(order.created_at)}
                      {order.phone ? ` · ${order.phone}` : ''}
                    </p>
                  </div>
                  <p className="shrink-0 text-sm font-semibold">
                    {formatPrice(order.total, order.currency)}
                  </p>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <Badge tone={paymentStatusTone(order.payment_status)}>
                    {order.payment_status}
                  </Badge>
                  <Badge tone={orderStatusTone(order.status)}>{order.status}</Badge>
                </div>
                <ul className="mt-2 divide-y divide-sand-100 text-sm">
                  {(order.order_items ?? []).map((item) => (
                    <li key={item.id} className="flex justify-between gap-4 py-1">
                      <span className="min-w-0 break-words text-muted">
                        {lineName(item, 'Product no longer available')}
                        {item.products?.deleted && (
                          <span className="ml-2 text-xs text-faint">no longer sold</span>
                        )}{' '}
                        × {item.quantity}
                      </span>
                      <span className="shrink-0">
                        {formatPrice(toNumber(item.price) * item.quantity, order.currency)}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 flex justify-between gap-4 text-xs text-faint">
                  <span>Delivery fee</span>
                  <span>{formatPrice(order.delivery_fee, order.currency)}</span>
                </p>
                {order.notes && (
                  <p className="mt-1 break-words text-xs text-subtle">Notes: {order.notes}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="border-t border-line pt-4">
        <h3 className="text-sm font-semibold">Reviews</h3>
        {detail.reviews.length === 0 ? (
          <p className="mt-2 text-sm text-subtle">No reviews written.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {detail.reviews.map((review) => (
              <li key={review.id} className="rounded-control border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 break-words font-medium">
                    {review.products?.name ?? 'Product removed'}
                  </p>
                  <span className="shrink-0 text-xs text-faint">
                    {formatDate(review.created_at)}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <ReviewStars rating={review.rating} />
                  {review.verified_purchase && <Badge tone="success">Verified purchase</Badge>}
                </div>
                {review.title && <p className="mt-1 font-medium">{review.title}</p>}
                {review.review_text && (
                  <p className="mt-1 break-words text-muted">{review.review_text}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function AdminUsersPage() {
  const { user, isAdmin, authedFetch } = useAuth();

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, AdminUserDetail>>({});
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<FriendlyError | null>(null);

  const loadAll = useCallback(
    async (term: string) => {
      if (!user || !isAdmin) return;
      setLoading(true);
      setError(null);
      try {
        const query = term ? `?search=${encodeURIComponent(term)}` : '';
        const nextUsers = await authedFetch<AdminUser[]>(`/api/admin/users${query}`);
        setUsers(nextUsers);
      } catch (caught) {
        setError(describeError(caught, 'Could not load users.'));
      } finally {
        setLoading(false);
      }
    },
    [user, isAdmin, authedFetch]
  );

  useEffect(() => {
    void loadAll(search);
  }, [loadAll, search]);

  const loadDetail = useCallback(
    async (userId: string) => {
      setDetailLoadingId(userId);
      setDetailError(null);
      try {
        const detail = await authedFetch<AdminUserDetail>(`/api/admin/users/${userId}`);
        setDetails((current) => ({ ...current, [userId]: detail }));
      } catch (caught) {
        setDetailError(describeError(caught, 'Could not load this user.'));
      } finally {
        setDetailLoadingId((current) => (current === userId ? null : current));
      }
    },
    [authedFetch]
  );

  function toggleUser(userId: string) {
    setDetailError(null);
    if (expandedId === userId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(userId);
    void loadDetail(userId);
  }

  // Re-read both the list (name, role and counts on the card) and the open
  // detail panel after a profile or role change.
  const refreshUser = useCallback(
    async (userId: string) => {
      await Promise.all([loadAll(search), loadDetail(userId)]);
    },
    [loadAll, loadDetail, search]
  );

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExpandedId(null);
    setDetailError(null);
    setSearch(searchInput.trim());
  }

  function clearSearch() {
    setSearchInput('');
    setSearch('');
    setExpandedId(null);
    setDetailError(null);
  }

  return (
    <AdminLayout
      title="Users"
      subtitle="Find customer and admin accounts, review their orders and set who can access this panel."
      actions={
        <Button onClick={() => void loadAll(search)} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      }
    >
      <AdminToast
        error={error ?? detailError}
        onDismissError={() => {
          setError(null);
          setDetailError(null);
        }}
      />

      <form onSubmit={submitSearch} className="mt-6 flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-60">
          <span className={fieldLabelClass}>Search accounts</span>
          <Input
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Email, name or phone"
          />
        </label>
        <Button type="submit" variant="primary" size="md" disabled={loading}>
          Search
        </Button>
        {(search || searchInput) && (
          <Button size="md" onClick={clearSearch} disabled={loading}>
            Clear
          </Button>
        )}
      </form>
      <p className="mt-1.5 text-xs text-subtle">
        Changes to a role take effect the next time that person signs in.
      </p>

      <div className="mt-4 space-y-4">
        {users.length === 0 && !loading && (
          <EmptyState className="px-4 py-10 sm:px-6 sm:py-12">
            {search
              ? `No accounts match “${search}”. Try part of an email, name or phone number.`
              : 'No accounts yet. They appear here as soon as someone signs up.'}
          </EmptyState>
        )}
        {users.length === 0 && loading && <Skeleton className="h-28" />}

        {users.map((account) => {
          const expanded = expandedId === account.id;
          const detail = details[account.id];
          const displayName = account.full_name.trim() || account.email || 'Unnamed account';
          const isSelf = account.id === user?.id;
          return (
            <Card as="article" key={account.id} className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="break-words font-medium">{displayName}</p>
                    <Badge tone={account.role === 'admin' ? 'info' : 'neutral'}>
                      {account.role}
                    </Badge>
                    {!account.email_confirmed && <Badge tone="warning">Not verified</Badge>}
                    {isSelf && <Badge tone="success">You</Badge>}
                  </div>
                  <p className="mt-0.5 break-words text-xs text-faint">
                    {account.email ?? 'no email'}
                    {account.phone ? ` · ${account.phone}` : ''}
                  </p>
                  <p className="mt-1 text-xs text-subtle">
                    Joined {formatDate(account.created_at)} · Last sign-in{' '}
                    {formatDateTime(account.last_sign_in_at)} · {account.order_count}{' '}
                    {account.order_count === 1 ? 'order' : 'orders'}
                    {account.last_order_at
                      ? ` (last ${formatDate(account.last_order_at)})`
                      : ''}
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() => toggleUser(account.id)}
                  aria-expanded={expanded}
                >
                  {expanded ? 'Hide details' : 'View details'}
                </Button>
              </div>

              {expanded && (
                <div className="mt-4 border-t border-line pt-4">
                  {detailLoadingId === account.id && !detail && <Skeleton className="h-40" />}
                  {detail && (
                    <UserHistoryPanel
                      detail={detail}
                      isSelf={isSelf}
                      authedFetch={authedFetch}
                      onChanged={() => refreshUser(account.id)}
                    />
                  )}
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </AdminLayout>
  );
}
