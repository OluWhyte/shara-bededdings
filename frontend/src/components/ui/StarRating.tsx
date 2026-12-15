type Props = {
  /** Average rating from 0 to 5. */
  rating: number;
  /** Number of customers who rated the product. */
  count?: number;
  size?: 'sm' | 'md';
  className?: string;
};

const SIZES = {
  sm: 'text-sm',
  md: 'text-base'
};

/** Five stars filled in proportion to the average, followed by the review count. */
export default function StarRating({ rating, count = 0, size = 'sm', className = '' }: Props) {
  const safeRating = Math.max(0, Math.min(5, Number.isFinite(rating) ? rating : 0));
  const safeCount = Math.max(0, Math.trunc(count));
  const fillPercent = (safeRating / 5) * 100;
  const summary =
    safeCount > 0
      ? `Rated ${safeRating.toFixed(1)} out of 5 from ${safeCount} ${safeCount === 1 ? 'reviewer' : 'reviewers'}`
      : 'No reviews yet';

  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`.trim()}>
      <span
        role="img"
        aria-label={summary}
        className={`relative inline-block shrink-0 whitespace-nowrap leading-none tracking-[0.08em] ${SIZES[size]}`}
      >
        <span aria-hidden className="text-sand-300">
          ★★★★★
        </span>
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 overflow-hidden whitespace-nowrap text-accent-500"
          style={{ width: `${fillPercent}%` }}
        >
          ★★★★★
        </span>
      </span>
      <span aria-hidden className="text-xs text-muted">
        {safeCount > 0 ? `${safeRating.toFixed(1)} (${safeCount})` : 'No reviews'}
      </span>
    </span>
  );
}
