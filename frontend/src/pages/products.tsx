import Head from 'next/head';
import CatalogExplorer from '@/components/catalog/CatalogExplorer';

export default function ProductsPage() {
  return (
    <>
      <Head>
        <title>All Products | AffordableComfort</title>
        <meta
          name="description"
          content="Browse all bedding, towels and home essentials at AffordableComfort."
        />
      </Head>
      <CatalogExplorer basePath="/products" />
    </>
  );
}
