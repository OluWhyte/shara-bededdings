import type { AppProps } from 'next/app';
import Head from 'next/head';
import '@/styles/globals.css';
import Nav from '@/components/Nav';
import { AuthProvider } from '@/lib/auth';

export default function App({ Component, pageProps }: AppProps) {
  return (
    <AuthProvider>
      <Head>
        <title>Shara Beddings &amp; Interiors</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta
          name="description"
          content="Bedding, sheets, duvets, pillows and towels from Shara Beddings and Interiors."
        />
      </Head>
      <div className="flex min-h-full flex-col">
        <Nav />
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
          <Component {...pageProps} />
        </main>
        <footer className="border-t border-stone-200 px-4 py-6 text-center text-sm text-stone-400">
          Shara Beddings &amp; Interiors
        </footer>
      </div>
    </AuthProvider>
  );
}
