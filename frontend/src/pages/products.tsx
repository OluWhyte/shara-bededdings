import Head from 'next/head';
import CatalogExplorer from '@/components/catalog/CatalogExplorer';

export default function ProductsPage() {
  return (
    <>
      <Head>
        <title>All Products | Shara Beddings</title>
        <meta
          name="description"
          content="Browse all bedding, towels and home essentials at Shara Beddings & Interiors."
        />
      </Head>
      <CatalogExplorer basePath="/products" />
    </>
  );
}
