// Turns whatever a page caught into copy an administrator can act on.
//
// The API sends a stable `code` next to its human-readable `error` string (see
// fail() in server.js). When a code is there we can be specific; when all we
// have is upstream text (Postgres, Supabase, fetch) we match on it, so raw
// technical wording never reaches the screen.

import { ApiError } from './api';

export type FriendlyErrorCode =
  | 'offline'
  | 'database'
  | 'session'
  | 'forbidden'
  | 'not_found'
  | 'duplicate'
  | 'conflict'
  | 'too_large'
  | 'invalid'
  | 'rate_limit'
  | 'timeout'
  | 'server'
  | 'unknown';

/** One admin-facing failure: a headline, a sentence of detail and what to do next. */
export type FriendlyError = {
  code: FriendlyErrorCode;
  /** Short headline shown in bold at the top of the pop-up. */
  title: string;
  /** One plain sentence saying what happened. May be empty. */
  message: string;
  /** The next step for the admin. May be empty. */
  hint: string;
};

// "The database is currently not reachable" (Supabase pause), the PostgREST
// connection codes, and the way postgrest-js reports a failed fetch
// ("TypeError: fetch failed"). Supabase Auth says "Database error querying
// schema" when it cannot reach Postgres, which is the same outage.
const DATABASE_PATTERN = new RegExp(
  [
    'not reachable',
    'unreachable',
    'project is paused',
    'has been paused',
    'paused for inactivity',
    'could not connect',
    'connection (refused|reset|closed|terminated)',
    'fetch failed',
    'ECONNREFUSED',
    'ECONNRESET',
    'ENOTFOUND',
    'EAI_AGAIN',
    'ETIMEDOUT',
    'PGRST00[0-3]',
    'timeout (expired|acquiring)',
    'too many clients',
    'database error (querying|finding|deleting)'
  ].join('|'),
  'i'
);

const PERMISSION_PATTERN =
  /administrator privileges|permission denied|does not have permission|not allowed|forbidden|row[- ]level security|insufficient privilege/i;
const SESSION_PATTERN =
  /access token|invalid or expired|jwt|session expired|session missing|not signed in|please sign in/i;
const TOO_LARGE_PATTERN = /4 mb|too large|too big|file size|payload/i;
const DUPLICATE_PATTERN = /already (in use|exists|registered|taken)|duplicate key|unique constraint/i;
const RATE_LIMIT_PATTERN = /too many|rate limit|slow down/i;
const TIMEOUT_PATTERN = /timed out|timeout|took too long/i;

// Library placeholders that say nothing to an admin; the page's own fallback
// reads better in their place.
const PLACEHOLDER_PATTERN =
  /^(something went wrong|request failed \(http \d+\)|internal server error|the store is temporarily unavailable)/i;

function readError(error: unknown): { status: number | null; code: string; raw: string } {
  if (error instanceof ApiError) {
    const body = error.body;
    const code =
      body && typeof body === 'object' && typeof (body as { code?: unknown }).code === 'string'
        ? (body as { code: string }).code
        : '';
    return { status: error.status, code, raw: error.message.trim() };
  }
  if (error instanceof Error) return { status: null, code: '', raw: error.message.trim() };
  if (typeof error === 'string') return { status: null, code: '', raw: error.trim() };
  return { status: null, code: '', raw: '' };
}

/**
 * The API writes validation errors in lower case ("name is required"); turn
 * them into a readable sentence and drop the placeholders.
 */
function sentenceFrom(raw: string): string {
  const text = raw.trim();
  if (!text || PLACEHOLDER_PATTERN.test(text)) return '';
  const readable = text.replace(/_/g, ' ');
  return readable.charAt(0).toUpperCase() + readable.slice(1);
}

function detailFrom(raw: string, fallback: string): string {
  return sentenceFrom(raw) || fallback;
}

function offlineError(): FriendlyError {
  return {
    code: 'offline',
    title: 'Cannot reach the shop server',
    message: 'The browser could not connect to the store API, so nothing was sent.',
    hint:
      process.env.NODE_ENV === 'production'
        ? 'Check your internet connection, then try again.'
        : 'Check your connection. On a local build, start the API with npm run dev in the project root.'
  };
}

function databaseError(): FriendlyError {
  return {
    code: 'database',
    title: 'The database is not answering',
    message: 'Supabase, the store database, did not respond, so the request could not finish.',
    hint:
      'Wait a minute and try again. If it keeps happening, open Supabase and check the project is running — free projects pause after 7 days without activity.'
  };
}

function sessionError(): FriendlyError {
  return {
    code: 'session',
    title: 'Your session has expired',
    message: 'The API no longer accepts your sign-in, so the change was not saved.',
    hint: 'Sign in again, then repeat the action.'
  };
}

function forbiddenError(): FriendlyError {
  return {
    code: 'forbidden',
    title: 'Not allowed for this account',
    message:
      'The API refused because this account is not an administrator, or the record is protected.',
    hint:
      'Sign in with an administrator account. Already an admin? Sign out and back in so your role refreshes.'
  };
}

function notFoundError(): FriendlyError {
  return {
    code: 'not_found',
    title: 'We could not find that',
    message: 'It may have been deleted, or the API route does not exist.',
    hint: 'Refresh, then try again.'
  };
}

function tooLargeError(): FriendlyError {
  return {
    code: 'too_large',
    title: 'That photo is too large',
    message: 'Photos and images must be 4 MB or smaller.',
    hint: 'Resize or compress the image, then upload it again.'
  };
}

function duplicateError(): FriendlyError {
  return {
    code: 'duplicate',
    title: 'That value is already taken',
    message: 'Another record already uses the same slug, SKU or email address.',
    hint: 'Change the value, then save again.'
  };
}

function conflictError(raw: string, fallback: string): FriendlyError {
  return {
    code: 'conflict',
    title: 'That change was refused',
    message: detailFrom(raw, fallback),
    hint: 'Adjust the details, then try again.'
  };
}

function rateLimitError(): FriendlyError {
  return {
    code: 'rate_limit',
    title: 'Slow down a moment',
    message: 'The API is limiting how often it is called right now.',
    hint: 'Wait a few seconds, then try again.'
  };
}

function timeoutError(): FriendlyError {
  return {
    code: 'timeout',
    title: 'The server took too long',
    message: 'The request timed out, so the change may not have been saved.',
    hint: 'Refresh to check, then try again — large photos make saving slower.'
  };
}

function invalidError(raw: string, fallback: string): FriendlyError {
  return {
    code: 'invalid',
    title: 'Check the details you entered',
    message: sentenceFrom(raw) || `The API rejected the request. ${fallback}`,
    hint: 'Correct the field, then save again.'
  };
}

function serverError(raw: string, fallback: string): FriendlyError {
  return {
    code: 'server',
    title: 'The server hit a problem',
    message: detailFrom(raw, fallback),
    hint: 'Try again. If it keeps happening, check the API logs.'
  };
}

/**
 * A message the page wrote itself, such as a form validation hint. Stays a
 * {@link FriendlyError} so pages only ever store one shape of error.
 */
export function formError(message: string, title = 'Check the form'): FriendlyError {
  return { code: 'invalid', title, message, hint: '' };
}

/**
 * Maps a caught failure to the pop-up copy an admin reads.
 *
 * @param error whatever the page caught (usually an ApiError)
 * @param fallback the page's own wording, used when the failure is not recognised
 */
export function describeError(
  error: unknown,
  fallback = 'Something went wrong. Please try again.'
): FriendlyError {
  const { status, code, raw } = readError(error);
  const text = `${code} ${raw}`;

  // The browser never reached the API: fetch rejected and there is no status.
  if (status === 0) return offlineError();

  // The API (or Supabase) could not reach Postgres. Checked before the 401/403
  // branches because a paused database also makes Supabase Auth fail, and the
  // admin should hear that the database is down rather than that they are not
  // signed in.
  if (code === 'DB_UNAVAILABLE' || DATABASE_PATTERN.test(text)) return databaseError();

  if (status === 401 || SESSION_PATTERN.test(text)) return sessionError();
  if (status === 403 || PERMISSION_PATTERN.test(text)) return forbiddenError();
  if (status === 404) return notFoundError();
  if (status === 413 || TOO_LARGE_PATTERN.test(text)) return tooLargeError();
  if (code === 'DUPLICATE' || DUPLICATE_PATTERN.test(text)) return duplicateError();
  if (status === 409 || code === 'RULE') return conflictError(raw, fallback);
  if (status === 429 || RATE_LIMIT_PATTERN.test(text)) return rateLimitError();
  if (status === 408 || status === 504 || TIMEOUT_PATTERN.test(text)) return timeoutError();
  if (status === 400 || status === 422 || code === 'INVALID') return invalidError(raw, fallback);
  if (typeof status === 'number' && status >= 500) return serverError(raw, fallback);

  return { code: 'unknown', title: fallback, message: sentenceFrom(raw), hint: '' };
}
