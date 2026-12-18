/** Destination for auth flows that were not started from a protected page. */
export const DEFAULT_POST_AUTH_PATH = '/account';

/**
 * Returns an in-app path for post-auth redirects (for example `/cart`,
 * `/checkout` or `/account`). Absolute URLs and protocol-relative paths like
 * "//evil.example" are rejected so a query string can never turn an auth page
 * into an open redirect.
 */
export function safeNextPath(
  raw: string | string[] | undefined,
  fallback = DEFAULT_POST_AUTH_PATH
): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (
    !value ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.startsWith('/\\') ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return fallback;
  }
  return value;
}

/**
 * Where a newly created account should land. Flows started from a product or
 * the cart keep their own destination; with none, the flow ends on the account
 * overview, and this flags that page so it can show the welcome panel instead
 * of looking like an empty dashboard.
 */
export function welcomeDestination(next: string): string {
  return next === '/account' ? authUrl('/account', { welcome: '1' }) : next;
}

/** Builds a local URL with only the provided non-empty query parameters. */
export function authUrl(
  pathname: string,
  params: Record<string, string | undefined | null> = {}
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, value);
    }
  }
  const query = search.toString();
  return query ? `${pathname}?${query}` : pathname;
}
