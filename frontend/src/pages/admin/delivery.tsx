import { useCallback, useEffect, useState, type FormEvent } from 'react';
import AdminLayout from '@/components/admin/AdminLayout';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { Input, fieldLabelClass } from '@/components/ui/Field';
import {
  DEFAULT_DELIVERY_SETTINGS,
  formatPriceInput,
  type DeliverySettings
} from '@/lib/api';
import { useAuth } from '@/lib/auth';

type DeliveryForm = {
  ngn_delivery_fee: string;
  ngn_free_delivery_threshold: string;
  usd_delivery_fee: string;
  usd_free_delivery_threshold: string;
};

function toForm(settings: DeliverySettings): DeliveryForm {
  return {
    ngn_delivery_fee: formatPriceInput(settings.ngn_delivery_fee),
    ngn_free_delivery_threshold: formatPriceInput(settings.ngn_free_delivery_threshold),
    usd_delivery_fee: formatPriceInput(settings.usd_delivery_fee),
    usd_free_delivery_threshold: formatPriceInput(settings.usd_free_delivery_threshold)
  };
}

function parseThreshold(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  return Number(trimmed);
}

export default function AdminDeliveryPage() {
  const { user, isAdmin, authedFetch } = useAuth();

  const [form, setForm] = useState<DeliveryForm>(() =>
    toForm(DEFAULT_DELIVERY_SETTINGS)
  );
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    if (!user || !isAdmin) return;
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const next = await authedFetch<DeliverySettings>('/api/admin/delivery-settings');
      setForm(toForm({ ...DEFAULT_DELIVERY_SETTINGS, ...next }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load delivery settings.');
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, authedFetch]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  function updateForm<K extends keyof DeliveryForm>(key: K, value: DeliveryForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        ngn_delivery_fee: Number(form.ngn_delivery_fee),
        ngn_free_delivery_threshold: parseThreshold(form.ngn_free_delivery_threshold),
        usd_delivery_fee: Number(form.usd_delivery_fee),
        usd_free_delivery_threshold: parseThreshold(form.usd_free_delivery_threshold)
      };
      const saved = await authedFetch<DeliverySettings>('/api/admin/delivery-settings', {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      setForm(toForm({ ...DEFAULT_DELIVERY_SETTINGS, ...saved }));
      setNotice('Delivery settings saved. New orders use these fees immediately.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save delivery settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminLayout
      title="Delivery fee"
      subtitle="Set the delivery fee for each currency and an optional free-delivery threshold."
    >
      {error && (
        <Alert role="alert" className="mt-4">
          {error}
        </Alert>
      )}
      {notice && (
        <Alert tone="success" role="status" className="mt-4">
          {notice}
        </Alert>
      )}

      <form onSubmit={(event) => void saveSettings(event)} className="mt-6 space-y-6">
        <Card as="section" className="p-4 sm:p-5">
          <h2 className="font-medium">Naira (₦)</h2>
          <p className="mt-1 text-sm text-subtle">
            Applied to orders whose products are priced in Naira.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={fieldLabelClass}>
              Delivery fee (₦)
              <Input
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                required
                value={form.ngn_delivery_fee}
                onChange={(event) => updateForm('ngn_delivery_fee', event.target.value)}
                placeholder="0.00"
              />
            </label>
            <label className={fieldLabelClass}>
              Free delivery from (₦)
              <Input
                type="number"
                min={0.01}
                step="0.01"
                inputMode="decimal"
                value={form.ngn_free_delivery_threshold}
                onChange={(event) =>
                  updateForm('ngn_free_delivery_threshold', event.target.value)
                }
                placeholder="No free delivery"
              />
              <span className="mt-1 block text-xs text-faint">
                Leave blank to always charge the delivery fee.
              </span>
            </label>
          </div>
        </Card>

        <Card as="section" className="p-4 sm:p-5">
          <h2 className="font-medium">US Dollar ($)</h2>
          <p className="mt-1 text-sm text-subtle">
            Applied to orders whose products are priced in US Dollars.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={fieldLabelClass}>
              Delivery fee ($)
              <Input
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                required
                value={form.usd_delivery_fee}
                onChange={(event) => updateForm('usd_delivery_fee', event.target.value)}
                placeholder="0.00"
              />
            </label>
            <label className={fieldLabelClass}>
              Free delivery from ($)
              <Input
                type="number"
                min={0.01}
                step="0.01"
                inputMode="decimal"
                value={form.usd_free_delivery_threshold}
                onChange={(event) =>
                  updateForm('usd_free_delivery_threshold', event.target.value)
                }
                placeholder="No free delivery"
              />
              <span className="mt-1 block text-xs text-faint">
                Leave blank to always charge the delivery fee.
              </span>
            </label>
          </div>
        </Card>

        <Card as="section" className="p-4 text-sm text-subtle sm:p-5">
          Orders keep the delivery fee that applied when they were placed. Changing these values
          only affects new orders.
        </Card>

        <div className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface p-4">
          <Button type="submit" variant="primary" size="lg" disabled={saving || loading}>
            {saving ? 'Saving…' : 'Save changes'}
          </Button>
          <Button
            variant="secondary"
            size="lg"
            onClick={() => void loadSettings()}
            disabled={saving || loading}
          >
            {loading ? 'Loading…' : 'Discard changes'}
          </Button>
          <p className="text-xs text-faint">
            The cart, checkout and new orders use these settings as soon as you save.
          </p>
        </div>
      </form>
    </AdminLayout>
  );
}

