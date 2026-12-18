import { useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import Alert from '@/components/ui/Alert';
import Card from '@/components/ui/Card';
import EmptyState from '@/components/ui/EmptyState';
import PageHeader from '@/components/ui/PageHeader';
import Skeleton from '@/components/ui/Skeleton';
import { apiFetch } from '@/lib/api';

type MaterialRow = {
  id: string;
  material_name: string;
  care_instructions: string;
  washing_temp_celsius: number | null;
  drying_method: string | null;
  iron_temp_celsius: number | null;
  special_care: string | null;
};

const DRYING_LABELS: Record<string, string> = {
  tumble: 'Tumble dry',
  line: 'Line dry',
  dry_clean: 'Dry clean only'
};

export default function CarePage() {
  const [rows, setRows] = useState<MaterialRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<MaterialRow[]>('/api/material-info')
      .then((data) => {
        if (!active) return;
        setRows(data);
        setLoading(false);
      })
      .catch((caught) => {
        if (!active) return;
        setError(caught instanceof Error ? caught.message : 'Could not load care instructions.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="mx-auto max-w-4xl">
      <Head>
        <title>Care guide | AffordableComfort</title>
      </Head>
      <PageHeader
        title="Material care guide"
        description="Wash and dry instructions by material, so your beddings keep their feel for years."
      />

      {loading && <Skeleton className="mt-6 h-40" />}

      {error && (
        <Alert tone="error" role="alert" className="mt-4">
          {error}
        </Alert>
      )}

      {!loading && !error && rows.length === 0 && (
        <EmptyState className="mt-6 px-4 py-10 sm:px-6 sm:py-12">
          No care entries yet.{' '}
          <Link href="/" className="font-medium text-ink underline">
            Back to the shop
          </Link>
        </EmptyState>
      )}

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
        {rows.map((row) => (
          <Card as="article" key={row.id} className="min-w-0 p-4 sm:p-5">
            <h2 className="break-words font-semibold">{row.material_name}</h2>
            <p className="mt-2 break-words text-sm text-muted">{row.care_instructions}</p>
            <dl className="mt-3 space-y-1 text-sm">
              {row.washing_temp_celsius !== null && (
                <div className="flex justify-between gap-4">
                  <dt className="text-faint">Wash</dt>
                  <dd className="shrink-0">{row.washing_temp_celsius}°C</dd>
                </div>
              )}
              {row.drying_method && (
                <div className="flex justify-between gap-4">
                  <dt className="text-faint">Dry</dt>
                  <dd className="shrink-0">{DRYING_LABELS[row.drying_method] ?? row.drying_method}</dd>
                </div>
              )}
              {row.iron_temp_celsius !== null && (
                <div className="flex justify-between gap-4">
                  <dt className="text-faint">Iron</dt>
                  <dd className="shrink-0">{row.iron_temp_celsius}°C</dd>
                </div>
              )}
            </dl>
            {row.special_care && (
              <p className="mt-3 break-words rounded-control bg-page px-3 py-2 text-xs text-subtle">
                {row.special_care}
              </p>
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}
