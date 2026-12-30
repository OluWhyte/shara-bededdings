// Catch the most common Vercel misconfiguration before it ships: pointing the
// storefront's API base URL at the storefront deployment itself. That domain
// only serves Next.js pages, so every /api/* call would return an HTML 404.
const apiUrl = process.env.NEXT_PUBLIC_API_URL;
if (process.env.VERCEL && process.env.NODE_ENV === 'production') {
  if (!apiUrl) {
    throw new Error(
      'NEXT_PUBLIC_API_URL is required on Vercel. Set it to the production domain ' +
        'of the separate API Vercel project (repo root).'
    );
  }

  let apiHost: string;
  try {
    apiHost = new URL(apiUrl).host;
  } catch {
    throw new Error(
      `NEXT_PUBLIC_API_URL must be a full URL such as https://your-api.vercel.app (got "${apiUrl}").`
    );
  }

  const storefrontHosts = [
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL
  ]
    .filter((host): host is string => Boolean(host))
    .map((host) => host.replace(/^https?:\/\//, ''));

  if (storefrontHosts.includes(apiHost)) {
    throw new Error(
      `NEXT_PUBLIC_API_URL points at this storefront deployment (${apiHost}). ` +
        'Deploy the repo root as a separate Vercel API project, then set ' +
        'NEXT_PUBLIC_API_URL to that API project\'s production domain.'
    );
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The repo has two package-lock.json files (API root + this folder). Pin the
  // Turbopack workspace root here so it does not walk up to the repo root.
  // process.cwd() is this folder for `npm run dev`/`next build`, both locally and
  // on Vercel (which sets the project root as the working directory).
  turbopack: {
    root: process.cwd()
  },
  // Next 16 writes an AGENTS.md into the project on every dev/build run; this
  // repo keeps its notes in README.md and AdminPanel.md instead.
  agentRules: false,
  async redirects() {
    return [
      {
        source: '/profile',
        destination: '/account#update-profile',
        permanent: false
      },
      // The category list was reorganised to the bedding taxonomy (see
      // supabase/seed.sql). Old /category/<slug> links, bookmarks and search
      // results keep working instead of landing on an empty grid; the products
      // that used to sit in them were re-filed by the same script.
      { source: '/category/sheet-sets', destination: '/category/bedsheets', permanent: true },
      { source: '/category/duvets-covers', destination: '/category/duvet-sets', permanent: true },
      { source: '/category/pillowcases', destination: '/category/pillows', permanent: true },
      { source: '/category/throws-blankets', destination: '/category/blankets', permanent: true },
      // Interior Decor has no replacement in the list: its products are now
      // uncategorised and still appear in the full catalogue and search.
      { source: '/category/interior-decor', destination: '/products', permanent: true }
    ];
  },
  // Product photos are plain <img> tags loaded straight from Supabase Storage.
  // next/image would push every photo through Vercel's image optimizer, which is
  // metered per source image on Hobby, for no benefit on a fixed catalogue of
  // images that are already compressed.
};

export default nextConfig;
