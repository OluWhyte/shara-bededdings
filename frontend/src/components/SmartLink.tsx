import Link from 'next/link';
import type { ReactNode } from 'react';

type Props = {
  href: string;
  className?: string;
  children: ReactNode;
};

/**
 * Internal paths use Next's client router; external/mail/telephone links and
 * in-page anchors use a plain anchor. An empty href renders a non-clickable span
 * so an admin can clear a CTA URL without causing a dangerous or broken link.
 */
export default function SmartLink({ href, className, children }: Props) {
  const destination = href.trim();
  if (!destination) return <span className={className}>{children}</span>;

  if (destination.startsWith('/')) {
    return (
      <Link href={destination} className={className}>
        {children}
      </Link>
    );
  }

  const opensNewTab = /^https?:\/\//i.test(destination);
  return (
    <a
      href={destination}
      className={className}
      {...(opensNewTab ? { target: '_blank', rel: 'noreferrer' } : {})}
    >
      {children}
    </a>
  );
}
