import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/router';
import { apiFetch } from './api';

export type HeroMediaType = 'image' | 'video';

export type LandingContent = {
  hero_media_type: HeroMediaType;
  hero_eyebrow: string;
  hero_title: string;
  hero_description: string;
  hero_primary_cta_label: string;
  hero_primary_cta_href: string;
  hero_secondary_cta_label: string;
  hero_secondary_cta_href: string;
  hero_video_url: string;
  hero_video_poster_url: string;
  hero_image_url: string;
  hero_image_alt: string;
  featured_heading: string;
  banner_image_url: string;
  banner_image_alt: string;
  banner_eyebrow: string;
  banner_title: string;
  banner_description: string;
  category_heading: string;
  video_heading: string;
  video_description: string;
  video_cta_label: string;
  video_cta_href: string;
  video_url: string;
  video_poster_url: string;
};

export const LANDING_FIELDS: (keyof LandingContent)[] = [
  'hero_media_type',
  'hero_eyebrow',
  'hero_title',
  'hero_description',
  'hero_primary_cta_label',
  'hero_primary_cta_href',
  'hero_secondary_cta_label',
  'hero_secondary_cta_href',
  'hero_video_url',
  'hero_video_poster_url',
  'hero_image_url',
  'hero_image_alt',
  'featured_heading',
  'banner_image_url',
  'banner_image_alt',
  'banner_eyebrow',
  'banner_title',
  'banner_description',
  'category_heading',
  'video_heading',
  'video_description',
  'video_cta_label',
  'video_cta_href',
  'video_url',
  'video_poster_url'
];

// Must match DEFAULT_LANDING_CONTENT in server.js and the SQL defaults.
export const DEFAULT_LANDING_CONTENT: LandingContent = {
  hero_media_type: 'video',
  hero_eyebrow: 'Bedding & Interiors',
  hero_title: 'Sleep better,\nlive beautifully.',
  hero_description:
    'Premium Egyptian cotton sheets, duvets, pillows and towels — crafted to last a lifetime.',
  hero_primary_cta_label: 'Shop the collection',
  hero_primary_cta_href: '/#products',
  hero_secondary_cta_label: 'Size guide',
  hero_secondary_cta_href: '/size-guide',
  hero_video_url:
    'https://res.cloudinary.com/dv0t9hk7/video/upload/q_auto,vc_auto,w_1280/v1797359010/3.mp4',
  hero_video_poster_url:
    'https://res.cloudinary.com/dv0t9hk7/video/upload/so_0,w_1280,q_auto,f_jpg/v1797359010/3.jpg',
  hero_image_url:
    'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=1600&h=900&fit=crop',
  hero_image_alt: 'AffordableComfort hero',
  featured_heading: 'Best of Sale',
  banner_image_url:
    'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=1600&h=500&fit=crop',
  banner_image_alt: 'AffordableComfort lifestyle',
  banner_eyebrow: 'Bedding & interiors',
  banner_title: "Everything you need for a better night's sleep.",
  banner_description:
    'Egyptian cotton sheet sets, duvets, pillows and towels — made to be washed and used for years.',
  category_heading: 'Shop by Category',
  video_heading: 'Wrap yourself in\nsomething beautiful.',
  video_description:
    'Discover our latest arrivals — from cloud-soft duvets to spa-quality towels.',
  video_cta_label: 'Shop now',
  video_cta_href: '/#products',
  video_url:
    'https://res.cloudinary.com/dv0t9hk7/video/upload/q_auto,vc_auto,w_1280/v1797359017/2.mp4',
  video_poster_url:
    'https://res.cloudinary.com/dv0t9hk7/video/upload/so_0,w_1280,q_auto,f_jpg/v1797359017/2.jpg'
};

/** Merges a partial API payload over the defaults, keeping empty strings (which hide copy). */
export function mergeLandingContent(
  raw: Partial<Record<keyof LandingContent, unknown>> | null | undefined
): LandingContent {
  const next = { ...DEFAULT_LANDING_CONTENT };
  if (!raw || typeof raw !== 'object') return next;

  for (const field of LANDING_FIELDS) {
    const value = raw[field];
    if (typeof value !== 'string') continue;
    if (field === 'hero_media_type') {
      if (value === 'image' || value === 'video') next.hero_media_type = value;
      continue;
    }
    (next as Record<string, string>)[field] = value;
  }

  return next;
}

type LandingContentState = {
  content: LandingContent;
  loading: boolean;
};

const LandingContentContext = createContext<LandingContentState>({
  content: DEFAULT_LANDING_CONTENT,
  loading: false
});

/**
 * Loads the public landing copy once for storefront routes. The homepage hero
 * lives in _app.tsx and the banner/video sections live in index.tsx, so both
 * read this shared state instead of fetching separately.
 */
export function LandingContentProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [content, setContent] = useState<LandingContent>(DEFAULT_LANDING_CONTENT);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (router.pathname !== '/') return;
    let active = true;
    setLoading(true);

    apiFetch<Partial<Record<keyof LandingContent, unknown>>>('/api/landing-content')
      .then((data) => {
        if (active) setContent(mergeLandingContent(data));
      })
      .catch(() => {
        // Keep the baked-in defaults if the API is unreachable.
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [router.pathname]);

  return (
    <LandingContentContext.Provider value={{ content, loading }}>
      {children}
    </LandingContentContext.Provider>
  );
}

export function useLandingContent(): LandingContentState {
  return useContext(LandingContentContext);
}
