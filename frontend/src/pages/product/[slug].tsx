import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Alert from '@/components/ui/Alert';
import Badge from '@/components/ui/Badge';
import ProductColorSwatches from '@/components/ProductColorSwatches';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { Input, Select, Textarea } from '@/components/ui/Field';
import LinkButton from '@/components/ui/LinkButton';
import Skeleton from '@/components/ui/Skeleton';
import StarRating from '@/components/ui/StarRating';
import {
  ApiError,
  apiFetch,
  discountPercent,
  formatPrice,
  notifyCartUpdated,
  toNumber,
  type Product,
  type Review
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { rememberPendingCartItem } from '@/lib/pendingCart';
import { normalizeColorVariants } from '@/lib/productColors';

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
  const [selectedColor, setSelectedColor] = useState<string | null>(null);

  const [rating, setRating] = useState(5);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewText, setReviewText] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewMessage, setReviewMessage] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  // Reviews are for customers who received the item. The form only appears once
  // the API confirms a delivered order; until then the section stays read-only.
  const [reviewEligibility, setReviewEligibility] = useState<
    'eligible' | 'pending' | 'ineligible'
  >('ineligible');

  const loadReviews = useCallback(async (productId: string) => {
    try {
      setReviews(
        await apiFetch<Review[]>(`/api/products/${encodeURIComponent(productId)}/reviews`)
      );
    } catch {
      // Reviews are optional; keep the product page usable if they fail.
    }
  }, []);

  useEffect(() => {
    if (!slug) return;
    let active = true;
    setLoading(true);
    setError(null);
    setReviews([]);
    setReviewMessage(null);
    setReviewError(null);
    setSelectedColor(null);

    void (async () => {
      try {
        const nextProduct = await apiFetch<Product>(`/api/products/${encodeURIComponent(slug)}`);
        if (!active) return;
        setProduct(nextProduct);

        // Reviews are looked up by product id (the API route is
        // /api/products/:productId/reviews), so this waits for the product.
        if (active) await loadReviews(nextProduct.id);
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
  }, [slug, loadReviews]);

  // Asked separately from the product load because it depends on who is signed
  // in: the session can arrive after the product has rendered.
  useEffect(() => {
    if (!user || !product) {
      setReviewEligibility('ineligible');
      return;
    }
    let active = true;
    setReviewEligibility('ineligible');
    void (async () => {
      try {
        const result = await authedFetch<{ can_review: boolean; has_open_order: boolean }>(
          `/api/products/${encodeURIComponent(product.id)}/review-eligibility`
        );
        if (!active) return;
        setReviewEligibility(
          result.can_review ? 'eligible' : result.has_open_order ? 'pending' : 'ineligible'
        );
      } catch {
        // Eligibility is a nicety: if it cannot be checked, keep the form hidden
        // rather than offer one the API will reject.
      }
    })();
    return () => {
      active = false;
    };
  }, [user, product, authedFetch]);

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
      notifyCartUpdated();
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'Could not add this to your cart.');
    } finally {
      setAdding(false);
    }
  }, [authedFetch, product]);

  async function submitReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!product) return;
    setReviewSubmitting(true);
    setReviewError(null);
    setReviewMessage(null);
    try {
      await authedFetch('/api/reviews', {
        method: 'POST',
        body: JSON.stringify({
          product_id: product.id,
          rating,
          title: reviewTitle.trim() || undefined,
          review_text: reviewText.trim()
        })
      });
      setRating(5);
      setReviewTitle('');
      setReviewText('');
      setReviewMessage('Thanks — your review is live.');
      await loadReviews(product.id);
    } catch (caught) {
      setReviewError(caught instanceof Error ? caught.message : 'Could not post your review.');
    } finally {
      setReviewSubmitting(false);
    }
  }

  if (loading) {
    return <Skeleton className="h-64" />;
  }

  if (error || !product) {
    return (
      <Card className="px-6 py-16 text-center">
        <p className="text-muted">{error ?? 'Product not found.'}</p>
        <Link href="/" className="mt-4 inline-block text-sm font-medium text-ink underline">
          Back to the shop
        </Link>
      </Card>
    );
  }

  const price = toNumber(product.price);
  const compareAt = product.compare_at_price ? toNumber(product.compare_at_price) : null;
  const discount = discountPercent(price, compareAt);
  const soldOut = product.stock_quantity <= 0;
  const reviewCount = reviews.length || toNumber(product.review_count);
  const averageRating = reviews.length
    ? Math.round(
        (reviews.reduce((sum, review) => sum + toNumber(review.rating), 0) / reviews.length) * 10
      ) / 10
    : toNumber(product.average_rating);
  const gallery = (product.product_images ?? []).slice().sort((a, b) => {
    if (a.is_primary === b.is_primary) return (a.sort_order ?? 0) - (b.sort_order ?? 0);
    return a.is_primary ? -1 : 1;
  });
  // The hero image is also mirrored into product_images as the primary row, so
  // duplicate URLs are removed before rendering the gallery.
  const images = Array.from(
    new Set(
      [product.image_url, ...gallery.map((image) => image.url)].filter(
        (url): url is string => Boolean(url)
      )
    )
  );
  const colorVariants = normalizeColorVariants(product.color_variants);
  // Auto-filled fields the admin left blank simply have no row to show.
  const blurb = product.description || product.short_description;
  const selectedVariant = selectedColor
    ? colorVariants.find((variant) => variant.name === selectedColor) ?? null
    : null;
  const mainImage = selectedVariant?.image_url || images[0];

  return (
    <div className="grid grid-cols-1 gap-8 md:grid-cols-2 md:gap-10">
      <Head>
        <title>{`${product.name} | AffordableComfort`}</title>
        <meta
          name="description"
          content={product.short_description || product.description || product.name}
        />
      </Head>
      <div className="space-y-3">
        <Card tone="canvas" className="aspect-[4/3] overflow-hidden">
          {mainImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={mainImage}
              alt={selectedVariant ? `${product.name} in ${selectedVariant.name}` : product.name}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-xs uppercase tracking-widest text-faint">
              No photo yet
            </div>
          )}
        </Card>
        {images.length > 1 && (
          <div className="grid grid-cols-4 gap-2 sm:gap-3">
            {images.slice(1, 5).map((url) => (
              <Card key={url} tone="canvas" className="aspect-square overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt={`${product.name} detail`}
                  className="h-full w-full object-cover"
                />
              </Card>
            ))}
          </div>
        )}
      </div>
      <div>
        {/* Brand is intentionally not shown on the product page; category only. */}
        {product.categories?.name && (
          <p className="text-xs uppercase tracking-wide text-faint">
            {product.categories.name}
          </p>
        )}
        <h1 className="mt-2 break-words text-2xl font-semibold tracking-tight sm:text-3xl">
          {product.name}
        </h1>

        <div className="mt-4 flex flex-wrap items-baseline gap-3">
          {compareAt !== null && compareAt > price && (
            <span className="text-base text-faint line-through">
              {formatPrice(compareAt, product.currency)}
            </span>
          )}
          <span className="text-2xl font-semibold text-ink">
            {formatPrice(price, product.currency)}
          </span>
          {discount !== null && (
            <span className="text-base font-semibold text-brand">{discount}% off</span>
          )}
        </div>
        <StarRating rating={averageRating} count={reviewCount} size="md" className="mt-2" />

        {colorVariants.length > 0 && (
          <ProductColorSwatches
            variants={colorVariants}
            selectedName={selectedVariant?.name ?? null}
            onSelect={setSelectedColor}
            size="md"
            className="mt-4"
          />
        )}

        {blurb && <p className="mt-4 break-words text-muted">{blurb}</p>}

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
              <div
                key={label}
                className="flex justify-between gap-4 border-b border-sand-100 py-1"
              >
                <dt className="shrink-0 text-faint">{label}</dt>
                <dd className="min-w-0 break-words text-right font-medium text-label">{value}</dd>
              </div>
            ))}
        </dl>

        <p className="mt-4 text-sm text-subtle">
          {soldOut
            ? 'Out of stock.'
            : product.stock_quantity <= (product.low_stock_threshold ?? 0)
              ? `Only ${product.stock_quantity} left.`
              : 'In stock.'}
        </p>

        {user ? (
          <Button
            variant="primary"
            size="hero"
            onClick={() => void addToCart()}
            disabled={adding || soldOut}
            className="mt-6"
          >
            {soldOut ? 'Sold out' : adding ? 'Adding…' : 'Add to cart'}
          </Button>
        ) : (
          <LinkButton
            href={`/login?next=/product/${product.slug}`}
            variant="primary"
            size="hero"
            className="mt-6"
            onClick={() => rememberPendingCartItem(product.id)}
          >
            {configured ? 'Sign in to buy' : 'Sign in (Supabase not configured)'}
          </LinkButton>
        )}

        {message && <p className="mt-3 text-sm text-muted">{message}</p>}

        {product.care_instructions && (
          <Card className="mt-6 px-4 py-3 text-sm text-subtle">
            <p className="font-medium text-muted">Care</p>
            <p className="mt-1">{product.care_instructions}</p>
          </Card>
        )}
      </div>
      <section className="md:col-span-2">
        <h2 className="mb-3 text-lg font-semibold">Reviews</h2>
        {reviews.length === 0 ? (
          <p className="text-sm text-subtle">No reviews yet.</p>
        ) : (
          <ul className="space-y-3">
            {reviews.map((review) => {
              const stars = Math.max(0, Math.min(5, review.rating));
              return (
                <Card as="li" key={review.id} className="p-4">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span aria-label={`${review.rating} out of 5`} className="text-accent-500">
                      {'★'.repeat(stars)}
                      <span className="text-sand-300">{'★'.repeat(5 - stars)}</span>
                    </span>
                    <span className="font-medium">{review.reviewer_name ?? 'Customer'}</span>
                    {review.verified_purchase && (
                      <Badge tone="success" shape="chip">
                        Verified purchase
                      </Badge>
                    )}
                  </div>
                  {review.title && (
                    <p className="mt-2 break-words font-medium">{review.title}</p>
                  )}
                  {review.review_text && (
                    <p className="mt-1 break-words text-muted">{review.review_text}</p>
                  )}
                </Card>
              );
            })}
          </ul>
        )}

        {reviewEligibility === 'eligible' ? (
          <Card
            as="form"
            onSubmit={(event) => void submitReview(event)}
            className="mt-6 space-y-3 p-4"
          >
            <h3 className="font-medium">Write a review</h3>
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-sm">
                <span className="text-subtle">Rating</span>
                <Select
                  variant="inline"
                  value={rating}
                  onChange={(event) => setRating(Number(event.target.value))}
                  className="ml-2"
                >
                  {[5, 4, 3, 2, 1].map((value) => (
                    <option key={value} value={value}>
                      {value} star{value === 1 ? '' : 's'}
                    </option>
                  ))}
                </Select>
              </label>
              <Input
                variant="bare"
                type="text"
                value={reviewTitle}
                onChange={(event) => setReviewTitle(event.target.value)}
                maxLength={150}
                placeholder="Title (optional)"
                aria-label="Review title"
                className="min-w-[12rem] flex-1"
              />
            </div>
            <Textarea
              variant="bare"
              required
              value={reviewText}
              onChange={(event) => setReviewText(event.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="How did it feel, wash and wear?"
              aria-label="Review"
            />
            {reviewError && (
              <Alert tone="error" role="alert">
                {reviewError}
              </Alert>
            )}
            {reviewMessage && (
              <Alert tone="success" role="status">
                {reviewMessage}
              </Alert>
            )}
            <Button type="submit" variant="primary" size="lg" disabled={reviewSubmitting}>
              {reviewSubmitting ? 'Posting…' : 'Post review'}
            </Button>
            <p className="text-xs text-faint">
              Your review will be marked as a verified purchase.
            </p>
          </Card>
        ) : reviewEligibility === 'pending' ? (
          <p className="mt-6 text-sm text-subtle">
            Your order for this item is on the way — you can write a review once it has been
            delivered.
          </p>
        ) : null}
      </section>
    </div>
  );
}
