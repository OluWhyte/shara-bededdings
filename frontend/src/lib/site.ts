/**
 * Public identity of the storefront. The live domain is the default so
 * canonical and Open Graph URLs always point at affordablecomfort.ng, even from
 * preview deployments; set NEXT_PUBLIC_SITE_URL to override it.
 */
export const SITE_NAME = 'AffordableComfort';

export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || 'https://affordablecomfort.ng'
).replace(/\/+$/, '');
