/**
 * A signed-out shopper who taps "Add to cart" is sent to sign in first: the
 * cart lives on the server, one per account, so there is no guest cart to add
 * to. The item they tapped is parked in sessionStorage for this tab so it can
 * be added to the real cart the moment their session starts — otherwise the
 * tap is silently lost by the time they come back from sign-up/verification.
 *
 * sessionStorage (not localStorage) is deliberate: the item should survive the
 * sign-in round trip, not linger on the device for days.
 */
const STORAGE_KEY = 'shara:pending-cart';

/** Keeps the parked list bounded if someone taps many products before signing in. */
const MAX_PENDING_ITEMS = 10;

export type PendingCartItem = { product_id: string; quantity: number };

function pendingStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    // Storage can be blocked (private mode, hardened browsers); the tap then
    // behaves as it did before and nothing is remembered.
    return null;
  }
}

/** Reads the parked items, dropping anything malformed. */
export function readPendingCartItems(): PendingCartItem[] {
  let raw: string | null = null;
  try {
    raw = pendingStorage()?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return [];
  }
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const items: PendingCartItem[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue;
    const { product_id: productId, quantity } = entry as Record<string, unknown>;
    if (typeof productId !== 'string' || !productId) continue;
    const amount = typeof quantity === 'number' && quantity > 0 ? Math.floor(quantity) : 1;
    items.push({ product_id: productId, quantity: amount });
  }
  return items;
}

/** Parks one product for adding after sign-in, merging repeat taps. */
export function rememberPendingCartItem(productId: string, quantity = 1): void {
  const store = pendingStorage();
  if (!store || !productId) return;
  const items = readPendingCartItems();
  const existing = items.find((item) => item.product_id === productId);
  if (existing) {
    existing.quantity += quantity;
  } else {
    items.push({ product_id: productId, quantity });
  }
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(items.slice(-MAX_PENDING_ITEMS)));
  } catch {
    // Quota exceeded or storage disabled: sign-in still works, the item is
    // simply not carried over.
  }
}

/** Clears the parked items once they have been added (or skipped). */
export function clearPendingCartItems(): void {
  try {
    pendingStorage()?.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}
