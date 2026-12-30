// Thin typed wrapper over the Express API.
//
// The storefront never talks to Supabase for data: every read and write goes
// through the API so that the same RLS rules apply no matter which client calls
// it. The browser only holds the publishable key, used for auth.

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'
).replace(/\/+$/, '');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const UNAVAILABLE_MESSAGE = 'The store is temporarily unavailable. Please try again shortly.';
const NETWORK_ERROR_MESSAGE =
  'We could not reach the store. Check your connection and try again.';
const GENERIC_ERROR_MESSAGE = 'Something went wrong. Please try again.';

export const CURRENCY_OPTIONS = [
  { value: 'NGN', label: 'Nigerian Naira (NGN)', symbol: '₦' },
  { value: 'USD', label: 'US Dollar (USD)', symbol: '$' }
] as const;

export type CurrencyCode = (typeof CURRENCY_OPTIONS)[number]['value'];

export const SUPPORTED_CURRENCIES: readonly CurrencyCode[] = CURRENCY_OPTIONS.map(
  (option) => option.value
);

function configuredCurrency(): CurrencyCode {
  const raw = String(process.env.NEXT_PUBLIC_CURRENCY || 'NGN').trim().toUpperCase();
  return SUPPORTED_CURRENCIES.includes(raw as CurrencyCode) ? (raw as CurrencyCode) : 'NGN';
}

/**
 * Fallback currency for legacy rows and API responses before a product's own
 * currency is known. Products store their currency in the database.
 */
export const CURRENCY: CurrencyCode = configuredCurrency();

export function isCurrencyCode(value: unknown): value is CurrencyCode {
  return (
    typeof value === 'string' &&
    SUPPORTED_CURRENCIES.includes(value.trim().toUpperCase() as CurrencyCode)
  );
}

export function normalizeCurrency(
  value: unknown,
  fallback: CurrencyCode = CURRENCY
): CurrencyCode {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return SUPPORTED_CURRENCIES.includes(code as CurrencyCode) ? (code as CurrencyCode) : fallback;
}

export function currencySymbol(value: unknown): string {
  const code = normalizeCurrency(value);
  return CURRENCY_OPTIONS.find((option) => option.value === code)?.symbol ?? code;
}

export function currencyLabel(value: unknown): string {
  const code = normalizeCurrency(value);
  return CURRENCY_OPTIONS.find((option) => option.value === code)?.label ?? code;
}

export const HOMEPAGE_SECTION_OPTIONS = [
  { key: 'best_of_sale', label: 'Best of Sale' },
  { key: 'new_trending', label: 'New & Trending' },
  { key: 'shop_the_look', label: 'Shop the Look' }
] as const;

export type HomepageSection = (typeof HOMEPAGE_SECTION_OPTIONS)[number]['key'];

export type Category = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sort_order: number | null;
  created_at: string;
};

export type ProductImage = {
  id: string;
  product_id: string;
  url: string;
  alt_text: string | null;
  sort_order: number | null;
  is_primary: boolean | null;
};

export type ProductColorVariant = {
  name: string;
  hex: string | null;
  image_url: string | null;
};

export const PRODUCT_SORT_OPTIONS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'price-asc', label: 'Price: low to high' },
  { value: 'price-desc', label: 'Price: high to low' },
  { value: 'name', label: 'Name: A–Z' }
] as const;

export type ProductSort = (typeof PRODUCT_SORT_OPTIONS)[number]['value'];

export type ProductFacetOption = {
  value: string;
  count: number;
};

export type ProductFacets = {
  materials: ProductFacetOption[];
  sizes: ProductFacetOption[];
  colors: ProductFacetOption[];
  patterns: ProductFacetOption[];
  brands: ProductFacetOption[];
  currencies: ProductFacetOption[];
  /** Currency the price range belongs to, or null when the result mixes currencies. */
  price_currency: CurrencyCode | null;
  price_min: number | null;
  price_max: number | null;
  in_stock_count: number;
  on_sale_count: number;
};

export type ProductListResponse = {
  items: Product[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  facets: ProductFacets;
};

export type Product = {
  id: string;
  name: string;
  slug: string;
  category_id: string | null;
  brand: string | null;
  sku: string | null;
  description: string | null;
  short_description: string | null;
  material: string | null;
  thread_count: number | null;
  size: string | null;
  color: string | null;
  color_variants?: ProductColorVariant[] | null;
  pattern: string | null;
  price: number | string;
  currency?: CurrencyCode | null;
  compare_at_price: number | string | null;
  stock_quantity: number;
  low_stock_threshold: number | null;
  is_active: boolean;
  is_featured: boolean;
  show_on_homepage: boolean;
  homepage_sections?: HomepageSection[];
  care_instructions: string | null;
  created_at: string;
  updated_at: string | null;
  image_url: string | null;
  categories: { name: string; slug: string } | null;
  product_images?: ProductImage[];
  /** Mean review score (1–5, one decimal), or null when there are no reviews. */
  average_rating?: number | null;
  /** Number of customers who have reviewed the product. */
  review_count?: number;
};

export type CartItem = {
  id: string;
  user_id: string;
  product_id: string;
  quantity: number;
  selected_options: Record<string, unknown> | null;
  created_at: string;
  products: Product | null;
};

/**
 * The public product page as it was when the order was placed. Built by
 * orders.lineProductSnapshot() at checkout: only the details the admin had
 * actually filled in are present, so an empty field is simply absent.
 */
export type OrderLineSnapshot = {
  name?: string;
  slug?: string;
  sku?: string;
  brand?: string;
  category?: string;
  short_description?: string;
  description?: string;
  material?: string;
  size?: string;
  color?: string;
  pattern?: string;
  care_instructions?: string;
  /** The photo the customer was shown: swatch photo, hero or first gallery. */
  image_url?: string;
  thread_count?: number;
  price?: number;
  compare_at_price?: number;
  currency?: string;
  color_variants?: { name: string; hex?: string; image_url?: string }[];
};

export type OrderItem = {
  id: string;
  order_id: string;
  product_id: string | null;
  quantity: number;
  price: number | string;
  selected_options: Record<string, unknown> | null;
  /**
   * The product page the customer was looking at, snapshotted onto the line.
   * Order views read this first so a later rename, reprice or spec edit (or
   * deleting the product outright) never rewrites an order. Lines created
   * before the column existed have it null; the pages then fall back to
   * `products`.
   */
  product_snapshot?: OrderLineSnapshot | null;
  /**
   * The product as it was when the order was placed, snapshotted on the line
   * (so a later rename, reprice or deletion does not rewrite history). When the
   * product row is gone the API builds this object from the snapshot and sets
   * `deleted: true`; `id` is null in that case.
   */
  products?: {
    id: string | null;
    name: string;
    slug: string | null;
    image_url?: string | null;
    sku?: string | null;
    brand?: string | null;
    size?: string | null;
    color?: string | null;
    price?: number | string | null;
    deleted?: boolean;
  } | null;
};

/** Quote returned by GET /api/cart/totals and used by create_order. */
export type CartTotals = {
  currency?: CurrencyCode;
  subtotal: number;
  tax: number;
  delivery_fee: number;
  total: number;
  /** Null when free delivery is disabled for the order currency. */
  free_delivery_threshold: number | null;
};

/** Editable delivery-fee settings from GET /api/delivery-settings. */
export type DeliverySettings = {
  ngn_delivery_fee: number;
  ngn_free_delivery_threshold: number | null;
  usd_delivery_fee: number;
  usd_free_delivery_threshold: number | null;
};

/** Must match public.store_settings defaults in supabase/schema.sql. */
export const DEFAULT_DELIVERY_SETTINGS: DeliverySettings = {
  ngn_delivery_fee: 0,
  ngn_free_delivery_threshold: null,
  usd_delivery_fee: 9.99,
  usd_free_delivery_threshold: 150
};

export type Order = {
  id: string;
  user_id: string;
  email: string | null;
  phone: string | null;
  customer_name: string | null;
  delivery_line1: string | null;
  delivery_line2: string | null;
  delivery_city: string | null;
  delivery_region: string | null;
  delivery_postal_code: string | null;
  delivery_country: string | null;
  delivery_phone: string | null;
  status: 'pending' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
  payment_status: 'pending' | 'paid' | 'failed' | 'refunded';
  currency?: CurrencyCode;
  subtotal: number | string;
  tax: number | string;
  delivery_fee: number | string;
  total: number | string;
  delivery_address: Record<string, unknown> | null;
  billing_address: Record<string, unknown> | null;
  payment_method: string | null;
  /** Every Paystack reference minted for this order; the newest one is last. */
  payment_references?: string[] | null;
  /** Gateway channel that settled the order (card, bank_transfer, ussd…). */
  payment_channel?: string | null;
  /** Amount the gateway reported at settlement, stamped by mark_order_paid(). */
  payment_amount?: number | string | null;
  payment_gateway_response?: string | null;
  paid_at?: string | null;
  notes: string | null;
  created_at: string;
  order_items?: OrderItem[];
};

/** Latest payment reference minted for an order, or null before checkout starts. */
export function latestPaymentReference(order: Pick<Order, 'payment_references'>): string | null {
  const references = order.payment_references ?? [];
  return references.length > 0 ? references[references.length - 1] : null;
}

/** Response from POST /api/orders/:id/pay: where to send the shopper to pay. */
export type PaymentInit = {
  success: boolean;
  order_id: string;
  reference: string;
  amount: number | string;
  amount_cents: number;
  currency: CurrencyCode;
  /** Paystack hosted checkout URL. Never build this URL in the browser. */
  authorization_url: string;
};

/** Response from POST /api/payments/verify (and the webhook settles the same way). */
export type PaymentVerification = {
  status: 'paid' | 'pending' | 'failed';
  order_id: string;
  total?: number | string;
  currency?: CurrencyCode;
  paid_at?: string | null;
  /** Set when the payment is still pending, failed or could not be matched. */
  error?: string;
};

export type SavedAddress = {
  line1: string;
  line2: string | null;
  city: string;
  region: string | null;
  postal_code: string | null;
  country: string;
};

export type Profile = {
  id: string;
  first_name: string;
  last_name: string;
  /** Generated by the database from first_name + last_name. */
  full_name: string;
  phone: string | null;
  address: SavedAddress | null;
  created_at: string;
  updated_at: string | null;
};

/** Response from GET /api/me: auth user plus the matching profiles row. */
export type Me = {
  id: string;
  email: string | null;
  role: string;
  profile: Profile | null;
};

export type Review = {
  id: string;
  product_id: string;
  rating: number;
  title: string | null;
  review_text: string | null;
  reviewer_name: string | null;
  verified_purchase: boolean | null;
  created_at: string;
};

/**
 * One row from GET /api/admin/users. The auth.user columns (email, role,
 * confirmation, last sign-in) come from the postgres-owned view
 * public.account_directory (the API cannot read auth.users directly); the rest
 * is the matching profiles row plus an order count.
 */
export type AdminUser = {
  id: string;
  email: string | null;
  role: 'admin' | 'customer' | string;
  email_confirmed: boolean;
  created_at: string;
  last_sign_in_at: string | null;
  first_name: string;
  last_name: string;
  full_name: string;
  phone: string | null;
  address: SavedAddress | null;
  order_count: number;
  last_order_at: string | null;
};

/** A review as returned to the admin user-history view (product joined in). */
export type AdminUserReview = Review & {
  user_id: string;
  products?: { id: string; name: string; slug: string } | null;
};

/** Response from GET /api/admin/users/:id: the account and its history. */
export type AdminUserDetail = {
  user: AdminUser;
  profile: Profile | null;
  orders: Order[];
  reviews: AdminUserReview[];
};

/** An error carrying the HTTP status, so pages can branch on 401/403/404. */
export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

function errorMessage(body: unknown, status: number): string {
  if (body && typeof body === 'object' && 'error' in body) {
    const value = (body as { error: unknown }).error;
    if (typeof value === 'string' && value.trim()) {
      const message = value.trim();
      // Express's catch-all route message is a deployment diagnostic, not copy
      // for shoppers. Hide it in production; keep it visible during development.
      if (!IS_PRODUCTION || !/^No route for /i.test(message)) return message;
    }
  }
  if (status === 401) return 'Please sign in to continue.';
  if (status === 403) return 'You do not have permission to do that.';
  if (status === 404) {
    return IS_PRODUCTION
      ? UNAVAILABLE_MESSAGE
      : `API route not found (HTTP 404). Check that NEXT_PUBLIC_API_URL points at the API deployment (${API_BASE_URL}).`;
  }
  if (status === 429) return 'Too many requests. Please wait a moment and try again.';
  if (status >= 500) return IS_PRODUCTION ? UNAVAILABLE_MESSAGE : `Request failed (HTTP ${status}).`;
  return IS_PRODUCTION ? GENERIC_ERROR_MESSAGE : `Request failed (HTTP ${status}).`;
}

/**
 * Calls the API. `token` is the caller's Supabase access token; without it the
 * request runs as `anon`, which RLS limits to the public catalogue.
 */
export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  } catch {
    if (!IS_PRODUCTION) {
      console.error(`Could not reach the API at ${API_BASE_URL}${path}.`);
    }
    throw new ApiError(
      IS_PRODUCTION
        ? NETWORK_ERROR_MESSAGE
        : `Cannot reach the API at ${API_BASE_URL}. Is it running (npm run dev in the repo root)?`,
      0
    );
  }

  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  if (!response.ok) {
    // A Next.js/Vercel HTML 404 here almost always means NEXT_PUBLIC_API_URL
    // points at the storefront deployment instead of the API project.
    if (
      IS_PRODUCTION &&
      response.status === 404 &&
      typeof body === 'string' &&
      /<!doctype html/i.test(body)
    ) {
      console.error(
        `[api] ${path} returned an HTML 404 from ${API_BASE_URL}. ` +
          'NEXT_PUBLIC_API_URL should point at the API Vercel project, not the storefront.'
      );
    }
    throw new ApiError(errorMessage(body, response.status), response.status, body);
  }

  return body as T;
}

/** Shape of `useAuth().authedFetch`, so payment helpers can take it as an argument. */
export type AuthedFetch = <T>(path: string, init?: RequestInit) => Promise<T>;

/**
 * Begins (or restarts) hosted checkout for one of the caller's own orders. The
 * API mints the payment reference and returns Paystack's checkout URL together
 * with the amount it will charge, so nothing here is trusted with a price.
 * Answers 503 (ApiError status 503) while Paystack is not configured yet.
 */
export function startOrderPayment(authedFetch: AuthedFetch, orderId: string): Promise<PaymentInit> {
  return authedFetch<PaymentInit>(`/api/orders/${orderId}/pay`, { method: 'POST' });
}

/**
 * Asks the API to confirm with Paystack that a reference has really been paid.
 * Called when the shopper returns to /orders?reference=…; the webhook is the
 * other, server-side way in. Idempotent, so calling it twice is harmless.
 */
export function verifyPaymentReference(
  authedFetch: AuthedFetch,
  reference: string
): Promise<PaymentVerification> {
  return authedFetch<PaymentVerification>('/api/payments/verify', {
    method: 'POST',
    body: JSON.stringify({ reference })
  });
}

export function toNumber(value: number | string | null | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Tells the nav (and any other listener) that the cart changed, so the header
 * count refreshes after an add, quantity change, removal or checkout.
 */
export function notifyCartUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('shara:cart-updated'));
  }
}

/** Formats a price in the product/order currency (falling back to the store default). */
export function formatPrice(
  value: number | string | null | undefined,
  currency?: unknown
): string {
  const amount = toNumber(value);
  const code = normalizeCurrency(currency, CURRENCY);
  try {
    return new Intl.NumberFormat(code === 'NGN' ? 'en-NG' : 'en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(amount);
  } catch {
    return `${currencySymbol(code)}${amount.toFixed(2)}`;
  }
}

/** Price value for an editable numeric input: two decimal places, no symbol or grouping. */
export function formatPriceInput(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  return toNumber(value).toFixed(2);
}

/** Whole-number percentage off when the former/compare-at price is higher. */
export function discountPercent(
  price: number | string | null | undefined,
  compareAtPrice: number | string | null | undefined
): number | null {
  const current = toNumber(price);
  const former = toNumber(compareAtPrice);
  if (former <= current || former <= 0) return null;
  const percent = Math.round(((former - current) / former) * 100);
  return percent > 0 ? percent : null;
}
