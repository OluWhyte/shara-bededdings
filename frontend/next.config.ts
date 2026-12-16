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
      }
    ];
  },
  // Product photos are plain <img> tags loaded straight from Supabase Storage.
  // next/image would push every photo through Vercel's image optimizer, which is
  // metered per source image on Hobby, for no benefit on a fixed catalogue of
  // images that are already compressed.
};

export default nextConfig;
