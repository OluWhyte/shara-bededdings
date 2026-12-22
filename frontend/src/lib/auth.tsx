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
import { ApiError, apiFetch, notifyCartUpdated } from './api';
import { clearPendingCartItems, readPendingCartItems } from './pendingCart';
import { getSupabase, isSupabaseConfigured } from './supabase';

/** Must match `auth.email.otp_length` in supabase/config.toml. */
export const AUTH_OTP_LENGTH = 6;
/** Matches the project's `auth.email.max_frequency` (one email per minute). */
export const AUTH_RESEND_COOLDOWN_SECONDS = 60;

export type AuthErrorCode =
  | 'invalid_credentials'
  | 'email_not_confirmed'
  | 'user_exists'
  | 'weak_password'
  | 'invalid_otp'
  | 'rate_limit'
  | 'invalid_email'
  | 'unavailable'
  | 'unknown';

export class AuthFlowError extends Error {
  readonly code: AuthErrorCode;

  constructor(message: string, code: AuthErrorCode = 'unknown') {
    super(message);
    this.name = 'AuthFlowError';
    this.code = code;
  }
}

type SupabaseAuthError = { message: string; code?: string; status?: number };

export function friendlyAuthError(error: string | SupabaseAuthError): AuthFlowError {
  const message = typeof error === 'string' ? error : error.message;
  const code = typeof error === 'string' ? '' : (error.code ?? '');
  const status = typeof error === 'string' ? null : (error.status ?? null);
  const haystack = `${code} ${message}`.toLowerCase();

  // An outage is never the shopper's or the admin's fault, so say so instead of
  // showing "Failed to fetch" or "Database error querying schema". supabase-js
  // reports a failed fetch as status 0.
  if (
    status === 0 ||
    /failed to fetch|fetch failed|network ?error|load failed/.test(haystack)
  ) {
    return new AuthFlowError(
      'Cannot reach the sign-in service. Check your internet connection, then try again.',
      'unavailable'
    );
  }
  if (
    (typeof status === 'number' && status >= 500) ||
    /not reachable|unreachable|database error|project is paused|has been paused|paused for inactivity|pgrst00[0-3]|econnrefused|etimedout|too many clients/.test(
      haystack
    )
  ) {
    return new AuthFlowError(
      'The sign-in service is not answering right now. Wait a minute, then try again.',
      'unavailable'
    );
  }

  if (/email_not_confirmed|email not confirmed/.test(haystack)) {
    return new AuthFlowError('Verify your email address first.', 'email_not_confirmed');
  }
  if (/invalid_credentials|invalid login credentials/.test(haystack)) {
    return new AuthFlowError('Wrong email or password.', 'invalid_credentials');
  }
  if (/user_already_exists|email_exists|user already registered|already been registered/.test(haystack)) {
    return new AuthFlowError('That email already has an account.', 'user_exists');
  }
  if (/weak_password|password should be at least|password.*too weak/.test(haystack)) {
    return new AuthFlowError('Use a password of at least 6 characters.', 'weak_password');
  }
  if (
    /over_email_send_rate_limit|over_request_rate_limit|email rate limit exceeded|rate limit|for security purposes, you can only request this after|too many requests/.test(
      haystack
    )
  ) {
    return new AuthFlowError(
      'Too many requests. Wait a minute before trying again.',
      'rate_limit'
    );
  }
  if (
    /otp_expired|invalid_otp|token has expired|invalid token|invalid otp|expired.*code|code.*expired/.test(
      haystack
    )
  ) {
    return new AuthFlowError(
      'That code is incorrect or has expired. Request a new one.',
      'invalid_otp'
    );
  }
  if (/email_address_invalid|invalid email|unable to validate email|email address.*invalid/.test(haystack)) {
    return new AuthFlowError('Enter a valid email address.', 'invalid_email');
  }
  if (/signups? (are )?(not allowed|disabled)/.test(haystack)) {
    return new AuthFlowError('New sign-ups are currently disabled.', 'unknown');
  }
  return new AuthFlowError(message || 'Something went wrong. Please try again.');
}

type SignUpResult = { needsConfirmation: boolean; existingAccount: boolean };

type AuthValue = {
  session: Session | null;
  user: User | null;
  role: string;
  isAdmin: boolean;
  /** True until the persisted session has been read from storage. */
  loading: boolean;
  configured: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (
    email: string,
    password: string,
    firstName?: string,
    lastName?: string
  ) => Promise<SignUpResult>;
  /** Verifies the 6-digit code sent after sign-up and starts the session. */
  verifySignupOtp: (email: string, token: string) => Promise<void>;
  /** Sends a fresh sign-up verification OTP email. */
  resendSignupOtp: (email: string) => Promise<void>;
  /** Sends a password-recovery OTP email. */
  requestPasswordReset: (email: string) => Promise<void>;
  /** Verifies a recovery code and starts a short-lived recovery session. */
  verifyRecoveryOtp: (email: string, token: string) => Promise<void>;
  /** Sets a new password for the currently recovered user. */
  updatePassword: (password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Calls the API with the current access token, refreshing it once on 401. */
  authedFetch: <T>(path: string, init?: RequestInit) => Promise<T>;
};

const AuthContext = createContext<AuthValue | null>(null);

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
    if (error) throw friendlyAuthError(error);
  }, []);

  const signUp = useCallback(
    async (
      email: string,
      password: string,
      firstName?: string,
      lastName?: string
    ): Promise<SignUpResult> => {
      const metadata: Record<string, string> = {};
      if (firstName) metadata.first_name = firstName;
      if (lastName) metadata.last_name = lastName;
      const { data, error } = await getSupabase().auth.signUp({
        email,
        password,
        options: Object.keys(metadata).length > 0 ? { data: metadata } : undefined
      });
      if (error) throw friendlyAuthError(error);
      // With email confirmation enabled, a new signup returns a user but no
      // session. For an email that already has a confirmed account Supabase
      // deliberately returns a user with no identities instead of an error.
      const existingAccount = Boolean(
        !data.session && data.user?.identities && data.user.identities.length === 0
      );
      return { needsConfirmation: !data.session, existingAccount };
    },
    []
  );

  const verifySignupOtp = useCallback(async (email: string, token: string) => {
    const { error } = await getSupabase().auth.verifyOtp({
      email,
      token,
      type: 'email'
    });
    if (error) throw friendlyAuthError(error);
  }, []);

  const resendSignupOtp = useCallback(async (email: string) => {
    const { error } = await getSupabase().auth.resend({ type: 'signup', email });
    if (error) throw friendlyAuthError(error);
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    const { error } = await getSupabase().auth.resetPasswordForEmail(email);
    if (error) throw friendlyAuthError(error);
  }, []);

  const verifyRecoveryOtp = useCallback(async (email: string, token: string) => {
    const { error } = await getSupabase().auth.verifyOtp({
      email,
      token,
      type: 'recovery'
    });
    if (error) throw friendlyAuthError(error);
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    const { error } = await getSupabase().auth.updateUser({ password });
    if (error) throw friendlyAuthError(error);
  }, []);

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
        // A paused or unreachable database makes Supabase Auth fail too. Report
        // that instead of telling the admin to sign in again, which would send
        // them to a login form that cannot work until the outage clears.
        const refreshError = refreshed.error as { status?: number; message?: string } | null;
        const refreshStatus = refreshError?.status ?? null;
        if (
          refreshStatus === 0 ||
          (typeof refreshStatus === 'number' && refreshStatus >= 500) ||
          /not reachable|unreachable|database error|paused|pgrst00[0-3]|fetch failed|failed to fetch|econnrefused|etimedout/i.test(
            refreshError?.message || ''
          )
        ) {
          throw new ApiError('The store database is not reachable right now.', 503, {
            code: 'DB_UNAVAILABLE'
          });
        }
        throw new ApiError('Your session expired. Please sign in again.', 401);
      }
      return apiFetch<T>(path, init, nextToken);
    }
  }, []);

  // A shopper who tapped "Add to cart" while signed out left the item in
  // sessionStorage (see lib/pendingCart.ts). Add it to their server cart as
  // soon as a session exists — after sign-up that is the first moment a cart
  // can hold anything, since there is no guest cart.
  const signedInUserId = session?.user?.id ?? null;
  useEffect(() => {
    if (!signedInUserId) return;
    const pending = readPendingCartItems();
    if (pending.length === 0) return;

    let cancelled = false;
    void (async () => {
      try {
        const cart = await authedFetch<{ product_id: string }[]>('/api/cart');
        const alreadyInCart = new Set(cart.map((item) => item.product_id));
        let added = false;
        for (const item of pending) {
          if (alreadyInCart.has(item.product_id)) continue;
          try {
            await authedFetch('/api/cart', {
              method: 'POST',
              body: JSON.stringify({ product_id: item.product_id, quantity: item.quantity })
            });
            added = true;
          } catch {
            // Sold out or removed since the tap: skip it instead of breaking
            // sign-in; the cart page shows whatever did make it in.
          }
        }
        if (cancelled) return;
        clearPendingCartItems();
        if (added) notifyCartUpdated();
      } catch {
        // The cart could not be read; leave the items parked for next time.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [signedInUserId, authedFetch]);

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
      verifySignupOtp,
      resendSignupOtp,
      requestPasswordReset,
      verifyRecoveryOtp,
      updatePassword,
      signOut,
      authedFetch
    };
  }, [
    session,
    loading,
    signIn,
    signUp,
    verifySignupOtp,
    resendSignupOtp,
    requestPasswordReset,
    verifyRecoveryOtp,
    updatePassword,
    signOut,
    authedFetch
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>.');
  return context;
}
