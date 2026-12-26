// Order money rules - the single source of truth for what an order costs.
//
// These are the two SQL helper functions (public.order_delivery_fee and
// public.order_totals) that used to live in supabase/schema.sql, ported to
// plain JavaScript so the pricing rules belong to the API service like every
// other operation. Pure functions: no database, no clock, no request - so the
// unit tests can pin every branch.

const SUPPORTED_CURRENCIES = ['NGN', 'USD'];
const DEFAULT_CURRENCY = 'NGN';

// Must match public.store_settings defaults in supabase/schema.sql.
const DEFAULT_DELIVERY_SETTINGS = {
  ngn_delivery_fee: 0,
  ngn_free_delivery_threshold: null,
  usd_delivery_fee: 9.99,
  usd_free_delivery_threshold: 150
};

const DELIVERY_SETTINGS_FIELDS = [
  'ngn_delivery_fee',
  'ngn_free_delivery_threshold',
  'usd_delivery_fee',
  'usd_free_delivery_threshold'
];

// Normalises a currency code the way every money rule does: trimmed, upper
// case, anything unknown falls back to Naira.
function normalizeOrderCurrency(value, fallback = DEFAULT_CURRENCY) {
  const code = String(value === undefined || value === null ? '' : value)
    .trim()
    .toUpperCase();
  return SUPPORTED_CURRENCIES.includes(code) ? code : fallback;
}

const CURRENCY_LABELS = {
  NGN: 'Nigerian Naira (NGN)',
  USD: 'US Dollar (USD)'
};

// Human wording for a currency code, used in the one-currency-per-cart errors.
function currencyLabel(code) {
  const normalized = normalizeOrderCurrency(code);
  return CURRENCY_LABELS[normalized] || normalized;
}

// Rounds to the cent. Subtotals are summed in integer cents by the caller, so
// this only cleans up binary floating-point noise (19.99 + 9.99).
function roundMoney(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100) / 100;
}

// Normalises a store_settings row (numeric columns arrive as strings from
// Postgres) into the four numbers the fee rule needs, filling missing fields
// from the defaults. A cleared threshold stays null; it disables free delivery.
function withDeliverySettings(row) {
  const result = { ...DEFAULT_DELIVERY_SETTINGS };
  if (row && typeof row === 'object') {
    for (const field of DELIVERY_SETTINGS_FIELDS) {
      if (row[field] === undefined) continue;
      if (row[field] === null) {
        // A cleared threshold must stay null; it disables free delivery.
        if (field.endsWith('_threshold')) result[field] = null;
        continue;
      }
      const value = Number(row[field]);
      if (Number.isFinite(value)) result[field] = value;
    }
  }
  return result;
}

// The delivery fee is a flat fee per currency, waived once the subtotal reaches
// that currency's optional threshold. It is editable at /admin/delivery and
// stored in public.store_settings, so this is the only place the fee is quoted.
function deliveryFee(subtotal, currency, settings) {
  const s = withDeliverySettings(settings);
  const amount = Number(subtotal);
  const base = Number.isFinite(amount) ? amount : 0;
  const code = String(currency === undefined || currency === null ? '' : currency)
    .trim()
    .toUpperCase();

  if (code === 'USD') {
    if (s.usd_free_delivery_threshold !== null && base >= s.usd_free_delivery_threshold) return 0;
    return roundMoney(s.usd_delivery_fee);
  }
  if (s.ngn_free_delivery_threshold !== null && base >= s.ngn_free_delivery_threshold) return 0;
  return roundMoney(s.ngn_delivery_fee);
}

// Single source of truth for order totals. Tax is 0 until a tax rule exists.
// Consumers never pass totals in; they always come from here.
function orderTotals(subtotal, currency, settings) {
  const s = withDeliverySettings(settings);
  const base = roundMoney(subtotal === null || subtotal === undefined ? 0 : subtotal);
  const fee = deliveryFee(base, currency, s);
  const code = String(currency === undefined || currency === null ? '' : currency)
    .trim()
    .toUpperCase();
  return {
    subtotal: base,
    tax: 0,
    delivery_fee: fee,
    total: roundMoney(base + fee),
    free_delivery_threshold:
      code === 'USD' ? s.usd_free_delivery_threshold : s.ngn_free_delivery_threshold
  };
}

module.exports = {
  SUPPORTED_CURRENCIES,
  DEFAULT_CURRENCY,
  DEFAULT_DELIVERY_SETTINGS,
  DELIVERY_SETTINGS_FIELDS,
  normalizeOrderCurrency,
  currencyLabel,
  roundMoney,
  withDeliverySettings,
  deliveryFee,
  orderTotals
};
