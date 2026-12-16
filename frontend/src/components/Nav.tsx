import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import Button from '@/components/ui/Button';
import BrandLogo from '@/components/BrandLogo';
import CartIcon from '@/components/ui/CartIcon';
import { useAuth } from '@/lib/auth';

const linkBase = 'whitespace-nowrap rounded-nav px-2.5 py-2 text-sm font-medium transition-colors';
const mobileLinkBase =
  'flex items-center justify-between rounded-control px-3 py-2.5 text-base font-medium transition-colors';

const MENU_ITEMS = [
  {
    href: '/cart',
    label: 'Cart',
    icon: <CartIcon />,
  },
  {
    href: '/account',
    label: 'My account',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0" aria-hidden>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
      </svg>
    ),
  },
  {
    href: '/orders',
    label: 'Track your orders',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0" aria-hidden>
        <path d="M21 10V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7" />
        <polyline points="16 2 16 8 19 8" />
        <circle cx="18" cy="18" r="3" />
        <path d="m22 22-1.5-1.5" />
      </svg>
    ),
  },
  {
    href: '/contact',
    label: 'Contact us',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0" aria-hidden>
        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12 19.8 19.8 0 0 1 1.63 3.4 2 2 0 0 1 3.6 1.22h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L7.91 8.8a16 16 0 0 0 6 6l.94-.94a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 21.73 16z" />
      </svg>
    ),
  },
];

function navClass(active: boolean): string {
  return active
    ? `${linkBase} bg-ink text-surface`
    : `${linkBase} text-muted hover:bg-sand-200 hover:text-ink`;
}

function mobileNavClass(active: boolean): string {
  return active
    ? `${mobileLinkBase} bg-ink text-surface`
    : `${mobileLinkBase} text-muted hover:bg-canvas hover:text-ink`;
}

function MenuIcon({ open }: { open: boolean }) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: 'h-5 w-5',
    'aria-hidden': true
  };
  return open ? (
    <svg {...common}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  ) : (
    <svg {...common}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

export default function Nav() {
  const router = useRouter();
  const { user, loading, configured, signOut, authedFetch } = useAuth();
  const [cartCount, setCartCount] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);

  // Close menu when clicking outside the header
  useEffect(() => {
    if (!menuOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [menuOpen]);

  // The cart lives on the server, so the count is fetched for signed-in users
  // and refreshed whenever a page dispatches `shara:cart-updated`.
  useEffect(() => {
    if (!user) {
      setCartCount(0);
      return;
    }
    let active = true;
    const refresh = () => {
      void authedFetch<unknown[]>('/api/cart')
        .then((items) => {
          if (active) setCartCount(items.length);
        })
        .catch(() => {
          /* the badge is cosmetic; ignore transient failures */
        });
    };
    refresh();
    window.addEventListener('shara:cart-updated', refresh);
    return () => {
      active = false;
      window.removeEventListener('shara:cart-updated', refresh);
    };
  }, [user, authedFetch]);

  // Close the mobile menu after any navigation or when Escape is pressed.
  useEffect(() => {
    setMenuOpen(false);
  }, [router.asPath]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  function signOutAndClose() {
    setMenuOpen(false);
    void signOut().then(() => router.push('/'));
  }

  function labelFor(href: string, label: string): string {
    return href === '/cart' && cartCount > 0 ? `${label} (${cartCount})` : label;
  }

  return (
    <header ref={headerRef} className="sticky top-0 z-20 border-b border-line bg-page/90 backdrop-blur">
      <nav
        className="mx-auto flex w-full items-center gap-3 px-4 py-2.5 sm:px-6 sm:py-3 lg:px-10"
        aria-label="Main"
      >
        <Link
          href="/"
          className="mr-auto flex shrink-0 items-center"
          aria-label="Shara Beddings & Interiors — home"
          onClick={() => setMenuOpen(false)}
        >
          <BrandLogo className="h-11 w-auto sm:h-12" alt="" />
        </Link>

        {/* Centre: main nav links (desktop only) */}
        <div className="hidden flex-1 items-center justify-center gap-0.5 lg:flex">
          {MENU_ITEMS.filter(item => item.href !== '/cart' && item.href !== '/account').map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={navClass(router.pathname === item.href)}
            >
              {labelFor(item.href, item.label)}
            </Link>
          ))}
        </div>

        {/* Right: cart + account + sign in (desktop only) */}
        <div className="hidden items-center gap-1 lg:flex">
          <Link
            href="/account"
            className={`inline-flex items-center gap-1.5 ${navClass(router.pathname === '/account')}`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0" aria-hidden>
              <circle cx="12" cy="8" r="4" />
              <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
            </svg>
            My account
          </Link>
          <Link
            href="/cart"
            aria-label={cartCount > 0 ? `Cart (${cartCount})` : 'Cart'}
            className={`relative inline-flex items-center gap-1.5 ${navClass(router.pathname === '/cart')}`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0" aria-hidden>
              <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" />
              <line x1="3" y1="6" x2="21" y2="6" />
              <path d="M16 10a4 4 0 0 1-8 0" />
            </svg>
            {labelFor('/cart', 'Cart')}
            {cartCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-ink text-[10px] font-semibold leading-none text-surface">
                {cartCount > 9 ? '9+' : cartCount}
              </span>
            )}
          </Link>
          {!loading && !user && (
            <Link href="/login" className={navClass(router.pathname === '/login')}>
              {configured ? 'Sign in' : 'Sign in (setup needed)'}
            </Link>
          )}
        </div>

        <Link
          href="/cart"
          aria-label={cartCount > 0 ? `Cart (${cartCount})` : 'Cart'}
          className="relative flex h-10 w-10 items-center justify-center rounded-control text-muted transition-colors hover:bg-sand-200 hover:text-ink lg:hidden"
          onClick={() => setMenuOpen(false)}
        >
          <CartIcon />
          {cartCount > 0 && (
            <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-ink text-[10px] font-semibold leading-none text-surface">
              {cartCount > 9 ? '9+' : cartCount}
            </span>
          )}
        </Link>

        <Button
          variant="ghost"
          size="inline"
          className="h-10 w-10 lg:hidden"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls="mobile-menu"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <MenuIcon open={menuOpen} />
        </Button>
      </nav>

      {menuOpen && (
        <div
          id="mobile-menu"
          className="absolute left-0 right-0 top-full max-h-[calc(100vh-4rem)] overflow-y-auto border-b border-line bg-page shadow-lg lg:hidden"
        >
          <div className="mx-auto max-w-6xl px-4 py-3">
            <div className="flex flex-col gap-1">
              {MENU_ITEMS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={mobileNavClass(router.pathname === item.href)}
                  onClick={() => setMenuOpen(false)}
                >
                  <span className="flex items-center gap-3">
                    {item.icon}
                    {labelFor(item.href, item.label)}
                  </span>
                </Link>
              ))}
            </div>

            <div className="mt-3 border-t border-line pt-3">
              {loading ? (
                <p className="px-3 py-2 text-sm text-faint">Checking account…</p>
              ) : user ? (
                <button
                  onClick={signOutAndClose}
                  className={mobileNavClass(false) + ' w-full text-left'}
                >
                  <span className="flex items-center gap-3">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0" aria-hidden>
                      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                      <polyline points="16 17 21 12 16 7" />
                      <line x1="21" y1="12" x2="9" y2="12" />
                    </svg>
                    Sign out
                  </span>
                </button>
              ) : (
                <Link
                  href="/login"
                  className={mobileNavClass(router.pathname === '/login')}
                  onClick={() => setMenuOpen(false)}
                >
                  <span className="flex items-center gap-3">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 shrink-0" aria-hidden>
                      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                      <polyline points="10 17 15 12 10 7" />
                      <line x1="15" y1="12" x2="3" y2="12" />
                    </svg>
                    {configured ? 'Sign in' : 'Sign in (setup needed)'}
                  </span>
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
