import type { ProductColorVariant } from '@/lib/api';

export type NormalizedColorVariant = {
  name: string;
  hex: string;
  image_url: string | null;
};

const HEX_PATTERN = /^#[0-9a-f]{6}$/i;

// Common bedding colour names mapped to swatch hex values. Anything not listed
// gets a stable pastel fallback so every swatch is still visible.
const SWATCH_BY_NAME: Record<string, string> = {
  white: '#ffffff',
  ivory: '#fffff0',
  cream: '#fffdd0',
  beige: '#f5f5dc',
  sand: '#e5d3b3',
  oat: '#e8dfc8',
  linen: '#e9e1d3',
  black: '#111827',
  charcoal: '#374151',
  grey: '#9ca3af',
  gray: '#9ca3af',
  silver: '#c0c0c0',
  navy: '#1e3a8a',
  blue: '#60a5fa',
  sky: '#7dd3fc',
  teal: '#2dd4bf',
  turquoise: '#40e0d0',
  mint: '#98ff98',
  green: '#4ade80',
  sage: '#9caf88',
  olive: '#808000',
  forest: '#166534',
  yellow: '#facc15',
  gold: '#d4af37',
  mustard: '#d4a017',
  orange: '#fb923c',
  coral: '#ff7f50',
  peach: '#ffdab9',
  red: '#ef4444',
  burgundy: '#800020',
  wine: '#722f37',
  maroon: '#800000',
  pink: '#f9a8d4',
  blush: '#f4c2c2',
  rose: '#e11d48',
  mauve: '#c084fc',
  purple: '#a78bfa',
  lavender: '#c4b5fd',
  lilac: '#d8b4fe',
  brown: '#8b5a2b',
  chocolate: '#5c3a21',
  tan: '#d2b48c',
  taupe: '#b38b6d',
  terracotta: '#c96f53'
};

const FALLBACK_SWATCHES = [
  '#d6d3d1',
  '#cbd5e1',
  '#f5d0c5',
  '#d9c2a3',
  '#c7d2c0',
  '#e2c7d8',
  '#e8d8a8',
  '#bfd8d2'
];

const SWATCH_KEYS_LONGEST_FIRST = Object.keys(SWATCH_BY_NAME).sort(
  (a, b) => b.length - a.length
);

/** Best-effort swatch hex for a colour name. Always returns a #rrggbb value. */
export function colorSwatchHex(name: string): string {
  const normalized = name
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!normalized) return FALLBACK_SWATCHES[0];
  if (SWATCH_BY_NAME[normalized]) return SWATCH_BY_NAME[normalized];

  const tokens = normalized.split(' ');
  for (const key of SWATCH_KEYS_LONGEST_FIRST) {
    if (tokens.includes(key)) return SWATCH_BY_NAME[key];
  }
  for (const key of SWATCH_KEYS_LONGEST_FIRST) {
    if (normalized.includes(key)) return SWATCH_BY_NAME[key];
  }

  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_SWATCHES[hash % FALLBACK_SWATCHES.length];
}

/**
 * Filters malformed/duplicate variants from the API payload and fills in a
 * swatch hex for colours the admin left on auto.
 */
export function normalizeColorVariants(
  variants: ProductColorVariant[] | null | undefined
): NormalizedColorVariant[] {
  if (!Array.isArray(variants)) return [];
  const seen = new Set<string>();
  const result: NormalizedColorVariant[] = [];

  for (const item of variants) {
    if (!item || typeof item !== 'object') continue;
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const rawHex = typeof item.hex === 'string' ? item.hex.trim() : '';
    const hex = HEX_PATTERN.test(rawHex) ? rawHex : colorSwatchHex(name);
    const rawImage = typeof item.image_url === 'string' ? item.image_url.trim() : '';
    result.push({ name, hex, image_url: rawImage || null });
  }

  return result;
}
