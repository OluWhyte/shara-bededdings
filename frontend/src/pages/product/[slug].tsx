import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { ApiError, apiFetch, formatPrice, toNumber, type Product, type Review } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export default function ProductPage() {
  const router = useRouter();
  const slug = typeof router.query.slug === 'string' ? router.query.slug : null;
  const { user, authedFetch, configured } = useAuth();

  const [product, setProduct] = useState<Product | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    let active = true;
    setLoading(true);
    setError(null);
    setReviews([]);

    void (async () => {
      try {
        const nextProduct = await apiFetch<Product>(`/api/products/${encodeURIComponent(slug)}`);
        if (!active) return;
        setProduct(nextProduct);

        // Reviews are looked up by product id (the API route is
        // /api/products/:productId/reviews), so this waits for the product.
        try {
          const nextReviews = await apiFetch<Review[]>(
            `/api/products/${encodeURIComponent(nextProduct.id)}/reviews`
          );
          if (active) setReviews(nextReviews);
        } catch {
          if (active) setReviews([]);
        }
      } catch (caught) {
        if (!active) return;
        setError(
          caught instanceof ApiError && caught.status === 404
            ? 'That product does not exist (or is no longer available).'
            : caught instanceof ApiError
              ? caught.message
              : 'Could not load this product.'
        );
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [slug]);

  const addToCart = useCallback(async () => {
    if (!product) return;
    setAdding(true);
    setMessage(null);
    try {
      await authedFetch('/api/cart', {
        method: 'POST',
        body: JSON.stringify({ product_id: product.id, quantity: 1 })
      });
      setMessage('Added to your cart.');
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'Could not add this to your cart.');
    } finally {
      setAdding(false);
    }
  }, [authedFetch, product]);

  if (loading) {
    return <div className="h-64 animate-pulse rounded-xl border border-stone-200 bg-white" />;
  }

  if (error || !product) {
    return (
      <div className="rounded-xl border border-stone-200 bg-white px-6 py-16 text-center">
        <p className="text-stone-600">{error ?? 'Product not found.'}</p>
        <Link href="/" className="mt-4 inline-block text-sm font-medium underline">
          Back to the shop
        </Link>
      </div>
    );
  }

  const price = toNumber(product.price);
  const compareAt = product.compare_at_price ? toNumber(product.compare_at_price) : null;
  const soldOut = product.stock_quantity <= 0;
  const gallery = (product.product_images ?? []).slice().sort((a, b) => {
    if (a.is_primary === b.is_primary) return (a.sort_order ?? 0) - (b.sort_order ?? 0);
    return a.is_primary ? -1 : 1;
  });
  const images = [product.image_url, ...gallery.map((image) => image.url)].filter(
    (url): url is string => Boolean(url)
  );

  return (
    <div className="grid grid-cols-1 gap-10 lg:grid-cols-2">
      <div className="space-y-3">
        <div className="aspect-[4/3] overflow-hidden rounded-xl border border-stone-200 bg-stone-100">
          {images[0] ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={images[0]} alt={product.name} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full items-center justify-center text-xs uppercase tracking-widest text-stone-400">
              No photo yet
            </div>
          )}
        </div>
        {images.length > 1 && (
          <div className="grid grid-cols-4 gap-3">
            {images.slice(1, 5).map((url) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={url}
                src={url}
                alt={`${product.name} detail`}
                className="aspect-square w-full rounded-lg border border-stone-200 object-cover"
              />
            ))}
          </div>
        )}
      </div>
      <div>
        <p className="text-xs uppercase tracking-wide text-stone-400">
          {product.categories?.name ?? product.brand ?? 'Shara'}
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">{product.name}</h1>

        <div className="mt-4 flex items-baseline gap-3">
          <span className="text-2xl font-semibold">{formatPrice(price)}</span>
          {compareAt !== null && compareAt > price && (
            <span className="text-stone-400 line-through">{formatPrice(compareAt)}</span>
          )}
        </div>

        <p className="mt-4 text-stone-600">{product.description || product.short_description}</p>

        <dl className="mt-6 grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {[
            ['Size', product.size],
            ['Colour', product.color],
            ['Material', product.material],
            ['Thread count', product.thread_count ? String(product.thread_count) : null],
            ['Pattern', product.pattern]
          ]
            .filter(([, value]) => Boolean(value))
            .map(([label, value]) => (
              <div key={label} className="flex justify-between border-b border-stone-100 py-1">
                <dt className="text-stone-400">{label}</dt>
                <dd className="font-medium text-stone-700">{value}</dd>
              </div>
            ))}
        </dl>

        <p className="mt-4 text-sm text-stone-500">
          {soldOut
            ? 'Out of stock.'
            : product.stock_quantity <= (product.low_stock_threshold ?? 0)
              ? `Only ${product.stock_quantity} left.`
              : 'In stock.'}
        </p>

        {user ? (
          <button
            type="button"
            onClick={() => void addToCart()}
            disabled={adding || soldOut}
            className="mt-6 w-full rounded-lg bg-stone-900 px-5 py-3 text-sm font-medium text-white transition-colors hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {soldOut ? 'Sold out' : adding ? 'Adding…' : 'Add to cart'}
          </button>
        ) : (
          <Link
            href={`/login?next=/product/${product.slug}`}
            className="mt-6 block w-full rounded-lg bg-stone-900 px-5 py-3 text-center text-sm font-medium text-white hover:bg-stone-700"
          >
            {configured ? 'Sign in to buy' : 'Sign in (Supabase not configured)'}
          </Link>
        )}

        {message && <p className="mt-3 text-sm text-stone-600">{message}</p>}

        {product.care_instructions && (
          <div className="mt-6 rounded-lg bg-white px-4 py-3 text-sm text-stone-500">
            <p className="font-medium text-stone-700">Care</p>
            <p className="mt-1">{product.care_instructions}</p>
          </div>
        )}
      </div>
      <section className="lg:col-span-2">
        <h2 className="mb-3 text-lg font-semibold">Reviews</h2>
        {reviews.length === 0 ? (
          <p className="text-sm text-stone-500">No reviews yet.</p>
        ) : (
          <ul className="space-y-3">
            {reviews.map((review) => (
              <li key={review.id} className="rounded-xl border border-stone-200 bg-white p-4">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span aria-label={`${review.rating} out of 5`} className="text-amber-500">
                    {'★'.repeat(Math.max(0, Math.min(5, review.rating)))}
                    <span className="text-stone-300">
                      {'★'.repeat(5 - Math.max(0, Math.min(5, review.rating)))}
                    </span>
                  </span>
                  <span className="font-medium">{review.reviewer_name ?? 'Customer'}</span>
                  {review.verified_purchase && (
                    <span className="rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-700">
                      Verified purchase
                    </span>
                  )}
                </div>
                {review.title && <p className="mt-2 font-medium">{review.title}</p>}
                {review.review_text && <p className="mt-1 text-stone-600">{review.review_text}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
