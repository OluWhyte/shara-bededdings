import type { ReactNode } from 'react';
import Head from 'next/head';
import Alert from '@/components/ui/Alert';
import PageHeader from '@/components/ui/PageHeader';
import { supabaseConfigError } from '@/lib/supabase';

type Props = {
  title: string;
  description?: ReactNode;
  headTitle?: string;
  configured: boolean;
  children: ReactNode;
  footer?: ReactNode;
};

/** Shared frame for customer sign-in, sign-up, verification and password pages. */
export default function AuthLayout({
  title,
  description,
  headTitle,
  configured,
  children,
  footer
}: Props) {
  return (
    <div className="mx-auto max-w-md">
      <Head>
        <title>{headTitle ?? `${title} | AffordableComfort`}</title>
      </Head>
      <PageHeader title={title} description={description} />

      {!configured && (
        <Alert tone="warning" className="mt-4">
          {supabaseConfigError}
        </Alert>
      )}

      <div className="mt-6">{children}</div>

      {footer && <div className="mt-4 text-center text-sm text-subtle">{footer}</div>}
    </div>
  );
}
