import { useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import ProductCard from '@/components/ProductCard';
import ProductCardSkeleton from '@/components/ProductCardSkeleton';
import Alert from '@/components/ui/Alert';
import EmptyState from '@/components/ui/EmptyState';
import { ApiError, apiFetch, type Category, type Product } from '@/lib/api';

export default function CategoryPage() {
  const router = useRouter();
  const slug = typeof router.query.slug === 'string' ? router.query.slug : null;

  const [category, setCategory] = useState<Category | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!router.isReady || !slug) return;
    let active = true;

    setLoading(true);
    setError(null);

    Promise.all([
      apiFetch<Category[]>('/api/categories'),
      apiFetch<Product[]>(`/api/products?category=${encodeURIComponent(slug)}`),
    ])
      .then(([cats, prods]) => {
        if (!active) return;
        const found = cats.find((c) => c.slug === slug) ?? null;
        setCategory(found);
        setProducts(prods);
      })
      .catch((caught) => {
        if (!active) return;
        setError(caught instanceof ApiError ? caught.message : 'Could not load products.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [router.isReady, slug]);

  const displayName = category?.name ?? (slug ? slug.replace(/-/g, ' ') : 'Category');

  return (
    <>
      <Head>
        <title>{displayName} | Shara Beddings</title>
        <meta name="description" content={`Shop ${displayName} at Shara Beddings & Interiors.`} />
      </Head>

      {/* Breadcrumb */}
      <nav className="mb-5 flex items-center gap-1.5 text-xs text-faint" aria-label="Breadcrumb">
        <Link href="/" className="hover:text-ink hover:underline">Home</Link>
        <span aria-hidden>/</span>
        <span className="text-muted capitalize">{displayName}</span>
      </nav>

      {/* Page heading */}
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink capitalize sm:text-3xl">
          {displayName}
        </h1>
        {!loading && !error && (
          <p className="mt-1 text-sm text-faint">
            {products.length} {products.length === 1 ? 'product' : 'products'}
          </p>
        )}
      </div>

      {error && (
        <Alert tone="error" role="alert" className="mb-6">
          <p className="font-medium">Could not load products.</p>
          <p className="mt-1 text-sm">{error}</p>
        </Alert>
      )}

      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 lg:gap-6">
          {[0, 1, 2, 3, 4, 5].map((k) => (
            <ProductCardSkeleton key={k} />
          ))}
        </div>
      ) : products.length === 0 && !error ? (
        <EmptyState className="py-16">
          <h2 className="font-medium text-label">No products in this category yet</h2>
          <p className="mt-2 text-sm text-subtle">Check back soon or browse the full catalogue.</p>
          <Link href="/" className="mt-4 inline-block text-sm font-medium text-ink underline">
            Browse all products
          </Link>
        </EmptyState>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 lg:gap-6">
          {products.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      )}
    </>
  );
}
