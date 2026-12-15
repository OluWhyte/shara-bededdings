import type { AppProps } from 'next/app';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import '@/styles/globals.css';
import Nav from '@/components/Nav';
import WhatsAppFAB from '@/components/WhatsAppFAB';
import { AuthProvider } from '@/lib/auth';

export default function App({ Component, pageProps }: AppProps) {
  const router = useRouter();
  // `/admin/*` pages bring their own admin header and side navigation, so the
  // storefront Nav and footer are not wrapped around them.
  const isAdminRoute = router.pathname === '/admin' || router.pathname.startsWith('/admin/');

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
      {isAdminRoute ? (
        <Component {...pageProps} />
      ) : (
        <div className="flex min-h-full flex-col">
          <Nav />
          {router.pathname === '/' && (
            <section
              aria-label="Hero"
              className="relative flex min-h-[52vh] items-center justify-center overflow-hidden bg-[#1a1a1a] sm:min-h-[60vh]"
            >
              {/* Background video */}
              <video
                autoPlay
                muted
                loop
                playsInline
                disablePictureInPicture
                aria-hidden
                className="absolute inset-0 h-full w-full object-cover"
                poster="https://res.cloudinary.com/dv0t9hk7/video/upload/so_0,w_1280,q_auto,f_jpg/v1797359010/3.jpg"
              >
                {/* Optimised WebM for modern browsers (smaller file) */}
                <source
                  src="https://res.cloudinary.com/dv0t9hk7/video/upload/q_auto,vc_auto,w_1280/v1797359010/3.mp4"
                  type="video/mp4"
                />
              </video>


              {/* Content */}
              <div className="relative z-10 mx-auto max-w-3xl px-6 py-16 text-center">
                <p className="text-xs uppercase tracking-[0.25em] text-white/70">
                  Bedding &amp; Interiors
                </p>
                <h1 className="mt-4 text-4xl font-semibold tracking-tight text-white sm:text-5xl lg:text-6xl">
                  Sleep better,<br className="hidden sm:block" /> live beautifully.
                </h1>
                <p className="mx-auto mt-5 max-w-xl text-base text-white/70 sm:text-lg">
                  Premium Egyptian cotton sheets, duvets, pillows and towels — crafted to last a lifetime.
                </p>
                <div className="mt-8 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
                  <Link
                    href="/#products"
                    className="inline-flex items-center justify-center rounded-control bg-white px-6 py-3 text-sm font-semibold text-ink transition-colors hover:bg-sand-100"
                  >
                    Shop the collection
                  </Link>
                  <Link
                    href="/size-guide"
                    className="inline-flex items-center justify-center rounded-control border border-white/30 px-6 py-3 text-sm font-medium text-white transition-colors hover:bg-white/10"
                  >
                    Size guide
                  </Link>
                </div>
              </div>
            </section>
          )}
          <main className="w-full flex-1 px-4 py-8 sm:px-6 lg:px-10">
            <Component {...pageProps} />
          </main>
          <WhatsAppFAB />
          <footer className="border-t border-line px-4 py-6 text-center text-sm text-faint">
            <div className="mb-2 flex justify-center gap-4">
              <Link href="/size-guide" className="hover:text-label hover:underline">
                Size guide
              </Link>
              <Link href="/care" className="hover:text-label hover:underline">
                Care guide
              </Link>
            </div>
            Shara Beddings &amp; Interiors
          </footer>
        </div>
      )}
    </AuthProvider>
  );
}
