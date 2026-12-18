import { useEffect, useState, type ReactNode } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Button from '@/components/ui/Button';
import BrandLogo from '@/components/BrandLogo';
import { useAuth } from '@/lib/auth';

type Props = {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
};

const NAV_ITEMS = [
  { href: '/admin/dashboard', label: 'Dashboard' },
  { href: '/admin/products', label: 'Products' },
  { href: '/admin/orders', label: 'Orders' },
  { href: '/admin/users', label: 'Users' },
  { href: '/admin/delivery', label: 'Delivery fee' },
  { href: '/admin/landing', label: 'Landing page' }
];

function navClass(active: boolean): string {
  return active
    ? 'flex items-center gap-2 rounded-control bg-ink px-3 py-2 text-sm font-medium text-white'
    : 'flex items-center gap-2 rounded-control px-3 py-2 text-sm font-medium text-muted hover:bg-canvas hover:text-ink';
}

function NavIcon({ href }: { href: string }) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: 'h-4 w-4 shrink-0',
    'aria-hidden': true
  };
  if (href === '/admin/dashboard') {
    return (
      <svg {...common}>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    );
  }
  if (href === '/admin/products') {
    return (
      <svg {...common}>
        <path d="M21 8l-9-5-9 5 9 5 9-5z" />
        <path d="M3 8v8l9 5 9-5V8" />
        <path d="M12 13v8" />
      </svg>
    );
  }
  if (href === '/admin/users') {
    return (
      <svg {...common}>
        <circle cx="9" cy="8" r="3.5" />
        <path d="M2.5 20c0-3.6 2.9-6.5 6.5-6.5s6.5 2.9 6.5 6.5" />
        <path d="M16 4.6a3.5 3.5 0 0 1 0 6.8" />
        <path d="M17.5 13.7c2.3.6 4 2.7 4 5.3" />
      </svg>
    );
  }
  if (href === '/admin/delivery') {
    return (
      <svg {...common}>
        <path d="M3 7h11v9H3z" />
        <path d="M14 10h4l3 3v3h-7z" />
        <circle cx="7" cy="18" r="2" />
        <circle cx="17.5" cy="18" r="2" />
      </svg>
    );
  }
  if (href === '/admin/landing') {
    return (
      <svg {...common}>
        <path d="M3 10.5 12 4l9 6.5" />
        <path d="M5 9.5V20h14V9.5" />
        <path d="M9 20v-6h6v6" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M6 2h12a1 1 0 0 1 1 1v18l-3-2-2 2-2-2-2 2-2-2-3 2V3a1 1 0 0 1 1-1z" />
      <path d="M9 7h6M9 11h6" />
    </svg>
  );
}

function SidebarContent({
  pathname,
  isActive,
  onNavigate,
  onSignOut
}: {
  pathname: string;
  isActive: (href: string) => boolean;
  onNavigate?: () => void;
  onSignOut: () => void;
}) {
  return (
    <nav className="flex flex-col gap-1 p-3">
      <p className="px-3 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-wider text-faint">
        Manage
      </p>
      {NAV_ITEMS.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className={navClass(isActive(item.href))}
          onClick={onNavigate}
        >
          <NavIcon href={item.href} />
          {item.label}
        </Link>
      ))}
      <div className="mt-4 border-t border-line pt-3 space-y-1">
        <Link
          href="/"
          className="flex items-center gap-2 rounded-control px-3 py-2 text-sm font-medium text-subtle hover:bg-canvas hover:text-ink"
          onClick={onNavigate}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0" aria-hidden>
            <path d="M3 10.5 12 4l9 6.5" /><path d="M5 9.5V20h14V9.5" /><path d="M9 20v-6h6v6" />
          </svg>
          Storefront
        </Link>
        <button
          type="button"
          onClick={onSignOut}
          className="flex w-full items-center gap-2 rounded-control px-3 py-2 text-sm font-medium text-muted hover:bg-canvas hover:text-ink"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0" aria-hidden>
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
            <polyline points="16 17 21 12 16 7" />
            <line x1="21" y1="12" x2="9" y2="12" />
          </svg>
          Sign out
        </button>
      </div>
    </nav>
  );
}

export default function AdminLayout({ title, subtitle, actions, children }: Props) {
  const router = useRouter();
  const { user, isAdmin, loading, signOut } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Close drawer on route change
  useEffect(() => {
    setDrawerOpen(false);
  }, [router.asPath]);

  // Close drawer on Escape
  useEffect(() => {
    if (!drawerOpen) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawerOpen(false); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [drawerOpen]);

  useEffect(() => {
    if (loading) return;
    if (!user || !isAdmin) void router.replace('/admin/login');
  }, [loading, user, isAdmin, router]);

  if (loading || !user || !isAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-shell text-sm text-faint">
        Checking administrator access…
      </div>
    );
  }

  const pathname = router.pathname;
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <>
      <Head>
        <title>{`${title} · Admin · AffordableComfort`}</title>
      </Head>
      <div className="min-h-screen bg-canvas text-ink">

        {/* ── Admin header ── */}
        <header className="sticky top-0 z-20 border-b border-sand-800 bg-shell text-white">
          <div className="flex h-16 items-center gap-2 px-3 sm:gap-3 sm:px-6">

            {/* Hamburger — mobile only */}
            <button
              type="button"
              aria-label={drawerOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen((o) => !o)}
              className="flex h-9 w-9 items-center justify-center rounded-control text-sand-300 transition-colors hover:bg-sand-800 md:hidden"
            >
              {drawerOpen ? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5" aria-hidden>
                  <path d="M4 7h16M4 12h16M4 17h16" />
                </svg>
              )}
            </button>

            <Link
              href="/admin/dashboard"
              className="hidden shrink-0 items-center gap-2 whitespace-nowrap md:flex"
            >
              <span className="rounded-control bg-white px-2 py-1.5">
                <BrandLogo className="h-7 w-auto sm:h-8" alt="" />
              </span>
              <span className="sr-only">AffordableComfort</span>
              <span className="rounded-chip bg-accent px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-shell">
                Admin
              </span>
            </Link>

            <span className="hidden text-sm text-sand-500 lg:inline">Control panel</span>

            <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
              <Link
                href="/"
                className="shrink-0 whitespace-nowrap rounded-nav px-2 py-1.5 text-sm text-sand-300 transition-colors hover:bg-sand-800 hover:text-white sm:px-2.5"
              >
                <span className="sm:hidden">Shop</span>
                <span className="hidden sm:inline">View storefront</span>
              </Link>
              <span
                className="hidden max-w-[14rem] truncate text-sm text-sand-400 md:inline"
                title={user.email ?? ''}
              >
                {user.email}
              </span>
            </div>
          </div>
        </header>

        <div className="flex">

          {/* ── Desktop sidebar ── */}
          <aside className="hidden w-56 shrink-0 border-r border-line bg-surface md:block">
            <div className="sticky top-16 max-h-[calc(100vh-4rem)] overflow-y-auto">
              <SidebarContent pathname={pathname} isActive={isActive} onSignOut={() => { void signOut().then(() => router.push('/admin/login')); }} />
            </div>
          </aside>

          {/* ── Mobile drawer overlay ── */}
          {drawerOpen && (
            <div className="fixed inset-0 z-30 md:hidden">
              {/* Backdrop */}
              <div
                className="absolute inset-0 bg-black/40"
                onClick={() => setDrawerOpen(false)}
                aria-hidden
              />
              {/* Drawer panel */}
              <aside className="absolute left-0 top-0 h-full w-64 overflow-y-auto bg-surface shadow-xl">
                {/* Drawer header with logo */}
                <div className="flex h-16 items-center justify-between border-b border-line bg-shell px-4">
                  <Link
                    href="/admin/dashboard"
                    className="flex items-center gap-2"
                    onClick={() => setDrawerOpen(false)}
                  >
                    <span className="rounded-control bg-white px-2 py-1">
                      <BrandLogo className="h-7 w-auto" alt="" />
                    </span>
                    <span className="rounded-chip bg-accent px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-shell">
                      Admin
                    </span>
                  </Link>
                  <button
                    type="button"
                    aria-label="Close menu"
                    onClick={() => setDrawerOpen(false)}
                    className="flex h-8 w-8 items-center justify-center rounded-control text-sand-300 hover:bg-sand-800"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  </button>
                </div>
                <SidebarContent
                  pathname={pathname}
                  isActive={isActive}
                  onNavigate={() => setDrawerOpen(false)}
                  onSignOut={() => { void signOut().then(() => router.push('/admin/login')); }}
                />
              </aside>
            </div>
          )}

          {/* ── Main content ── */}
          <div className="min-w-0 flex-1">
            <main className="px-4 py-6 sm:px-8">
              <div className="mx-auto max-w-5xl">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
                    {subtitle && <p className="mt-1 text-sm text-subtle">{subtitle}</p>}
                  </div>
                  {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
                </div>
                {children}
              </div>
            </main>
          </div>
        </div>
      </div>
    </>
  );
}
