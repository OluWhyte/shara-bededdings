import type { OrderItem } from './api';

/**
 * Reading an order line the way the customer bought it.
 *
 * Every line carries `product_snapshot` - the public product page frozen at
 * checkout (see orders.lineProductSnapshot) - so these helpers read the
 * snapshot first and only fall back to the live `products` row for lines that
 * were written before snapshots existed. A product that is later renamed,
 * re-priced, re-specified or deleted therefore never changes what an old order
 * shows.
 */

function text(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

/** The name on the line as it was sold. */
export function lineName(item: OrderItem, fallback = 'Product'): string {
  return text(item.product_snapshot?.name) ?? text(item.products?.name) ?? fallback;
}

/** The photo the customer was shown (swatch photo, hero or first gallery). */
export function linePhoto(item: OrderItem): string | null {
  return text(item.product_snapshot?.image_url) ?? text(item.products?.image_url);
}

/** One row of the product's detail list. */
export type LineDetail = { label: string; value: string };

/**
 * The details that were filled in, in the order the product page lists them
 * (`frontend/src/pages/product/[slug].tsx`): the chosen colour first, since
 * that is what the customer picked, then the product's own specs. Blank
 * fields have no row.
 */
export function lineDetails(item: OrderItem): LineDetail[] {
  const snapshot = item.product_snapshot ?? null;
  const product = (item.products ?? null) as Record<string, unknown> | null;
  // Snapshot wins: it is what the customer saw. `products` fills the gaps on
  // lines that predate the snapshot column.
  const source: Record<string, unknown> = { ...(product ?? {}), ...(snapshot ?? {}) };
  const options = item.selected_options ?? {};
  const chosen = text(options.color) ?? text(options.colour);
  const category =
    text(source.category) ?? text((product?.categories as { name?: string } | null)?.name);

  const rows: [string, string | null][] = [
    ['Colour', chosen ?? text(source.color)],
    ['Size', text(source.size)],
    ['Material', text(source.material)],
    ['Thread count', text(source.thread_count)],
    ['Pattern', text(source.pattern)],
    ['SKU', text(source.sku)],
    ['Category', category]
  ];
  return rows
    .filter((row): row is [string, string] => Boolean(row[1]))
    .map(([label, value]) => ({ label, value }));
}

/** The detail list on one line: "Colour: Ivory · Size: King · Material: Cotton". */
export function lineDetailSummary(item: OrderItem): string {
  return lineDetails(item)
    .map((detail) => `${detail.label}: ${detail.value}`)
    .join(' · ');
}
