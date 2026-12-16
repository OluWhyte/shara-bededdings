import Head from 'next/head';
import { useRouter } from 'next/router';
import CatalogExplorer from '@/components/catalog/CatalogExplorer';
import ProductCardSkeleton from '@/components/ProductCardSkeleton';
import { catalogSlugLabel } from '@/lib/catalog';

export default function CategoryPage() {
  const router = useRouter();
  const slug = typeof router.query.slug === 'string' ? router.query.slug : null;
  const displayName = slug ? catalogSlugLabel(slug) : 'Category';

  return (
    <>
      <Head>
        <title>{`${displayName} | Shara Beddings`}</title>
        <meta name="description" content={`Shop ${displayName} at Shara Beddings & Interiors.`} />
      </Head>

      {router.isReady && slug ? (
        <CatalogExplorer
          key={slug}
          basePath={`/category/${encodeURIComponent(slug)}`}
          categorySlug={slug}
        />
      ) : (
        <div aria-busy="true">
          <div className="mb-5 h-4 w-40 rounded-chip bg-canvas" />
          <div className="mb-6 h-8 w-56 rounded-chip bg-canvas" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4">
            {[0, 1, 2, 3, 4, 5].map((key) => (
              <ProductCardSkeleton key={key} />
            ))}
          </div>
        </div>
      )}
    </>
  );
}
