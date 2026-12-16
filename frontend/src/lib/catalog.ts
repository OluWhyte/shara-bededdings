import {
  HOMEPAGE_SECTION_OPTIONS,
  PRODUCT_SORT_OPTIONS,
  isCurrencyCode,
  type ProductSort
} from './api';

export const CATALOG_PAGE_SIZE = 12;

type QueryValue = string | string[] | undefined;
export type CatalogQuery = Record<string, QueryValue>;

export type CatalogFilters = {
  search: string;
  materials: string[];
  sizes: string[];
  colors: string[];
  patterns: string[];
  brands: string[];
  currency: string;
  minPrice: string;
  maxPrice: string;
  inStock: boolean;
  onSale: boolean;
  sort: ProductSort;
  page: number;
  section: string;
};

export const EMPTY_CATALOG_FILTERS: CatalogFilters = {
  search: '',
  materials: [],
  sizes: [],
  colors: [],
  patterns: [],
  brands: [],
  currency: '',
  minPrice: '',
  maxPrice: '',
  inStock: false,
  onSale: false,
  sort: 'newest',
  page: 1,
  section: ''
};

function firstQueryValue(value: QueryValue): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

function queryList(value: QueryValue): string[] {
  const raw = Array.isArray(value) ? value : value === undefined ? [] : [value];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    for (const part of item.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(trimmed.slice(0, 80));
      if (result.length >= 20) return result;
    }
  }
  return result;
}

function booleanQuery(value: QueryValue): boolean {
  const raw = firstQueryValue(value).toLowerCase();
  return raw === '1' || raw === 'true';
}

function priceQuery(value: QueryValue): string {
  const raw = firstQueryValue(value).trim();
  if (!raw) return '';
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? raw : '';
}

function positiveInteger(value: QueryValue, fallback: number): number {
  const parsed = Number.parseInt(firstQueryValue(value), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function isCatalogSection(value: string): boolean {
  return HOMEPAGE_SECTION_OPTIONS.some((option) => option.key === value);
}

export function parseCatalogFilters(query: CatalogQuery): CatalogFilters {
  const sortRaw = firstQueryValue(query.sort);
  const sort = PRODUCT_SORT_OPTIONS.some((option) => option.value === sortRaw)
    ? (sortRaw as ProductSort)
    : 'newest';
  const sectionRaw = firstQueryValue(query.section);
  const currencyRaw = firstQueryValue(query.currency).trim().toUpperCase();

  return {
    search: firstQueryValue(query.search).trim().slice(0, 100),
    materials: queryList(query.material),
    sizes: queryList(query.size),
    colors: queryList(query.color),
    patterns: queryList(query.pattern),
    brands: queryList(query.brand),
    currency: isCurrencyCode(currencyRaw) ? currencyRaw : '',
    minPrice: priceQuery(query.min_price),
    maxPrice: priceQuery(query.max_price),
    inStock: booleanQuery(query.in_stock),
    onSale: booleanQuery(query.on_sale),
    sort,
    page: positiveInteger(query.page, 1),
    section: isCatalogSection(sectionRaw) ? sectionRaw : ''
  };
}

function appendList(params: URLSearchParams, key: string, values: string[]) {
  for (const value of values) {
    if (value.trim()) params.append(key, value.trim());
  }
}

/** Shared serializer for both page URLs and `/api/products` query strings. */
export function catalogSearchParams(
  filters: CatalogFilters,
  options: { includePage?: boolean } = {}
): URLSearchParams {
  const params = new URLSearchParams();
  const includePage = options.includePage !== false;

  if (filters.search.trim()) params.set('search', filters.search.trim());
  appendList(params, 'material', filters.materials);
  appendList(params, 'size', filters.sizes);
  appendList(params, 'color', filters.colors);
  appendList(params, 'pattern', filters.patterns);
  appendList(params, 'brand', filters.brands);
  if (isCurrencyCode(filters.currency)) params.set('currency', filters.currency);

  const minPrice = priceQuery(filters.minPrice);
  const maxPrice = priceQuery(filters.maxPrice);
  if (minPrice) params.set('min_price', minPrice);
  if (maxPrice) params.set('max_price', maxPrice);
  if (filters.inStock) params.set('in_stock', '1');
  if (filters.onSale) params.set('on_sale', '1');
  if (filters.sort !== 'newest') params.set('sort', filters.sort);
  if (filters.section && isCatalogSection(filters.section)) params.set('section', filters.section);
  if (includePage && filters.page > 1) params.set('page', String(filters.page));

  return params;
}

export function catalogApiPath(filters: CatalogFilters, categorySlug?: string | null): string {
  const params = catalogSearchParams(filters);
  params.set('limit', String(CATALOG_PAGE_SIZE));
  if (categorySlug) params.set('category', categorySlug);
  const queryString = params.toString();
  return `/api/products${queryString ? `?${queryString}` : ''}`;
}

export function catalogHref(
  basePath: string,
  filters: CatalogFilters,
  options: { includePage?: boolean } = {}
): string {
  const params = catalogSearchParams(filters, options);
  const queryString = params.toString();
  return `${basePath}${queryString ? `?${queryString}` : ''}`;
}

export function activeCatalogFilterCount(filters: CatalogFilters): number {
  let count = 0;
  if (filters.search.trim()) count += 1;
  if (filters.currency) count += 1;
  if (filters.minPrice || filters.maxPrice) count += 1;
  count += filters.materials.length;
  count += filters.sizes.length;
  count += filters.colors.length;
  count += filters.patterns.length;
  count += filters.brands.length;
  if (filters.inStock) count += 1;
  if (filters.onSale) count += 1;
  if (filters.section) count += 1;
  return count;
}

export function hasActiveCatalogFilters(filters: CatalogFilters): boolean {
  return activeCatalogFilterCount(filters) > 0 || filters.sort !== 'newest';
}

export function sectionLabel(section: string): string {
  return HOMEPAGE_SECTION_OPTIONS.find((option) => option.key === section)?.label ?? section;
}

export function catalogSlugLabel(slug: string): string {
  return slug
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function pageNumbers(current: number, totalPages: number): number[] {
  if (totalPages <= 0) return [];
  const wanted = new Set<number>([1, totalPages, current - 1, current, current + 1]);
  return [...wanted]
    .filter((page) => page >= 1 && page <= totalPages)
    .sort((a, b) => a - b);
}
