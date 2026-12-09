import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { ApiError, apiFetch } from './api';
import { getSupabase, isSupabaseConfigured } from './supabase';

type SignUpResult = { needsConfirmation: boolean };

type AuthValue = {
  session: Session | null;
  user: User | null;
  role: string;
  isAdmin: boolean;
  /** True until the persisted session has been read from storage. */
  loading: boolean;
  configured: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, fullName?: string) => Promise<SignUpResult>;
  signOut: () => Promise<void>;
  /** Calls the API with the current access token, refreshing it once on 401. */
  authedFetch: <T>(path: string, init?: RequestInit) => Promise<T>;
};

const AuthContext = createContext<AuthValue | null>(null);

function friendlyAuthError(message: string): string {
  if (/invalid login credentials/i.test(message)) return 'Wrong email or password.';
  if (/email not confirmed/i.test(message)) return 'Confirm your email address first.';
  if (/user already registered/i.test(message)) return 'That email already has an account.';
  if (/password should be at least/i.test(message)) return 'Use a password of at least 6 characters.';
  return message;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);

  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const client = getSupabase();
    let active = true;

    client.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        setSession(data.session);
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });

    const { data: subscription } = client.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setLoading(false);
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await getSupabase().auth.signInWithPassword({ email, password });
    if (error) throw new Error(friendlyAuthError(error.message));
  }, []);

  const signUp = useCallback(
    async (email: string, password: string, fullName?: string): Promise<SignUpResult> => {
      const { data, error } = await getSupabase().auth.signUp({
        email,
        password,
        options: fullName ? { data: { full_name: fullName } } : undefined
      });
      if (error) throw new Error(friendlyAuthError(error.message));
      // With "Confirm email" enabled Supabase returns a user but no session.
      return { needsConfirmation: !data.session };
    },
    []
  );

  const signOut = useCallback(async () => {
    const { error } = await getSupabase().auth.signOut();
    if (error) throw new Error(error.message);
  }, []);

  const authedFetch = useCallback(async <T,>(path: string, init: RequestInit = {}) => {
    const client = getSupabase();
    const { data } = await client.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new ApiError('Please sign in to continue.', 401);

    try {
      return await apiFetch<T>(path, init, token);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;

      // The access token may simply have aged out; refresh once and retry.
      const refreshed = await client.auth.refreshSession();
      const nextToken = refreshed.data.session?.access_token;
      if (refreshed.error || !nextToken) {
        throw new ApiError('Your session expired. Please sign in again.', 401);
      }
      return apiFetch<T>(path, init, nextToken);
    }
  }, []);

  const value = useMemo<AuthValue>(() => {
    const role =
      ((session?.user.app_metadata as { role?: string } | undefined)?.role ?? 'customer') ||
      'customer';
    return {
      session,
      user: session?.user ?? null,
      role,
      isAdmin: role === 'admin',
      loading,
      configured: isSupabaseConfigured,
      signIn,
      signUp,
      signOut,
      authedFetch
    };
  }, [session, loading, signIn, signUp, signOut, authedFetch]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>.');
  return context;
}
