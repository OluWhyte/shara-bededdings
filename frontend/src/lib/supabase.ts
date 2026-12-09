import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// The browser only ever holds the publishable key. It grants nothing beyond what
// RLS allows the `anon` role, and it is used here solely for authentication.
// There is deliberately no service-role key anywhere in this app.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const isSupabaseConfigured = Boolean(url && key);

export const supabaseConfigError =
  'Supabase is not configured. Copy frontend/env.example to frontend/.env.local ' +
  'and set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.';

let client: SupabaseClient | null = null;

/**
 * Returns the browser Supabase client, creating it on first use.
 * Throws a readable error instead of failing at import time when env is missing,
 * so the catalogue still renders without auth configured.
 */
export function getSupabase(): SupabaseClient {
  if (!url || !key) throw new Error(supabaseConfigError);
  if (!client) {
    client = createClient(url, key, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'shara-auth'
      }
    });
  }
  return client;
}
