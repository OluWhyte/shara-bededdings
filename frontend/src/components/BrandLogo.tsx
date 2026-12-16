import type { ImgHTMLAttributes } from 'react';

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'>;

/**
 * Shared Shara Beddings logo. The asset lives in `public/images/shara-logo.png`
 * so every placement uses the same file and accessible name.
 */
export default function BrandLogo({
  alt = 'Shara Beddings & Interiors',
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
