// Thin typed wrapper over the Express API.
//
// The storefront never talks to Supabase for data: every read and write goes
// through the API so that the same RLS rules apply no matter which client calls
// it. The browser only holds the publishable key, used for auth.

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'
).replace(/\/+$/, '');

export const CURRENCY = process.env.NEXT_PUBLIC_CURRENCY || 'USD';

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
  pattern: string | null;
  price: number | string;
  compare_at_price: number | string | null;
  stock_quantity: number;
  low_stock_threshold: number | null;
  is_active: boolean;
  is_featured: boolean;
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

export type OrderItem = {
  id: string;
  order_id: string;
  product_id: string | null;
  quantity: number;
  price: number | string;
  selected_options: Record<string, unknown> | null;
  products?: { id: string; name: string; slug: string; image_url?: string | null } | null;
};

/** Quote returned by GET /api/cart/totals and used by create_order. */
export type CartTotals = {
  subtotal: number;
  tax: number;
  shipping: number;
  total: number;
  free_shipping_threshold: number;
};

export type Order = {
  id: string;
  user_id: string;
  email: string | null;
  phone: string | null;
  status: 'pending' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
  payment_status: 'pending' | 'paid' | 'failed' | 'refunded';
  subtotal: number | string;
  tax: number | string;
  shipping: number | string;
  total: number | string;
  shipping_address: Record<string, unknown> | null;
  billing_address: Record<string, unknown> | null;
  payment_method: string | null;
  notes: string | null;
  created_at: string;
  order_items?: OrderItem[];
};

export type Profile = {
  id: string;
  full_name: string;
  phone: string | null;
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
    if (typeof value === 'string' && value.trim()) return value;
  }
  if (status === 401) return 'Please sign in to continue.';
  if (status === 403) return 'You do not have permission to do that.';
  return `Request failed (HTTP ${status}).`;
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
    throw new ApiError(
      `Cannot reach the API at ${API_BASE_URL}. Is it running (npm run dev in the repo root)?`,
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
    throw new ApiError(errorMessage(body, response.status), response.status, body);
  }

  return body as T;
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

/** Formats a price. Numeric columns arrive as strings or numbers, never both. */
export function formatPrice(value: number | string | null | undefined): string {
  const amount = toNumber(value);
  try {
    // No explicit fraction digits: Intl already knows that USD needs 2 and JPY
    // needs 0, so prices stay consistent within a currency.
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: CURRENCY
    }).format(amount);
  } catch {
    return `${CURRENCY} ${amount.toFixed(2)}`;
  }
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
