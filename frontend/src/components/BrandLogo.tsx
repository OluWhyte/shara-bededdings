import type { ImgHTMLAttributes } from 'react';

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'>;

/**
 * Shared storefront logo. The asset still lives in `public/images/shara-logo.png`
 * until the AffordableComfort logo replaces it; every placement uses the same
 * file and accessible name.
 */
export default function BrandLogo({
  alt = 'AffordableComfort',
  ...props
}: Props) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/images/shara-logo.png"
      alt={alt}
      width={1000}
      height={500}
      {...props}
    />
  );
}
