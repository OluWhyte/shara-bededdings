import Link from 'next/link';
import { useRouter } from 'next/router';
import { useAuth } from '@/lib/auth';

const linkBase = 'rounded-md px-3 py-2 text-sm font-medium transition-colors';

function navClass(active: boolean): string {
  return active
    ? `${linkBase} bg-stone-900 text-white`
    : `${linkBase} text-stone-600 hover:bg-stone-200 hover:text-stone-900`;
}

export default function Nav() {
  const router = useRouter();
  const { user, role, isAdmin, loading, configured, signOut } = useAuth();

  return (
    <header className="sticky top-0 z-10 border-b border-stone-200 bg-stone-50/90 backdrop-blur">
      <nav className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-3">
        <Link href="/" className="mr-auto text-lg font-semibold tracking-tight">
          Shara<span className="text-stone-400"> Beddings</span>
        </Link>

        <Link href="/" className={navClass(router.pathname === '/')}>
          Shop
        </Link>
        <Link href="/cart" className={navClass(router.pathname === '/cart')}>
          Cart
        </Link>

        {loading ? (
          <span className="px-3 text-sm text-stone-400">…</span>
        ) : user ? (
          <div className="flex items-center gap-2">
            <span className="hidden text-sm text-stone-500 sm:inline" title={user.email ?? ''}>
              {user.email}
            </span>
            <span
              className={
                isAdmin
                  ? 'rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800'
                  : 'rounded-full bg-stone-200 px-2 py-0.5 text-xs font-semibold text-stone-600'
              }
            >
              {role}
            </span>
            <button
              type="button"
              onClick={() => {
                void signOut().then(() => router.push('/'));
              }}
              className={`${linkBase} text-stone-600 hover:bg-stone-200`}
            >
              Sign out
            </button>
          </div>
        ) : (
          <Link href="/login" className={navClass(router.pathname === '/login')}>
            {configured ? 'Sign in' : 'Sign in (setup needed)'}
          </Link>
        )}
      </nav>
    </header>
  );
}
