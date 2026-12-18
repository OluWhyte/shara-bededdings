import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Badge from '@/components/ui/Badge';
import Card from '@/components/ui/Card';
import CartIcon from '@/components/ui/CartIcon';
import StarRating from '@/components/ui/StarRating';
import ProductColorSwatches from '@/components/ProductColorSwatches';
import {
  ApiError,
  discountPercent,
  formatPrice,
  notifyCartUpdated,
  toNumber,
  type Product
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { rememberPendingCartItem } from '@/lib/pendingCart';
import { normalizeColorVariants } from '@/lib/productColors';

function CartCheckIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5"
      aria-hidden
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function CartSpinner() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5 animate-spin" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth={2} />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function ProductCard({ product }: { product: Product }) {
  const router = useRouter();
  const { user, loading: authLoading, authedFetch } = useAuth();

  const price = toNumber(product.price);
  const compareAt = product.compare_at_price ? toNumber(product.compare_at_price) : null;
  const onSale = compareAt !== null && compareAt > price;
  const discount = discountPercent(price, compareAt);
  const soldOut = product.stock_quantity <= 0;
  const rating = toNumber(product.average_rating);
  const reviewCount = toNumber(product.review_count);
  const colorVariants = normalizeColorVariants(product.color_variants);

  const [selectedColor, setSelectedColor] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimer.current) clearTimeout(resetTimer.current);
    };
  }, []);

  function scheduleReset(delay: number) {
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => {
      setAdded(false);
      setError(null);
    }, delay);
  }

  function goToSignIn() {
    const next = encodeURIComponent(router.asPath || '/');
    void router.push(`/login?next=${next}`);
  }

  async function addToCart() {
    if (soldOut || adding || authLoading) return;
    if (!user) {
      // Nothing is lost by signing in first: the tap is parked and added to the
      // account's cart as soon as the session starts.
      rememberPendingCartItem(product.id);
      goToSignIn();
      return;
    }

    setAdding(true);
    setAdded(false);
    setError(null);
    if (resetTimer.current) clearTimeout(resetTimer.current);

    try {
      await authedFetch('/api/cart', {
        method: 'POST',
        body: JSON.stringify({ product_id: product.id, quantity: 1 })
      });
      notifyCartUpdated();
      setAdded(true);
      scheduleReset(2000);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        goToSignIn();
        return;
      }
      setError(caught instanceof Error ? caught.message : 'Could not add this to your cart.');
      scheduleReset(4000);
    } finally {
      setAdding(false);
    }
  }

  const buttonLabel = soldOut
    ? `${product.name} is sold out`
    : added
      ? `${product.name} added to cart`
      : `Add ${product.name} to cart`;

  const selectedVariant = selectedColor
    ? colorVariants.find((variant) => variant.name === selectedColor) ?? null
    : null;
  const displayImage = selectedVariant?.image_url || product.image_url;

  return (
    <Card
      square
      className="group relative flex h-full flex-col overflow-hidden border-0 transition-shadow hover:shadow-lg"
    >
      <button
        type="button"
        onClick={() => void addToCart()}
        disabled={soldOut || adding || authLoading}
        aria-label={buttonLabel}
        aria-busy={adding}
        title={soldOut ? 'Sold out' : added ? 'Added to cart' : 'Add to cart'}
        className={`absolute right-2 top-2 z-10 flex h-10 w-10 items-center justify-center rounded-full border shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
          added
            ? 'border-success-400 bg-success-100 text-success-800'
            : error
              ? 'border-danger-200 bg-danger-50 text-danger-600'
              : 'border-line-strong bg-surface text-ink hover:bg-canvas'
        }`}
      >
        {adding ? <CartSpinner /> : added ? <CartCheckIcon /> : <CartIcon />}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {adding ? 'Adding to cart…' : added ? 'Added to cart.' : ''}
      </span>

      {error && (
        <p
          role="alert"
          className="absolute right-2 top-14 z-10 max-w-[11rem] break-words rounded-control border border-danger-200 bg-surface px-2 py-1 text-xs text-danger-600 shadow-sm"
        >
          {error}
        </p>
      )}

      <Link href={`/product/${product.slug}`} className="block">
        <div className="relative aspect-[4/3] overflow-hidden bg-canvas">
          {displayImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={displayImage}
              alt={
                selectedVariant ? `${product.name} in ${selectedVariant.name}` : product.name
              }
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-xs uppercase tracking-widest text-faint">
              No photo yet
            </div>
          )}
          {soldOut && (
            <Badge tone="inverse" shape="chip" className="absolute left-2 top-2">
              Sold out
            </Badge>
          )}
          {onSale && !soldOut && (
            <Badge tone="sale" shape="chip" className="absolute left-2 top-2">
              Sale
            </Badge>
          )}
        </div>
      </Link>

      <div className="flex flex-1 flex-col gap-1 p-4">
        {/* Brand is intentionally not shown on product cards.
        <p className="text-xs uppercase tracking-wide text-faint">
          {product.brand || product.categories?.name || 'AffordableComfort'}
        </p>
        */}
        <Link href={`/product/${product.slug}`} className="focus:outline-none">
          <h2 className="font-medium leading-snug text-ink">{product.name}</h2>
        </Link>
        <p className="break-words text-sm text-subtle">
          {product.short_description || product.description || ''}
        </p>

        {colorVariants.length > 0 && (
          <ProductColorSwatches
            variants={colorVariants}
            selectedName={selectedVariant?.name ?? null}
            onSelect={setSelectedColor}
            className="mt-2"
          />
        )}

        <div className="mt-auto flex flex-wrap items-baseline gap-x-2 gap-y-1 pt-3">
          {onSale && (
            <span className="text-sm text-faint line-through">
              {formatPrice(compareAt, product.currency)}
            </span>
          )}
          <span className="font-semibold text-ink">{formatPrice(price, product.currency)}</span>
          {discount !== null && (
            <span className="text-sm font-semibold text-brand">{discount}% off</span>
          )}
        </div>
        <StarRating rating={rating} count={reviewCount} className="mt-1.5" />
      </div>
    </Card>
  );
}
