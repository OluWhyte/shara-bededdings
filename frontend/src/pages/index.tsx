import { useCallback, useEffect, useRef, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import ProductCard from '@/components/ProductCard';
import ProductCardSkeleton from '@/components/ProductCardSkeleton';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import EmptyState from '@/components/ui/EmptyState';
import { Input, Select } from '@/components/ui/Field';
import FilterPill from '@/components/ui/FilterPill';
import { API_BASE_URL, ApiError, apiFetch, toNumber, type Category, type Product } from '@/lib/api';

type SortOption = 'newest' | 'price-asc' | 'price-desc' | 'name';

const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'price-asc', label: 'Price: low to high' },
  { value: 'price-desc', label: 'Price: high to low' },
  { value: 'name', label: 'Name: A–Z' },
];

function parsePriceInput(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export default function HomePage() {
  const router = useRouter();
  const activeCategory = typeof router.query.category === 'string' ? router.query.category : null;
  const activeSearch = typeof router.query.search === 'string' ? router.query.search : '';

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState(activeSearch);
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('newest');

  const carouselRef = useRef<HTMLDivElement>(null);
  const [carouselIndex, setCarouselIndex] = useState(0);
  const [sortOpen, setSortOpen] = useState(false);
  const sortRef = useRef<HTMLDivElement>(null);

  // Close sort dropdown when clicking outside
  useEffect(() => {
    if (!sortOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (sortRef.current && !sortRef.current.contains(e.target as Node)) {
        setSortOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [sortOpen]);

  useEffect(() => {
    setSearchInput(activeSearch);
  }, [activeSearch]);

  const load = useCallback(async (category: string | null, search: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (category) params.set('category', category);
      if (search) params.set('search', search);
      const queryString = params.toString();

      const [nextCategories, nextProducts] = await Promise.all([
        apiFetch<Category[]>('/api/categories'),
        apiFetch<Product[]>(`/api/products${queryString ? `?${queryString}` : ''}`),
      ]);
      setCategories(nextCategories);
      setProducts(nextProducts);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not load the catalogue.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!router.isReady) return;
    void load(activeCategory, activeSearch);
  }, [router.isReady, activeCategory, activeSearch, load]);

  function submitSearch() {
    const term = searchInput.trim();
    void router.push(term ? `/?search=${encodeURIComponent(term)}` : '/');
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

  const featuredProducts = products.slice(0, 8);

  const minPriceValue = parsePriceInput(minPrice);
  const maxPriceValue = parsePriceInput(maxPrice);
  const hasPriceFilters = minPrice.trim() !== '' || maxPrice.trim() !== '';
  const hasFilters = hasPriceFilters || sortBy !== 'newest';

  const visibleProducts = products
    .filter((product) => {
      const price = toNumber(product.price);
      if (minPriceValue !== null && price < minPriceValue) return false;
      if (maxPriceValue !== null && price > maxPriceValue) return false;
      return true;
    })
    .sort((a, b) => {
      switch (sortBy) {
        case 'price-asc':
          return toNumber(a.price) - toNumber(b.price);
        case 'price-desc':
          return toNumber(b.price) - toNumber(a.price);
        case 'name':
          return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        default:
          return b.created_at.localeCompare(a.created_at);
      }
    });

  function clearFilterBox() {
    setMinPrice('');
    setMaxPrice('');
    setSortBy('newest');
  }

  return (
    <>
      <Head>
        <title>
          {activeSearch
            ? `Search: ${activeSearch} | Shara Beddings`
            : 'Shara Beddings & Interiors'}
        </title>
      </Head>

      {/* ── Search & filters ── */}
      <section aria-label="Search, categories and filters" className="mb-6">

        {/* Row 1: search bar + sort dropdown on one row */}
        <div className="flex flex-nowrap items-stretch gap-2 sm:gap-3">
          {/* Search — flexible width, matched height with the filter control */}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submitSearch();
            }}
            role="search"
            className="flex h-11 min-w-0 flex-1 items-center rounded-control border border-line-strong bg-surface pr-1 focus-within:border-ink sm:max-w-md lg:max-w-xl"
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
            {activeSearch && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchInput('');
                  void router.push(
                    activeCategory ? `/?category=${encodeURIComponent(activeCategory)}` : '/',
                  );
                }}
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

          {/* Sort — custom dropdown so we control the popup size */}
          <div ref={sortRef} className="relative flex-1">
            <button
              type="button"
              onClick={() => setSortOpen((o) => !o)}
              aria-haspopup="listbox"
              aria-expanded={sortOpen}
              className="flex h-11 w-full items-center gap-2 rounded-control border border-line-strong bg-surface px-3 text-sm focus:outline-none"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-muted" aria-hidden>
                <line x1="4" y1="6" x2="20" y2="6" />
                <line x1="7" y1="12" x2="17" y2="12" />
                <line x1="10" y1="18" x2="14" y2="18" />
              </svg>
              <span className="flex-1 truncate text-left text-sm text-ink">
                {SORT_OPTIONS.find((o) => o.value === sortBy)?.label}
              </span>
            </button>

            {sortOpen && (
              <ul
                role="listbox"
                aria-label="Sort products"
                className="absolute left-0 top-full z-30 mt-1 w-full min-w-[14rem] overflow-hidden rounded-control border border-line bg-surface shadow-lg"
              >
                {SORT_OPTIONS.map((option) => (
                  <li
                    key={option.value}
                    role="option"
                    aria-selected={sortBy === option.value}
                    onClick={() => { setSortBy(option.value); setSortOpen(false); }}
                    className={`cursor-pointer px-4 py-3 text-sm transition-colors hover:bg-canvas ${
                      sortBy === option.value ? 'font-medium text-ink' : 'text-muted'
                    }`}
                  >
                    {option.label}
                  </li>
                ))}

                {/* Price range inside the dropdown */}
                <li role="presentation" className="border-t border-line px-4 py-4">
                  <p className="mb-3 text-xs font-medium uppercase tracking-widest text-faint">
                    Price range
                  </p>
                  <div className="flex items-center gap-2">
                    <Input
                      id="price-min"
                      variant="bare"
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      value={minPrice}
                      onChange={(event) => setMinPrice(event.target.value)}
                      placeholder="Min ₦"
                      aria-label="Minimum price"
                      className="flex-1 py-2 text-sm"
                    />
                    <span aria-hidden className="text-sm text-faint">–</span>
                    <Input
                      id="price-max"
                      variant="bare"
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      value={maxPrice}
                      onChange={(event) => setMaxPrice(event.target.value)}
                      placeholder="Max ₦"
                      aria-label="Maximum price"
                      className="flex-1 py-2 text-sm"
                    />
                  </div>
                  {hasFilters && (
                    <button
                      type="button"
                      onClick={() => { clearFilterBox(); setSortOpen(false); }}
                      className="mt-3 w-full rounded-control border border-line py-2 text-xs text-muted transition-colors hover:bg-canvas hover:text-ink"
                    >
                      Reset filters
                    </button>
                  )}
                </li>
              </ul>
            )}
          </div>
        </div>

        {/* Row 2: category pills — single scrollable row */}
        <div className="mt-3 flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <FilterPill as={Link} href="/" active={!activeCategory} className="shrink-0">
            All
          </FilterPill>
          {categories.map((category) => (
            <FilterPill
              key={category.id}
              as={Link}
              href={`/?category=${category.slug}`}
              active={activeCategory === category.slug}
              className="shrink-0"
            >
              {category.name}
            </FilterPill>
          ))}
        </div>

        {/* Product count */}
        {!loading && (
          <div className="mt-2 text-xs text-faint">
            {visibleProducts.length} {visibleProducts.length === 1 ? 'product' : 'products'}
          </div>
        )}
      </section>

      {/* ── Best of Sale carousel ── */}
      {!loading && featuredProducts.length > 0 && (
        <section aria-label="Best of Sale" className="mb-10">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold tracking-tight text-ink">Best of Sale</h2>
            <div className="flex items-center gap-1">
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
        <section aria-label="Best of Sale" className="mb-10">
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
      <div className="relative mb-8 overflow-hidden rounded-panel" id="products">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=1600&h=500&fit=crop"
          alt="Shara Beddings lifestyle"
          loading="lazy"
          className="w-full object-cover"
          style={{ aspectRatio: '16/5' }}
        />
        {/* Gradient so text is readable over any image brightness */}
        <div className="absolute inset-0 bg-gradient-to-r from-black/60 via-black/30 to-transparent" />
        <div className="absolute inset-0 flex items-center px-6 sm:px-10 lg:px-14">
          <div className="max-w-lg">
            <p className="text-xs uppercase tracking-[0.2em] text-white/70">
              Bedding &amp; interiors
            </p>
            <h2 className="mt-2 text-xl font-semibold leading-snug tracking-tight text-white sm:text-2xl lg:text-3xl">
              Everything you need for a better night&apos;s sleep.
            </h2>
            <p className="mt-2 text-sm text-white/80 sm:text-base">
              Egyptian cotton sheet sets, duvets, pillows and towels — made to be washed and used for years.
            </p>
          </div>
        </div>
      </div>

      {/* ── Shop by Category carousel ── */}
      {categories.length > 0 && (
        <section aria-label="Shop by Category" className="mb-10">
          <div className="mb-4">
            <h2 className="text-lg font-semibold tracking-tight text-ink">Shop by Category</h2>
          </div>
          <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {categories.map((category) => {
              const CATEGORY_IMAGES: Record<string, string> = {
                'sheet-sets':       'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=400&h=400&fit=crop',
                'duvets-covers':    'https://images.unsplash.com/photo-1629140727571-9b5c6f6267b4?w=400&h=400&fit=crop',
                'pillows':          'https://images.unsplash.com/photo-1584100936595-c0654b55a2e2?w=400&h=400&fit=crop',
                'pillowcases':      'https://images.unsplash.com/photo-1567016432779-094069958ea5?w=400&h=400&fit=crop',
                'towels':           'https://images.unsplash.com/photo-1620912189860-62d975f4f1c0?w=400&h=400&fit=crop',
                'throws-blankets':  'https://images.unsplash.com/photo-1558618666-fcd25c85cd64?w=400&h=400&fit=crop',
                'interior-decor':   'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=400&h=400&fit=crop',
              };
              const img = CATEGORY_IMAGES[category.slug] ??
                'https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?w=400&h=400&fit=crop';
              return (
                <Link
                  key={category.id}
                  href={`/category/${category.slug}`}
                  className="relative w-[42vw] shrink-0 snap-start overflow-hidden rounded-panel sm:w-[28vw] lg:w-[18vw]"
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
        <section aria-label="Shop by Category" className="mb-10">
          <div className="mb-4 h-6 w-44 rounded-chip bg-canvas" />
          <div className="flex gap-3 overflow-hidden">
            {[0, 1, 2, 3].map((k) => (
              <div key={k} className="w-[42vw] shrink-0 rounded-panel bg-canvas sm:w-[28vw] lg:w-[18vw]" style={{ aspectRatio: '1 / 1' }} />
            ))}
          </div>
        </section>
      )}

      {/* ── Video divider ── */}
      <div className="relative mb-10 overflow-hidden rounded-panel" style={{ aspectRatio: '4/5' }}>
        <video
          autoPlay
          muted
          loop
          playsInline
          disablePictureInPicture
          aria-hidden
          className="h-full w-full object-cover"
          poster="https://res.cloudinary.com/dv0t9hk7/video/upload/so_0,w_1280,q_auto,f_jpg/v1797359016/1.jpg"
        >
          <source
            src="https://res.cloudinary.com/dv0t9hk7/video/upload/q_auto,vc_auto,w_1280/v1797359016/1.mp4"
            type="video/mp4"
          />
        </video>

        {/* Overlay */}
        <div className="absolute inset-0 bg-black/40" />

        {/* Content — centred vertically and horizontally */}
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center sm:p-8">
          <h2 className="text-2xl font-semibold leading-snug tracking-tight text-white sm:text-3xl">
            Wrap yourself in<br />something beautiful.
          </h2>
          <p className="mt-2 text-sm text-white/80 sm:text-base">
            Discover our latest arrivals — from cloud-soft duvets to spa-quality towels.
          </p>
          <Link
            href="/#products"
            className="mt-5 inline-flex items-center gap-2 rounded-control bg-white px-5 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-sand-100"
          >
            Shop now
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          </Link>
        </div>
      </div>

            {error && (
        <Alert tone="error" role="alert" className="mb-6">
          <p className="font-medium">The catalogue could not be loaded.</p>
          <p className="mt-1 break-words">{error}</p>
          <p className="mt-2 break-words text-danger-600/80">
            API base: <code className="font-mono break-all">{API_BASE_URL}</code>
          </p>
        </Alert>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((key) => (
            <ProductCardSkeleton key={key} />
          ))}
        </div>
      ) : visibleProducts.length === 0 && !error ? (
        <EmptyState className="px-4 py-12 sm:px-6 sm:py-16">
          <h2 className="font-medium text-label">
            {activeSearch
              ? 'No products match your search'
              : hasPriceFilters
                ? 'No products in this price range'
                : 'No products here yet'}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-subtle">
            {activeSearch
              ? `Nothing matched "${activeSearch}". Try a shorter or different word.`
              : hasPriceFilters
                ? 'Try widening the price range or resetting the filters.'
                : activeCategory
                  ? 'This category is empty. Try another one.'
                  : 'The catalogue is empty. New products will appear here as soon as they are added.'}
          </p>
          {(activeCategory || activeSearch || hasFilters) && (
            <Link
              href="/"
              onClick={clearFilterBox}
              className="mt-4 inline-block text-sm font-medium text-ink underline"
            >
              Show everything
            </Link>
          )}
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
          {visibleProducts.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      )}
    </>
  );
}
