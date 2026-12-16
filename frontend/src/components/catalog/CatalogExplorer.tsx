import { Fragment, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import ProductCard from '@/components/ProductCard';
import ProductCardSkeleton from '@/components/ProductCardSkeleton';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import EmptyState from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Field';
import FilterPill from '@/components/ui/FilterPill';
import PageHeader from '@/components/ui/PageHeader';
import {
  ApiError,
  PRODUCT_SORT_OPTIONS,
  apiFetch,
  currencyLabel,
  formatPrice,
  type Category,
  type ProductListResponse,
  type ProductSort
} from '@/lib/api';
import {
  EMPTY_CATALOG_FILTERS,
  activeCatalogFilterCount,
  catalogApiPath,
  catalogHref,
  catalogSlugLabel,
  hasActiveCatalogFilters,
  pageNumbers,
  parseCatalogFilters,
  sectionLabel,
  type CatalogFilters,
  type CatalogQuery
} from '@/lib/catalog';
import CatalogFilterPanel from './CatalogFilterPanel';

type Props = {
  basePath: string;
  categorySlug?: string | null;
};

type ActiveChip = {
  key: string;
  label: string;
  remove: () => void;
};

export default function CatalogExplorer({ basePath, categorySlug = null }: Props) {
  const router = useRouter();
  const isCategoryPage = Boolean(categorySlug);
  const filters = useMemo(
    () => parseCatalogFilters(router.query as CatalogQuery),
    [router.query]
  );
  const apiPath = useMemo(() => catalogApiPath(filters, categorySlug), [filters, categorySlug]);

  const [categories, setCategories] = useState<Category[]>([]);
  const [result, setResult] = useState<ProductListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [searchInput, setSearchInput] = useState(filters.search);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch<Category[]>('/api/categories')
      .then((nextCategories) => {
        if (active) setCategories(nextCategories);
      })
      .catch(() => {
        /* Category links are optional; the catalogue still renders without them. */
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!router.isReady) return;
    let active = true;
    setLoading(true);
    setError(null);

    apiFetch<ProductListResponse>(apiPath)
      .then((data) => {
        if (!active) return;
        setResult(data);
      })
      .catch((caught) => {
        if (!active) return;
        setError(caught instanceof ApiError ? caught.message : 'Could not load products.');
        setResult(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [router.isReady, apiPath, reloadKey]);

  useEffect(() => {
    setSearchInput(filters.search);
  }, [filters.search]);

  useEffect(() => {
    if (!filtersOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFiltersOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [filtersOpen]);

  const category = categorySlug
    ? categories.find((item) => item.slug === categorySlug) ?? null
    : null;
  const displayName = isCategoryPage
    ? category?.name ?? catalogSlugLabel(categorySlug || 'Category')
    : 'All Products';
  const description = isCategoryPage
    ? category?.description || `Shop ${displayName} at Shara Beddings & Interiors.`
    : 'Browse every bedding and home essential, then narrow by material, size, colour, price and more.';

  // Category switches carry the shopper's search and attribute filters across
  // pages, but not a curated homepage section (that scope belongs to /products).
  const categoryNavFilters: CatalogFilters = { ...filters, page: 1, section: '' };
  const allProductsHref = catalogHref('/products', categoryNavFilters);
  const filterCount = activeCatalogFilterCount(filters);
  const hasFilters = hasActiveCatalogFilters(filters);

  function navigate(next: CatalogFilters) {
    void router.push(catalogHref(basePath, next), undefined, { scroll: false });
  }

  function updateFilters(patch: Partial<CatalogFilters>) {
    navigate({ ...filters, ...patch, page: patch.page ?? 1 });
  }

  function clearAll() {
    navigate({ ...EMPTY_CATALOG_FILTERS });
  }

  function goToPage(page: number) {
    navigate({ ...filters, page });
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  const chips: ActiveChip[] = [];
  if (filters.search) {
    chips.push({
      key: 'search',
      label: `Search: "${filters.search}"`,
      remove: () => updateFilters({ search: '' })
    });
  }
  if (filters.currency) {
    chips.push({
      key: 'currency',
      label: `Currency: ${currencyLabel(filters.currency)}`,
      remove: () => updateFilters({ currency: '', minPrice: '', maxPrice: '' })
    });
  }
  if (filters.minPrice || filters.maxPrice) {
    const priceCurrency = filters.currency || result?.facets.price_currency || undefined;
    const parts: string[] = [];
    if (filters.minPrice) parts.push(`from ${formatPrice(filters.minPrice, priceCurrency)}`);
    if (filters.maxPrice) parts.push(`up to ${formatPrice(filters.maxPrice, priceCurrency)}`);
    chips.push({
      key: 'price',
      label: `Price: ${parts.join(' ')}`,
      remove: () => updateFilters({ minPrice: '', maxPrice: '' })
    });
  }
  for (const value of filters.brands) {
    chips.push({
      key: `brand:${value}`,
      label: `Brand: ${value}`,
      remove: () => updateFilters({ brands: filters.brands.filter((item) => item !== value) })
    });
  }
  for (const value of filters.materials) {
    chips.push({
      key: `material:${value}`,
      label: `Material: ${value}`,
      remove: () =>
        updateFilters({ materials: filters.materials.filter((item) => item !== value) })
    });
  }
  for (const value of filters.sizes) {
    chips.push({
      key: `size:${value}`,
      label: `Size: ${value}`,
      remove: () => updateFilters({ sizes: filters.sizes.filter((item) => item !== value) })
    });
  }
  for (const value of filters.colors) {
    chips.push({
      key: `color:${value}`,
      label: `Colour: ${value}`,
      remove: () => updateFilters({ colors: filters.colors.filter((item) => item !== value) })
    });
  }
  for (const value of filters.patterns) {
    chips.push({
      key: `pattern:${value}`,
      label: `Pattern: ${value}`,
      remove: () =>
        updateFilters({ patterns: filters.patterns.filter((item) => item !== value) })
    });
  }
  if (filters.inStock) {
    chips.push({
      key: 'inStock',
      label: 'In stock only',
      remove: () => updateFilters({ inStock: false })
    });
  }
  if (filters.onSale) {
    chips.push({
      key: 'onSale',
      label: 'On sale',
      remove: () => updateFilters({ onSale: false })
    });
  }
  if (filters.section) {
    chips.push({
      key: 'section',
      label: `Section: ${sectionLabel(filters.section)}`,
      remove: () => updateFilters({ section: '' })
    });
  }

  const total = result?.total ?? 0;
  const page = result?.page ?? filters.page;
  const totalPages = result?.total_pages ?? 0;
  const resultItemCount = result?.items.length ?? 0;
  const rangeStart =
    resultItemCount > 0 ? (page - 1) * (result?.page_size ?? 0) + 1 : 0;
  const rangeEnd = rangeStart ? rangeStart + resultItemCount - 1 : 0;
  const pages = pageNumbers(page, totalPages);
  const outOfRange = Boolean(result && result.total > 0 && result.items.length === 0);
  const emptyTitle = filters.search
    ? `No products match "${filters.search}"`
    : filterCount > 0
      ? 'No products match these filters'
      : isCategoryPage
        ? 'No products in this category yet'
        : 'No products yet';

  return (
    <>
      <nav className="mb-5 flex flex-wrap items-center gap-1.5 text-xs text-faint" aria-label="Breadcrumb">
        <Link href="/" className="hover:text-ink hover:underline">
          Home
        </Link>
        <span aria-hidden>/</span>
        {isCategoryPage ? (
          <>
            <Link href={allProductsHref} className="hover:text-ink hover:underline">
              All Products
            </Link>
            <span aria-hidden>/</span>
            <span className="text-muted">{displayName}</span>
          </>
        ) : (
          <span className="text-muted">All Products</span>
        )}
      </nav>

      <PageHeader title={displayName} description={description} className="mb-6" />

      {categories.length > 0 && (
        <div className="mb-5 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <FilterPill
            as={Link}
            href={allProductsHref}
            active={!isCategoryPage}
            className="shrink-0"
          >
            All products
          </FilterPill>
          {categories.map((item) => (
            <FilterPill
              key={item.id}
              as={Link}
              href={catalogHref(`/category/${encodeURIComponent(item.slug)}`, categoryNavFilters)}
              active={categorySlug === item.slug}
              className="shrink-0"
            >
              {item.name}
            </FilterPill>
          ))}
        </div>
      )}

      {chips.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center gap-2" aria-label="Active filters">
          {chips.map((chip) => (
            <FilterPill
              key={chip.key}
              as="button"
              type="button"
              active
              onClick={chip.remove}
              aria-label={`Remove ${chip.label}`}
              className="inline-flex items-center gap-1.5"
            >
              {chip.label}
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                aria-hidden
                className="h-3 w-3"
              >
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </FilterPill>
          ))}
          <button
            type="button"
            onClick={clearAll}
            className="ml-1 text-xs font-medium text-muted underline underline-offset-2 transition-colors hover:text-ink"
          >
            Clear all
          </button>
        </div>
      )}

      {error && (
        <Alert tone="error" role="alert" className="mb-6">
          <p className="font-medium">Could not load products.</p>
          <p className="mt-1 text-sm">{error}</p>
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

      <div className="lg:grid lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start lg:gap-8">
        <aside className="hidden lg:block">
          <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto rounded-card border border-line bg-surface p-5">
            <CatalogFilterPanel
              facets={result?.facets ?? null}
              filters={filters}
              onChange={updateFilters}
              onClearAll={clearAll}
              idPrefix="desktop"
            />
          </div>
        </aside>

        <div className="min-w-0">
          <div className="flex flex-wrap items-stretch gap-2 sm:flex-nowrap sm:gap-3">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                updateFilters({ search: searchInput.trim() });
              }}
              role="search"
              className="flex h-11 min-w-0 flex-1 items-center rounded-control border border-line-strong bg-surface pr-1 focus-within:border-ink"
            >
              <input
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                maxLength={100}
                placeholder={isCategoryPage ? `Search in ${displayName}…` : 'Search products…'}
                aria-label="Search products"
                className="h-full min-w-0 flex-1 bg-transparent px-3 py-0 text-sm outline-none placeholder:text-faint"
              />
              {searchInput && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchInput('');
                    if (filters.search) updateFilters({ search: '' });
                  }}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-faint transition-colors hover:bg-canvas hover:text-ink"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-3 w-3"
                    aria-hidden
                  >
                    <path d="M18 6L6 18M6 6l12 12" />
                  </svg>
                </button>
              )}
              <button
                type="submit"
                aria-label="Search"
                className="ml-1 mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink text-surface transition-colors hover:bg-sand-700"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-3.5 w-3.5"
                  aria-hidden
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="m21 21-4.35-4.35" />
                </svg>
              </button>
            </form>

            <div className="w-40 shrink-0 sm:w-48">
              <label htmlFor="catalog-sort" className="sr-only">
                Sort products
              </label>
              <Select
                id="catalog-sort"
                variant="bare"
                value={filters.sort}
                onChange={(event) => updateFilters({ sort: event.target.value as ProductSort })}
                className="h-11"
              >
                {PRODUCT_SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </div>

            <Button
              type="button"
              variant="secondary"
              size="md"
              className="h-11 shrink-0 gap-2 lg:hidden"
              onClick={() => setFiltersOpen(true)}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                className="h-4 w-4"
                aria-hidden
              >
                <line x1="4" y1="6" x2="20" y2="6" />
                <line x1="7" y1="12" x2="17" y2="12" />
                <line x1="10" y1="18" x2="14" y2="18" />
              </svg>
              Filters{filterCount > 0 ? ` (${filterCount})` : ''}
            </Button>
          </div>

          <p className="mt-3 text-xs text-faint" role="status" aria-live="polite">
            {loading && !result
              ? 'Loading products…'
              : !error && result
                ? result.total === 0
                  ? '0 products'
                  : `Showing ${rangeStart}–${rangeEnd} of ${result.total} ${
                      result.total === 1 ? 'product' : 'products'
                    }`
                : ''}
            {loading && result ? ' · Updating…' : ''}
          </p>

          {loading && !result ? (
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4">
              {[0, 1, 2, 3, 4, 5].map((key) => (
                <ProductCardSkeleton key={key} />
              ))}
            </div>
          ) : error && !result ? null : result && result.total === 0 ? (
            <EmptyState className="mt-4 px-4 py-12 sm:px-6 sm:py-16">
              <h2 className="font-medium text-label">{emptyTitle}</h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-subtle">
                {filters.search
                  ? `Nothing matched "${filters.search}". Try a shorter or different word.`
                  : filterCount > 0
                    ? 'Try removing one or more filters.'
                    : isCategoryPage
                      ? 'Check back soon or browse the full catalogue.'
                      : 'New products will appear here as soon as they are added.'}
              </p>
              {hasFilters ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="mt-4"
                  onClick={clearAll}
                >
                  Clear all filters
                </Button>
              ) : isCategoryPage ? (
                <Link
                  href="/products"
                  className="mt-4 inline-block text-sm font-medium text-ink underline"
                >
                  Browse all products
                </Link>
              ) : (
                <Link
                  href="/"
                  className="mt-4 inline-block text-sm font-medium text-ink underline"
                >
                  Back to home
                </Link>
              )}
            </EmptyState>
          ) : outOfRange ? (
            <EmptyState className="mt-4 px-4 py-12 sm:px-6 sm:py-16">
              <h2 className="font-medium text-label">No products on this page</h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-subtle">
                The results changed or this page is past the end of the list.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="mt-4"
                onClick={() => goToPage(1)}
              >
                Go to first page
              </Button>
            </EmptyState>
          ) : result ? (
            <>
              <div
                className={`mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4 ${
                  loading ? 'opacity-60' : ''
                }`}
                aria-busy={loading}
              >
                {result.items.map((product) => (
                  <ProductCard key={product.id} product={product} />
                ))}
              </div>

              {totalPages > 1 && (
                <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-faint">
                    Page {page} of {totalPages}
                  </p>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={page <= 1}
                      onClick={() => goToPage(page - 1)}
                    >
                      Previous
                    </Button>
                    <nav aria-label="Pagination" className="flex items-center gap-1">
                      {pages.map((number, index) => (
                        <Fragment key={number}>
                          {index > 0 && number - pages[index - 1] > 1 && (
                            <span className="px-1 text-xs text-faint" aria-hidden>
                              …
                            </span>
                          )}
                          <button
                            type="button"
                            aria-current={number === page ? 'page' : undefined}
                            onClick={() => goToPage(number)}
                            className={`h-8 min-w-8 rounded-control px-2 text-sm transition-colors ${
                              number === page
                                ? 'bg-ink font-medium text-surface'
                                : 'text-muted hover:bg-canvas hover:text-ink'
                            }`}
                          >
                            {number}
                          </button>
                        </Fragment>
                      ))}
                    </nav>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={page >= totalPages}
                      onClick={() => goToPage(page + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>

      {filtersOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Product filters"
        >
          <button
            type="button"
            aria-label="Close filters"
            className="absolute inset-0 bg-black/40"
            onClick={() => setFiltersOpen(false)}
          />
          <div className="absolute inset-y-0 right-0 flex w-[min(24rem,92vw)] flex-col bg-page shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <p className="text-sm font-semibold text-ink">Filter products</p>
              <button
                type="button"
                aria-label="Close filters"
                onClick={() => setFiltersOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-canvas hover:text-ink"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  className="h-4 w-4"
                  aria-hidden
                >
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-4">
              <CatalogFilterPanel
                facets={result?.facets ?? null}
                filters={filters}
                onChange={updateFilters}
                onClearAll={clearAll}
                idPrefix="mobile"
              />
            </div>
            <div className="border-t border-line p-4">
              <Button
                type="button"
                variant="primary"
                size="block"
                onClick={() => setFiltersOpen(false)}
              >
                View {result ? `${result.total} ` : ''}
                {result?.total === 1 ? 'product' : 'products'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
