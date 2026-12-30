import { useEffect, useRef, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import ProductCard from '@/components/ProductCard';
import ProductCardSkeleton from '@/components/ProductCardSkeleton';
import SmartLink from '@/components/SmartLink';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import FilterPill from '@/components/ui/FilterPill';
import {
  API_BASE_URL,
  ApiError,
  CURRENCY,
  DEFAULT_DELIVERY_SETTINGS,
  apiFetch,
  formatPrice,
  type Category,
  type DeliverySettings,
  type Product,
  type ProductListResponse
} from '@/lib/api';
import { DEFAULT_LANDING_CONTENT, useLandingContent } from '@/lib/landing';

function homepageErrorMessage(reason: unknown, fallback: string): string {
  return reason instanceof ApiError ? reason.message : fallback;
}

// One photo per category slug for the "Shop by Category" tiles. Categories are
// editable in the admin panel, so a slug that is not listed here falls back to a
// neutral bedroom shot instead of breaking the tile.
const CATEGORY_IMAGES: Record<string, string> = {
  bedsheets:           'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=400&h=400&fit=crop',
  'duvet-sets':        'https://images.unsplash.com/photo-1629140727571-9b5c6f6267b4?w=400&h=400&fit=crop',
  mattresses:          'https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?w=400&h=400&fit=crop',
  'mattress-toppers':  'https://images.unsplash.com/photo-1540518614846-7eded433c457?w=400&h=400&fit=crop',
  'mattress-protectors': 'https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?w=400&h=400&fit=crop',
  pillows:             'https://images.unsplash.com/photo-1584100936595-c0654b55a2e2?w=400&h=400&fit=crop',
  towels:              'https://images.unsplash.com/photo-1638232928539-6e91c47ddec5?w=400&h=400&fit=crop',
  blankets:            'https://images.unsplash.com/photo-1579656381226-5fc0f0100c3b?w=400&h=400&fit=crop',
  'rugs-mats':         'https://images.unsplash.com/photo-1600166898405-da9535204843?w=400&h=400&fit=crop',
  curtains:            'https://images.unsplash.com/photo-1509644851169-2acc08aa25b5?w=400&h=400&fit=crop',
  'window-blinds':     'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?w=400&h=400&fit=crop',
  'combos-bundles':    'https://images.unsplash.com/photo-1616594039964-ae9021a400a0?w=400&h=400&fit=crop'
};
const CATEGORY_IMAGE_FALLBACK =
  'https://images.unsplash.com/photo-1615874959474-d609969a20ed?w=400&h=400&fit=crop';

/**
 * The homepage is assembled from several public endpoints. Retry transient
 * network/5xx failures once so a cold API start does not leave the storefront
 * empty on first paint.
 */
async function fetchHomepage<T>(path: string): Promise<T> {
  try {
    return await apiFetch<T>(path);
  } catch (caught) {
    const transient =
      caught instanceof ApiError && (caught.status === 0 || caught.status >= 500);
    if (!transient) throw caught;
    await new Promise((resolve) => setTimeout(resolve, 600));
    return apiFetch<T>(path);
  }
}

export default function HomePage() {
  const router = useRouter();
  const { content } = useLandingContent();

  const [categories, setCategories] = useState<Category[]>([]);
  const [featuredProducts, setFeaturedProducts] = useState<Product[]>([]);
  const [secondProducts, setSecondProducts] = useState<Product[]>([]);
  const [thirdProducts, setThirdProducts] = useState<Product[]>([]);
  const [shopTheLookProducts, setShopTheLookProducts] = useState<Product[]>([]);
  const [mainProducts, setMainProducts] = useState<Product[]>([]);
  const [deliverySettings, setDeliverySettings] = useState<DeliverySettings>(
    DEFAULT_DELIVERY_SETTINGS
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [searchInput, setSearchInput] = useState('');

  const carouselRef = useRef<HTMLDivElement>(null);
  const carousel2Ref = useRef<HTMLDivElement>(null);
  const [carousel2Index, setCarousel2Index] = useState(0);
  const carousel3Ref = useRef<HTMLDivElement>(null);
  const [carouselIndex, setCarouselIndex] = useState(0);
  const primaryFreeDeliveryThreshold =
    CURRENCY === 'USD'
      ? deliverySettings.usd_free_delivery_threshold
      : deliverySettings.ngn_free_delivery_threshold;
  const brandDeliveryCopy =
    primaryFreeDeliveryThreshold && primaryFreeDeliveryThreshold > 0
      ? `Premium Egyptian cotton bedding, free delivery on orders of ${formatPrice(primaryFreeDeliveryThreshold, CURRENCY)} or more.`
      : 'Premium Egyptian cotton bedding, delivered with care.';

  useEffect(() => {
    let active = true;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        // Load sections independently: a failure in one endpoint must not hide
        // the sections that did load.
        const [categoriesResult, productsResult, deliveryResult] = await Promise.allSettled([
          fetchHomepage<Category[]>('/api/categories'),
          fetchHomepage<ProductListResponse>('/api/products?show_on_homepage=true&limit=100'),
          fetchHomepage<DeliverySettings>('/api/delivery-settings')
        ]);
        if (!active) return;

        const failures: string[] = [];

        if (categoriesResult.status === 'fulfilled') {
          setCategories(categoriesResult.value);
        } else {
          failures.push(
            homepageErrorMessage(categoriesResult.reason, 'Could not load categories.')
          );
        }

        if (productsResult.status === 'fulfilled') {
          const homepageProducts = productsResult.value.items;
          const featured = homepageProducts
            .filter((product) => (product.homepage_sections ?? []).includes('best_of_sale'))
            .slice(0, 8);
          const arrivals = homepageProducts.slice(0, 8);
          const trending = homepageProducts
            .filter((product) => (product.homepage_sections ?? []).includes('new_trending'))
            .slice(0, 8);
          const shopTheLook = homepageProducts
            .filter((product) => (product.homepage_sections ?? []).includes('shop_the_look'))
            .slice(0, 8);
          const shownIds = new Set(
            [...featured, ...arrivals, ...trending, ...shopTheLook].map((product) => product.id)
          );

          setFeaturedProducts(featured);
          setSecondProducts(arrivals);
          setThirdProducts(trending);
          setShopTheLookProducts(shopTheLook);
          setMainProducts(
            homepageProducts.filter((product) => !shownIds.has(product.id)).slice(0, 9)
          );
        } else {
          failures.push(homepageErrorMessage(productsResult.reason, 'Could not load products.'));
        }

        if (deliveryResult.status === 'fulfilled') {
          setDeliverySettings(deliveryResult.value);
        }

        const uniqueFailures = [...new Set(failures)];
        setError(uniqueFailures.length > 0 ? uniqueFailures.join(' ') : null);
      } catch (caught) {
        if (!active) return;
        setError(caught instanceof ApiError ? caught.message : 'Could not load the catalogue.');
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [reloadKey]);

  function submitSearch() {
    const term = searchInput.trim();
    void router.push(term ? `/products?search=${encodeURIComponent(term)}` : '/products');
  }

  function carouselScroll(dir: 1 | -1) {
    const el = carouselRef.current;
    if (!el) return;
    const cardW = el.firstElementChild
      ? (el.firstElementChild as HTMLElement).offsetWidth
      : el.offsetWidth;
    el.scrollBy({ left: dir * (cardW + 12), behavior: 'smooth' });
  }

  function onCarouselScroll() {
    const el = carouselRef.current;
    if (!el) return;
    const cardW = el.firstElementChild
      ? (el.firstElementChild as HTMLElement).offsetWidth
      : el.offsetWidth;
    setCarouselIndex(Math.round(el.scrollLeft / (cardW + 12)));
  }

  function carousel2Scroll(dir: 1 | -1) {
    const el = carousel2Ref.current;
    if (!el) return;
    const cardW = el.firstElementChild
      ? (el.firstElementChild as HTMLElement).offsetWidth
      : el.offsetWidth;
    el.scrollBy({ left: dir * (cardW + 12), behavior: 'smooth' });
  }

  function onCarousel2Scroll() {
    const el = carousel2Ref.current;
    if (!el) return;
    const cardW = el.firstElementChild
      ? (el.firstElementChild as HTMLElement).offsetWidth
      : el.offsetWidth;
    setCarousel2Index(Math.round(el.scrollLeft / (cardW + 12)));
  }

  function carousel3Scroll(dir: 1 | -1) {
    const el = carousel3Ref.current;
    if (!el) return;
    const cardW = el.firstElementChild
      ? (el.firstElementChild as HTMLElement).offsetWidth
      : el.offsetWidth;
    el.scrollBy({ left: dir * (cardW + 12), behavior: 'smooth' });
  }

  return (
    <>
      <Head>
        <title>AffordableComfort</title>
      </Head>

      {/* ── Search and category entry points ── */}
      <section aria-label="Search products and categories" className="mb-6">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submitSearch();
          }}
          role="search"
          className="flex h-11 w-full max-w-xl items-center rounded-control border border-line-strong bg-surface pr-1 focus-within:border-ink"
        >
          <input
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            maxLength={100}
            placeholder="Search products…"
            aria-label="Search products"
            className="h-full min-w-0 flex-1 bg-transparent px-3 py-0 text-sm outline-none placeholder:text-faint"
          />
          {searchInput && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearchInput('')}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-faint transition-colors hover:bg-canvas hover:text-ink"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3 w-3" aria-hidden>
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          )}
          <button
            type="submit"
            aria-label="Search"
            className="ml-1 mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink text-surface transition-colors hover:bg-sand-700"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden>
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.35-4.35" />
            </svg>
          </button>
        </form>

        {categories.length > 0 && (
          <div className="mt-3 flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <FilterPill as={Link} href="/products" className="shrink-0">
              All products
            </FilterPill>
            {categories.map((category) => (
              <FilterPill
                key={category.id}
                as={Link}
                href={`/category/${category.slug}`}
                className="shrink-0"
              >
                {category.name}
              </FilterPill>
            ))}
          </div>
        )}
      </section>

      {error && (
        <Alert tone="error" role="alert" className="mb-6">
          <p className="font-medium">We couldn&apos;t load the catalogue.</p>
          <p className="mt-1 break-words">{error}</p>
          {process.env.NODE_ENV !== 'production' && (
            <p className="mt-2 break-words text-danger-600/80">
              API base: <code className="font-mono break-all">{API_BASE_URL}</code>
            </p>
          )}
          <Button
            type="button"
            variant="secondary"
            size="xs"
            className="mt-3"
            onClick={() => setReloadKey((value) => value + 1)}
          >
            Try again
          </Button>
        </Alert>
      )}

      {/* ── Best of Sale carousel ── */}
      {!loading && featuredProducts.length > 0 && (
        <section aria-label={content.featured_heading || 'Best of Sale'} className="mb-10">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold tracking-tight text-ink">{content.featured_heading}</h2>
            <div className="flex items-center gap-2">
              <Link
                href="/products?section=best_of_sale"
                className="text-xs font-medium text-muted underline underline-offset-2 transition-colors hover:text-ink"
              >
                View all
              </Link>
              <button
                aria-label="Scroll left"
                onClick={() => carouselScroll(-1)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas hover:text-ink"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4"
                  aria-hidden
                >
                  <path d="M15 18l-6-6 6-6" />
                </svg>
              </button>
              <button
                aria-label="Scroll right"
                onClick={() => carouselScroll(1)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas hover:text-ink"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4"
                  aria-hidden
                >
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </button>
            </div>
          </div>

          {/* Scroll track — cards sized in vw so every card is identical */}
          <div
            ref={carouselRef}
            onScroll={onCarouselScroll}
            className="flex gap-3 overflow-x-auto pb-2 snap-x snap-mandatory scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {featuredProducts.map((product) => (
              <div
                key={product.id}
                className="w-[65vw] shrink-0 snap-start sm:w-[44vw] lg:w-[28vw] xl:w-[22vw]"
              >
                <ProductCard product={product} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── Best of Sale skeleton ── */}
      {loading && (
        <section aria-label={content.featured_heading || 'Best of Sale'} className="mb-10">
          <div className="mb-4 h-6 w-40 rounded-chip bg-canvas" />
          <div className="flex gap-3 overflow-hidden">
            {[0, 1, 2].map((k) => (
              <div
                key={k}
                className="w-[65vw] shrink-0 snap-start sm:w-[44vw] lg:w-[28vw] xl:w-[22vw]"
              >
                <ProductCardSkeleton />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── Banner image with text overlay ── */}
      <div className="relative mb-8 overflow-hidden -mx-4 sm:-mx-6 lg:-mx-10" id="products">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={content.banner_image_url || DEFAULT_LANDING_CONTENT.banner_image_url}
          alt={content.banner_image_alt}
          loading="lazy"
          className="w-full object-cover"
          style={{ aspectRatio: '16/5' }}
        />
        {/* Gradient so text is readable over any image brightness */}
        <div className="absolute inset-0 bg-gradient-to-r from-black/60 via-black/30 to-transparent" />
        <div className="absolute inset-0 flex items-center px-6 sm:px-10 lg:px-14">
          <div className="max-w-lg">
            {content.banner_eyebrow.trim() && (
              <p className="text-xs uppercase tracking-[0.2em] text-white/70">
                {content.banner_eyebrow}
              </p>
            )}
            {content.banner_title.trim() && (
              <h2 className="mt-2 whitespace-pre-line text-xl font-semibold leading-snug tracking-tight text-white sm:text-2xl lg:text-3xl">
                {content.banner_title}
              </h2>
            )}
            {content.banner_description.trim() && (
              <p className="mt-2 text-sm text-white/80 sm:text-base">
                {content.banner_description}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* ── Shop by Category carousel ── */}
      {categories.length > 0 && (
        <section aria-label={content.category_heading || 'Shop by Category'} className="mb-10">
          <div className="mb-4">
            <h2 className="text-lg font-semibold tracking-tight text-ink">{content.category_heading}</h2>
          </div>
          <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {categories.map((category) => {
              const img = CATEGORY_IMAGES[category.slug] ?? CATEGORY_IMAGE_FALLBACK;
              return (
                <Link
                  key={category.id}
                  href={`/category/${category.slug}`}
                  className="relative w-[42vw] shrink-0 snap-start overflow-hidden sm:w-[28vw] lg:w-[18vw]"
                  style={{ aspectRatio: '1 / 1' }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img}
                    alt={category.name}
                    loading="lazy"
                    className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
                  <span className="absolute bottom-3 left-3 right-3 text-left text-sm font-semibold text-white underline underline-offset-2 drop-shadow">
                    {category.name}
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Shop by Category skeleton ── */}
      {loading && (
        <section aria-label={content.category_heading || 'Shop by Category'} className="mb-10">
          <div className="mb-4 h-6 w-44 rounded-chip bg-canvas" />
          <div className="flex gap-3 overflow-hidden">
            {[0, 1, 2, 3].map((k) => (
              <div key={k} className="w-[42vw] shrink-0 bg-canvas sm:w-[28vw] lg:w-[18vw]" style={{ aspectRatio: '1 / 1' }} />
            ))}
          </div>
        </section>
      )}

      {/* ── New arrivals carousel ── */}
      {!loading && secondProducts.length > 0 && (
        <section aria-label="New arrivals" className="mb-10">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold tracking-tight text-ink">New arrivals</h2>
            <div className="flex items-center gap-2">
              <Link
                href="/products"
                className="text-xs font-medium text-muted underline underline-offset-2 transition-colors hover:text-ink"
              >
                View all
              </Link>
              <button
                aria-label="Scroll left"
                onClick={() => carousel2Scroll(-1)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas hover:text-ink"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                  <path d="M15 18l-6-6 6-6" />
                </svg>
              </button>
              <button
                aria-label="Scroll right"
                onClick={() => carousel2Scroll(1)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas hover:text-ink"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </button>
            </div>
          </div>
          <div
            ref={carousel2Ref}
            onScroll={onCarousel2Scroll}
            className="flex gap-3 overflow-x-auto pb-2 snap-x snap-mandatory scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {secondProducts.map((product) => (
              <div
                key={product.id}
                className="w-[65vw] shrink-0 snap-start sm:w-[44vw] lg:w-[28vw] xl:w-[22vw]"
              >
                <ProductCard product={product} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── New arrivals skeleton ── */}
      {loading && (
        <section aria-label="New arrivals" className="mb-10">
          <div className="mb-4 h-6 w-36 rounded-chip bg-canvas" />
          <div className="flex gap-3 overflow-hidden">
            {[0, 1, 2].map((k) => (
              <div key={k} className="w-[65vw] shrink-0 sm:w-[44vw] lg:w-[28vw] xl:w-[22vw]">
                <ProductCardSkeleton />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── Video + brand panel ── */}
      <div className="mb-10 grid grid-cols-1">

        {/* Video */}
        <div className="relative overflow-hidden [aspect-ratio:20/19] md:[aspect-ratio:40/19] -mx-4 sm:-mx-6 lg:-mx-10">
          <video
            autoPlay
            muted
            loop
            playsInline
            disablePictureInPicture
            aria-hidden
            className="absolute inset-0 h-full w-full object-cover"
            poster={content.video_poster_url || DEFAULT_LANDING_CONTENT.video_poster_url}
          >
            <source
              src={content.video_url || DEFAULT_LANDING_CONTENT.video_url}
              type="video/mp4"
            />
          </video>
          <div className="absolute inset-0 bg-black/40" />
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center sm:p-8">
            {content.video_heading.trim() && (
              <h2 className="whitespace-pre-line text-2xl font-semibold leading-snug tracking-tight text-white sm:text-3xl">
                {content.video_heading}
              </h2>
            )}
            {content.video_description.trim() && (
              <p className="mt-2 text-sm text-white/80 sm:text-base">
                {content.video_description}
              </p>
            )}
            {content.video_cta_label.trim() && (
              <SmartLink
                href={content.video_cta_href}
                className="mt-5 inline-flex items-center gap-2 rounded-control bg-white px-5 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-sand-100"
              >
                {content.video_cta_label}
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                  <path d="M5 12h14M12 5l7 7-7 7" />
                </svg>
              </SmartLink>
            )}
          </div>
        </div>

        {/* Brand panel */}
        <div className="flex flex-col items-center justify-center gap-5 bg-brand p-8 text-center sm:p-10 -mx-4 sm:-mx-6 lg:-mx-10">
          <h2 className="text-2xl font-semibold leading-snug tracking-tight text-white sm:text-3xl">
            Made for<br />comfort &amp; care.
          </h2>
          <p className="text-sm text-white/80">{brandDeliveryCopy}</p>
          <Link
            href="/products"
            className="inline-flex items-center gap-2 rounded-control bg-white px-5 py-2.5 text-sm font-semibold text-brand transition-colors hover:bg-white/90"
          >
            Shop the range
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          </Link>
        </div>
      </div>

      {/* ── New & Trending carousel ── */}
      {!loading && thirdProducts.length > 0 && (
        <section aria-label="New &amp; Trending" className="mb-10">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold tracking-tight text-ink">New &amp; Trending</h2>
            <div className="flex items-center gap-2">
              <Link
                href="/products?section=new_trending"
                className="text-xs font-medium text-muted underline underline-offset-2 transition-colors hover:text-ink"
              >
                View all
              </Link>
              <button aria-label="Scroll left" onClick={() => carousel3Scroll(-1)} className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas hover:text-ink">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>
              </button>
              <button aria-label="Scroll right" onClick={() => carousel3Scroll(1)} className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas hover:text-ink">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden><path d="M9 18l6-6-6-6" /></svg>
              </button>
            </div>
          </div>
          <div ref={carousel3Ref} className="flex gap-3 overflow-x-auto pb-2 snap-x snap-mandatory scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {thirdProducts.map((product) => (
              <div key={product.id} className="w-[65vw] shrink-0 snap-start sm:w-[44vw] lg:w-[28vw] xl:w-[22vw]">
                <ProductCard product={product} />
              </div>
            ))}
          </div>
        </section>
      )}
      {loading && (
        <section aria-label="New &amp; Trending" className="mb-10">
          <div className="mb-4 h-6 w-40 rounded-chip bg-canvas" />
          <div className="flex gap-3 overflow-hidden">
            {[0, 1, 2].map((k) => (
              <div key={k} className="w-[65vw] shrink-0 sm:w-[44vw] lg:w-[28vw] xl:w-[22vw]"><ProductCardSkeleton /></div>
            ))}
          </div>
        </section>
      )}

      {/* ── Shop the Look ── */}
      {!loading && shopTheLookProducts.length > 0 && (
        <section aria-label="Shop the Look" className="mb-10 -mx-4 sm:-mx-6 lg:-mx-10 bg-[#5a1a2a]/8 px-4 py-6 sm:px-6 lg:px-10">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold tracking-tight text-ink">Shop the Look</h2>
            <Link
              href="/products?section=shop_the_look"
              className="text-xs font-medium text-muted underline underline-offset-2 transition-colors hover:text-ink"
            >
              View all
            </Link>
          </div>
          <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {shopTheLookProducts.map((product) => (
              <div key={product.id} className="w-[65vw] shrink-0 snap-start sm:w-[44vw] lg:w-[28vw] xl:w-[22vw]">
                <Link href={`/product/${product.slug}`} className="group flex flex-col items-center">
                  <div className="relative w-full overflow-hidden bg-canvas" style={{ aspectRatio: '4/3' }}>
                    {product.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={product.image_url} alt={product.name} loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-faint">No photo</div>
                    )}
                  </div>
                  <p className="mt-2 truncate text-center text-sm font-semibold text-ink">{product.name}</p>
                  <span className="mt-2 inline-block w-fit rounded-full border border-[#5a1a2a] px-2.5 py-0.5 text-center text-xs font-semibold text-[#5a1a2a] transition-colors group-hover:bg-[#5a1a2a] group-hover:text-white">Shop Now</span>
                </Link>
              </div>
            ))}
          </div>
        </section>
      )}
      {loading && (
        <section aria-label="Shop the Look" className="mb-10">
          <div className="mb-4 h-6 w-36 rounded-chip bg-canvas" />
          <div className="flex gap-3 overflow-hidden">
            {[0, 1, 2, 3].map((k) => (
              <div key={k} className="w-[42vw] shrink-0 sm:w-[28vw] lg:w-[18vw]">
                <div className="bg-canvas" style={{ aspectRatio: '1/1' }} />
                <div className="mt-2 h-4 w-3/4 rounded-chip bg-canvas" />
              </div>
            ))}
          </div>
        </section>
      )}


      {/* ── Video banner 2 ── */}
      <div className="relative mb-10 overflow-hidden -mx-4 sm:-mx-6 lg:-mx-10 aspect-square md:[aspect-ratio:2/1]">
        <video
          autoPlay
          muted
          loop
          playsInline
          disablePictureInPicture
          aria-hidden
          className="absolute inset-0 h-full w-full object-cover"
          poster="https://res.cloudinary.com/dv0t9hk7/video/upload/so_0,w_1280,q_auto,f_jpg/v1797359016/1.jpg"
        >
          <source
            src="https://res.cloudinary.com/dv0t9hk7/video/upload/q_auto,vc_auto,w_1280/v1797359016/1.mp4"
            type="video/mp4"
          />
        </video>
      </div>

      {/* ── Main product grid ── */}
      {!loading && mainProducts.length > 0 && (
        <section aria-label="More products from AffordableComfort" className="mb-10">
          <h2 className="mb-4 text-lg font-semibold tracking-tight text-ink">More</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
            {mainProducts.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
          <div className="mt-8 flex justify-center">
            <Link
              href="/products"
              className="inline-flex items-center gap-2 rounded-full border border-[#5a1a2a]/40 px-6 py-2.5 text-sm font-semibold text-[#5a1a2a] transition-colors hover:bg-[#5a1a2a] hover:text-white"
            >
              View More Products
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                <path d="M5 12h14M12 5l7 7-7 7" />
              </svg>
            </Link>
          </div>
        </section>
      )}
      {loading && (
        <section aria-label="More products from AffordableComfort" className="mb-10">
          <div className="mb-4 h-6 w-36 rounded-chip bg-canvas" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => (
              <ProductCardSkeleton key={k} />
            ))}
          </div>
        </section>
      )}

      {/* ── Why AffordableComfort ── */}
      <section className="mb-10 -mx-4 sm:-mx-6 lg:-mx-10 bg-[#5a1a2a]/8 px-6 py-12 text-center sm:px-10 sm:py-16">
        <h2 className="mt-3 text-2xl font-semibold tracking-tight text-ink sm:text-3xl lg:text-4xl">
          Why AffordableComfort?
        </h2>
        <div className="mt-10 grid grid-cols-1 gap-8 sm:grid-cols-3">
          <div className="flex flex-col items-center gap-2">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className="h-8 w-8 text-[#5a1a2a]/70" aria-hidden>
              <path d="M12 22s-8-4-8-10V5l8-3 8 3v7c0 6-8 10-8 10z" />
              <polyline points="9 12 11 14 15 10" />
            </svg>
            <p className="text-sm font-semibold text-ink">Premium Quality Promise</p>
            <p className="text-xs text-muted">What you order is what you get</p>
          </div>
          <div className="flex flex-col items-center gap-2">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className="h-8 w-8 text-[#5a1a2a]/70" aria-hidden>
              <rect x="1" y="3" width="15" height="13" rx="1" />
              <path d="M16 8h4l3 5v3h-7V8z" />
              <circle cx="5.5" cy="18.5" r="2.5" />
              <circle cx="18.5" cy="18.5" r="2.5" />
            </svg>
            <p className="text-sm font-semibold text-ink">Nationwide Delivery</p>
            <p className="text-xs text-muted">We deliver to every state in Nigeria</p>
          </div>
          <div className="flex flex-col items-center gap-2">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className="h-8 w-8 text-[#5a1a2a]/70" aria-hidden>
              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
            </svg>
            <p className="text-sm font-semibold text-ink">Fast delivery</p>
            <p className="text-xs text-muted">Order today, delivered to your door</p>
          </div>
        </div>

        {/* Testimonials carousel */}
        <div className="mt-12">
          <h3 className="mb-6 text-center text-sm uppercase tracking-[0.2em] text-muted">What our customers say</h3>
          <div className="flex gap-4 overflow-x-auto snap-x snap-mandatory scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden pb-2">
            {[
              { title: "Exceeded my expectations!", body: "The sheets arrived exactly as shown. Soft, well-packaged and true to the photos. I'll definitely be ordering again.", name: "Adaeze O., Abuja" },
              { title: "Best bedding I've owned", body: "I was sceptical ordering online but AffordableComfort delivered. The duvet cover is thick, beautiful and my bedroom looks transformed.", name: "Chukwuemeka I., Lagos" },
              { title: "Fast and reliable", body: "Ordered on a Monday, delivered to Ibadan by Wednesday. The quality is outstanding and the price is very fair.", name: "Funmilola A., Ibadan" },
              { title: "Exactly as described", body: "No surprises — what you see is literally what you get. The towel set is super absorbent and still looks great after washing.", name: "Hauwa M., Kano" },
              { title: "Great customer experience", body: "I had a question before ordering and the team responded quickly on WhatsApp. The pillowcases are gorgeous — very premium feel.", name: "Taiwo B., Port Harcourt" },
            ].map((t, i) => (
              <div key={i} className="w-[80vw] shrink-0 snap-start rounded-lg border border-[#5a1a2a]/20 bg-surface p-6 text-center sm:w-[44vw] lg:w-[28vw]">
                <p className="text-sm font-semibold text-ink">&ldquo;{t.title}&rdquo;</p>
                <p className="mt-3 text-xs leading-relaxed text-subtle">{t.body}</p>
                <p className="mt-4 text-xs font-medium text-[#5a1a2a]/70">— {t.name}</p>
              </div>
            ))}
          </div>
        </div>

        <Link
          href="/products"
          className="mt-10 inline-flex items-center gap-2 rounded-full border border-[#5a1a2a]/40 px-6 py-2.5 text-sm font-semibold text-[#5a1a2a] transition-colors hover:bg-[#5a1a2a] hover:text-white"
        >
          Shop the collection
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
            <path d="M5 12h14M12 5l7 7-7 7" />
          </svg>
        </Link>
      </section>

    </>
  );
}
