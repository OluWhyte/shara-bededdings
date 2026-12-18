import { useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import Alert from '@/components/ui/Alert';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import PageHeader from '@/components/ui/PageHeader';
import Skeleton from '@/components/ui/Skeleton';
import { apiFetch } from '@/lib/api';

type SizeGuideRow = {
  id: string;
  product_category: string;
  size_name: string;
  dimensions_cm: string;
  dimensions_inches: string;
  guide_text: string | null;
};

export default function SizeGuidePage() {
  const [rows, setRows] = useState<SizeGuideRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<SizeGuideRow[]>('/api/size-guide')
      .then((data) => {
        if (!active) return;
        setRows(data);
        setLoading(false);
      })
      .catch((caught) => {
        if (!active) return;
        setError(caught instanceof Error ? caught.message : 'Could not load the size guide.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const categories = Array.from(new Set(rows.map((row) => row.product_category)));

  return (
    <div className="mx-auto max-w-3xl">
      <Head>
        <title>Size guide | AffordableComfort</title>
      </Head>
      <PageHeader
        title="Size guide"
        description="Measurements for sheets, duvets and pillows. Not sure which size fits? Measure your mattress or duvet insert first, then match it below."
      />

      {loading && <Skeleton className="mt-6 h-40" />}

      {error && (
        <Alert tone="error" role="alert" className="mt-4">
          {error}
        </Alert>
      )}

      {!loading && !error && rows.length === 0 && (
        <EmptyState className="mt-6 px-4 py-10 sm:px-6 sm:py-12">
          No size guide entries yet.{' '}
          <Link href="/" className="font-medium text-ink underline">
            Back to the shop
          </Link>
        </EmptyState>
      )}

      <div className="mt-6 space-y-6">
        {categories.map((category) => {
          const categoryRows = rows.filter((row) => row.product_category === category);
          return (
            <Card as="section" key={category} className="overflow-hidden">
              <h2 className="border-b border-line bg-page px-4 py-2 text-sm font-semibold">
                {category}
              </h2>
              <ul className="divide-y divide-line sm:hidden">
                {categoryRows.map((row) => (
                  <li key={row.id} className="p-4">
                    <p className="font-medium">{row.size_name}</p>
                    <dl className="mt-1 space-y-1 text-sm">
                      <div className="flex justify-between gap-4">
                        <dt className="text-faint">Centimetres</dt>
                        <dd className="text-right text-muted">{row.dimensions_cm}</dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt className="text-faint">Inches</dt>
                        <dd className="text-right text-muted">{row.dimensions_inches}</dd>
                      </div>
                    </dl>
                    {row.guide_text && (
                      <p className="mt-2 break-words text-xs text-subtle">{row.guide_text}</p>
                    )}
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto sm:block">
                <table className="w-full min-w-[36rem] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-faint">
                    <tr>
                      <th className="whitespace-nowrap px-4 py-2">Size</th>
                      <th className="whitespace-nowrap px-4 py-2">Centimetres</th>
                      <th className="whitespace-nowrap px-4 py-2">Inches</th>
                      <th className="px-4 py-2">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {categoryRows.map((row) => (
                      <tr key={row.id}>
                        <td className="whitespace-nowrap px-4 py-2 font-medium">
                          {row.size_name}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-muted">
                          {row.dimensions_cm}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-muted">
                          {row.dimensions_inches}
                        </td>
                        <td className="px-4 py-2 text-subtle">{row.guide_text ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
