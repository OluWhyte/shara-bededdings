import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import ProductCard from '@/components/ProductCard';
import { API_BASE_URL, ApiError, apiFetch, type Category, type Product } from '@/lib/api';

export default function HomePage() {
  const router = useRouter();
  const activeCategory = typeof router.query.category === 'string' ? router.query.category : null;

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (category: string | null) => {
    setLoading(true);
    setError(null);
    try {
      // Both endpoints are public. The API returns active products only, because
      // RLS hides inactive rows from the `anon` role.
      const [nextCategories, nextProducts] = await Promise.all([
        apiFetch<Category[]>('/api/categories'),
        apiFetch<Product[]>(
          category ? `/api/products?category=${encodeURIComponent(category)}` : '/api/products'
        )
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
    void load(activeCategory);
  }, [router.isReady, activeCategory, load]);

  return (
    <>
      <section className="mb-8 rounded-2xl border border-stone-200 bg-white px-6 py-10">
        <p className="text-xs uppercase tracking-[0.2em] text-stone-400">Bedding &amp; interiors</p>
        <h1 className="mt-3 max-w-2xl text-3xl font-semibold tracking-tight sm:text-4xl">
          Everything you need for a better night&apos;s sleep.
        </h1>
        <p className="mt-3 max-w-xl text-stone-500">
          Egyptian cotton sheet sets, duvets, pillows and towels — made to be washed and used for
          years.
        </p>
      </section>

      <div className="mb-6 flex flex-wrap gap-2">
        <Link
          href="/"
          className={
            activeCategory
              ? 'rounded-full border border-stone-300 bg-white px-4 py-1.5 text-sm text-stone-600 hover:bg-stone-100'
              : 'rounded-full bg-stone-900 px-4 py-1.5 text-sm font-medium text-white'
          }
        >
          All
        </Link>
        {categories.map((category) => (
          <Link
            key={category.id}
            href={`/?category=${category.slug}`}
            className={
              activeCategory === category.slug
                ? 'rounded-full bg-stone-900 px-4 py-1.5 text-sm font-medium text-white'
                : 'rounded-full border border-stone-300 bg-white px-4 py-1.5 text-sm text-stone-600 hover:bg-stone-100'
            }
          >
            {category.name}
          </Link>
        ))}
      </div>

      {error && (
        <div className="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <p className="font-medium">The catalogue could not be loaded.</p>
          <p className="mt-1">{error}</p>
          <p className="mt-2 text-red-600/80">
            API base: <code className="font-mono">{API_BASE_URL}</code>
          </p>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((key) => (
            <div key={key} className="animate-pulse rounded-xl border border-stone-200 bg-white p-4">
              <div className="mb-3 aspect-[4/3] rounded-lg bg-stone-100" />
              <div className="mb-2 h-4 w-2/3 rounded bg-stone-100" />
              <div className="h-4 w-1/3 rounded bg-stone-100" />
            </div>
          ))}
        </div>
      ) : products.length === 0 && !error ? (
        <div className="rounded-xl border border-dashed border-stone-300 bg-white px-6 py-16 text-center">
          <h2 className="font-medium text-stone-700">No products here yet</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-stone-500">
            {activeCategory
              ? 'This category is empty. Try another one.'
              : 'The catalogue is empty. Add products with POST /api/admin/products (see AdminPanel.md) and they appear here immediately.'}
          </p>
          {activeCategory && (
            <Link href="/" className="mt-4 inline-block text-sm font-medium underline">
              Show everything
            </Link>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {products.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      )}
    </>
  );
}
