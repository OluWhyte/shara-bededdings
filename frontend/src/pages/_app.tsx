import type { AppProps } from 'next/app';
import Head from 'next/head';
import { useRouter } from 'next/router';
import '@/styles/globals.css';
import Footer from '@/components/Footer';
import Nav from '@/components/Nav';
import SmartLink from '@/components/SmartLink';
import WhatsAppFAB from '@/components/WhatsAppFAB';
import { AuthProvider } from '@/lib/auth';
import {
  DEFAULT_LANDING_CONTENT,
  LandingContentProvider,
  useLandingContent
} from '@/lib/landing';
import { SITE_NAME, SITE_URL } from '@/lib/site';

export default function App({ Component, pageProps }: AppProps) {
  return (
    <AuthProvider>
      <LandingContentProvider>
        <AppFrame Component={Component} pageProps={pageProps} />
      </LandingContentProvider>
    </AuthProvider>
  );
}

function AppFrame({ Component, pageProps }: Pick<AppProps, 'Component' | 'pageProps'>) {
  const router = useRouter();
  const { content } = useLandingContent();
  // `/admin/*` pages bring their own admin header and side navigation, so the
  // storefront Nav and footer are not wrapped around them.
  const isAdminRoute = router.pathname === '/admin' || router.pathname.startsWith('/admin/');

  const heroIsImage = content.hero_media_type === 'image';
  const heroImage = content.hero_image_url || DEFAULT_LANDING_CONTENT.hero_image_url;
  const heroVideo = content.hero_video_url || DEFAULT_LANDING_CONTENT.hero_video_url;
  const heroPoster =
    content.hero_video_poster_url || DEFAULT_LANDING_CONTENT.hero_video_poster_url;
  const showPrimaryCta = content.hero_primary_cta_label.trim() !== '';
  const showSecondaryCta = content.hero_secondary_cta_label.trim() !== '';
  // Canonical URLs drop the query string and hash so filtered listings
  // (?section=..., ?search=...) all canonicalise to the clean path.
  const canonicalUrl = `${SITE_URL}${router.asPath.split(/[?#]/)[0]}`;

  return (
    <>
      <Head>
        <title>{SITE_NAME}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta
          name="description"
          content="Bedding, sheets, duvets, pillows and towels from AffordableComfort."
        />
        <meta property="og:site_name" content={SITE_NAME} />
        <meta property="og:type" content="website" />
        <meta property="og:url" content={canonicalUrl} />
        <link rel="canonical" href={canonicalUrl} />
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
              {heroIsImage ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={heroImage}
                  alt={content.hero_image_alt}
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : (
                <video
                  autoPlay
                  muted
                  loop
                  playsInline
                  disablePictureInPicture
                  aria-hidden
                  className="absolute inset-0 h-full w-full object-cover"
                  poster={heroPoster}
                >
                  <source src={heroVideo} type="video/mp4" />
                </video>
              )}
              <div className="absolute inset-0 bg-black/30" aria-hidden />

              {/* Content — every field is editable at /admin/landing */}
              <div className="relative z-10 mx-auto max-w-3xl px-6 py-16 text-center">
                {content.hero_eyebrow.trim() && (
                  <p className="text-xs uppercase tracking-[0.25em] text-white/70">
                    {content.hero_eyebrow}
                  </p>
                )}
                {content.hero_title.trim() && (
                  <h1 className="mt-4 whitespace-pre-line text-4xl font-semibold tracking-tight text-white sm:text-5xl lg:text-6xl">
                    {content.hero_title}
                  </h1>
                )}
                {content.hero_description.trim() && (
                  <p className="mx-auto mt-5 max-w-xl text-base text-white/70 sm:text-lg">
                    {content.hero_description}
                  </p>
                )}
                {(showPrimaryCta || showSecondaryCta) && (
                  <div className="mt-8 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
                    {showPrimaryCta && (
                      <SmartLink
                        href={content.hero_primary_cta_href}
                        className="inline-flex items-center justify-center rounded-control bg-white px-6 py-3 text-sm font-semibold text-ink transition-colors hover:bg-sand-100"
                      >
                        {content.hero_primary_cta_label}
                      </SmartLink>
                    )}
                    {showSecondaryCta && (
                      <SmartLink
                        href={content.hero_secondary_cta_href}
                        className="inline-flex items-center justify-center rounded-control border border-white/30 px-6 py-3 text-sm font-medium text-white transition-colors hover:bg-white/10"
                      >
                        {content.hero_secondary_cta_label}
                      </SmartLink>
                    )}
                  </div>
                )}
              </div>
            </section>
          )}
          <main className="w-full flex-1 px-4 py-8 sm:px-6 lg:px-10">
            <Component {...pageProps} />
          </main>
          <WhatsAppFAB />
          <Footer />
        </div>
      )}
    </>
  );
}
