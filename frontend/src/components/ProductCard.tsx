import Link from 'next/link';
import { formatPrice, toNumber, type Product } from '@/lib/api';

export default function ProductCard({ product }: { product: Product }) {
  const price = toNumber(product.price);
  const compareAt = product.compare_at_price ? toNumber(product.compare_at_price) : null;
  const onSale = compareAt !== null && compareAt > price;
  const soldOut = product.stock_quantity <= 0;

  return (
    <Link
      href={`/product/${product.slug}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-stone-200 bg-white transition-shadow hover:shadow-lg"
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-stone-100">
        {product.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={product.image_url}
            alt={product.name}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-xs uppercase tracking-widest text-stone-400">
            No photo yet
          </div>
        )}
        {soldOut && (
          <span className="absolute left-2 top-2 rounded bg-stone-900/80 px-2 py-0.5 text-xs font-semibold text-white">
            Sold out
          </span>
        )}
        {onSale && !soldOut && (
          <span className="absolute left-2 top-2 rounded bg-amber-500 px-2 py-0.5 text-xs font-semibold text-white">
            Sale
          </span>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-1 p-4">
        <p className="text-xs uppercase tracking-wide text-stone-400">
          {product.brand || product.categories?.name || 'Shara'}
        </p>
        <h2 className="font-medium leading-snug text-stone-900">{product.name}</h2>
        <p className="line-clamp-2 text-sm text-stone-500">
          {product.short_description || product.description || ''}
        </p>

        <div className="mt-auto flex items-baseline gap-2 pt-3">
          <span className="font-semibold text-stone-900">{formatPrice(price)}</span>
          {onSale && (
            <span className="text-sm text-stone-400 line-through">{formatPrice(compareAt)}</span>
          )}
        </div>
      </div>
    </Link>
  );
}
