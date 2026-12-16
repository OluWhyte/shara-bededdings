import type { ReactNode } from 'react';
import Link from 'next/link';
import BrandLogo from '@/components/BrandLogo';
import {
  STORE_DELIVERY,
  STORE_LOCATION,
  STORE_ORDER_URL,
  STORE_PHONE_DISPLAY,
  STORE_PHONE_HREF
} from '@/lib/store';

const footerLinkClass = 'text-muted transition-colors hover:text-ink hover:underline';

function FooterLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <li>
      <Link href={href} className={footerLinkClass}>
        {children}
      </Link>
    </li>
  );
}

export default function Footer() {
  return (
    <footer className="border-t border-line bg-surface">
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-10">
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-[1.35fr_0.75fr_0.85fr_1.25fr]">
          <div>
            <Link href="/" aria-label="Shara Beddings & Interiors — home" className="inline-block">
              <BrandLogo className="h-12 w-auto" alt="" loading="lazy" />
            </Link>
          </div>

          <nav aria-label="Shop">
            <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-ink">Shop</h2>
            <ul className="mt-3 space-y-2 text-sm">
              <FooterLink href="/products">Shop all</FooterLink>
              <FooterLink href="/size-guide">Size guide</FooterLink>
              <FooterLink href="/care">Care guide</FooterLink>
            </ul>
          </nav>

          <nav aria-label="Help">
            <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-ink">Help</h2>
            <ul className="mt-3 space-y-2 text-sm">
              <FooterLink href="/orders">Track your orders</FooterLink>
              <FooterLink href="/contact">Contact us</FooterLink>
              <FooterLink href="/login">Sign in</FooterLink>
            </ul>
          </nav>

          <div>
            <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-ink">Contact</h2>
            <ul className="mt-3 space-y-4 text-sm">
              <li>
                <span className="block text-xs font-medium uppercase tracking-wide text-faint">
                  Address
                </span>
                <span className="mt-0.5 block text-muted">{STORE_LOCATION}</span>
              </li>
              <li>
                <span className="block text-xs font-medium uppercase tracking-wide text-faint">
                  Call / WhatsApp
                </span>
                <a
                  href={STORE_PHONE_HREF}
                  className="mt-0.5 block font-medium text-ink transition-colors hover:text-brand hover:underline"
                >
                  {STORE_PHONE_DISPLAY}
                </a>
                <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  <a href={STORE_PHONE_HREF} className="font-medium text-brand hover:underline">
                    Call us
                  </a>
                  <a
                    href={STORE_ORDER_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-brand hover:underline"
                  >
                    WhatsApp us
                  </a>
                </span>
              </li>
              <li>
                <span className="block text-xs font-medium uppercase tracking-wide text-faint">
                  Delivery
                </span>
                <Link
                  href="/#products"
                  className="mt-0.5 block text-muted transition-colors hover:text-brand hover:underline"
                >
                  {STORE_DELIVERY}
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-9 flex flex-col gap-2 pt-5 text-xs text-faint sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} Shara Beddings &amp; Interiors. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
}
