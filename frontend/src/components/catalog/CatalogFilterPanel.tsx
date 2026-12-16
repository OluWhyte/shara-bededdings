import { useEffect, useState } from 'react';
import Button from '@/components/ui/Button';
import { Checkbox, Input, Select } from '@/components/ui/Field';
import {
  currencyLabel,
  formatPrice,
  type ProductFacetOption,
  type ProductFacets
} from '@/lib/api';
import type { CatalogFilters } from '@/lib/catalog';
import { hasActiveCatalogFilters } from '@/lib/catalog';

type FilterPatch = Partial<CatalogFilters>;

type Props = {
  facets: ProductFacets | null;
  filters: CatalogFilters;
  onChange: (patch: FilterPatch) => void;
  onClearAll: () => void;
  idPrefix: string;
};

type MultiFilterKey = 'materials' | 'sizes' | 'colors' | 'patterns' | 'brands';

function cleanPrice(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? String(parsed) : '';
}

function CheckboxGroup({
  title,
  options,
  selected,
  onToggle
}: {
  title: string;
  options: ProductFacetOption[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  if (options.length === 0) return null;

  // Keep a selected value visible even if the current scope has zero matches,
  // so it can always be unchecked from the panel as well as from a chip.
  const merged = [...options];
  for (const value of selected) {
    if (!merged.some((option) => option.value.toLowerCase() === value.toLowerCase())) {
      merged.push({ value, count: 0 });
    }
  }
  merged.sort((a, b) => a.value.localeCompare(b.value, undefined, { sensitivity: 'base' }));

  return (
    <fieldset>
      <legend className="mb-2 text-xs font-medium uppercase tracking-widest text-faint">
        {title}
      </legend>
      <div className="space-y-2">
        {merged.map((option) => {
          const active = selected.some(
            (value) => value.toLowerCase() === option.value.toLowerCase()
          );
          return (
            <label
              key={option.value}
              className="flex cursor-pointer items-start gap-2 text-sm text-muted transition-colors hover:text-ink"
            >
              <Checkbox
                checked={active}
                onChange={() => onToggle(option.value)}
                className="mt-0.5 shrink-0"
              />
              <span className="min-w-0 flex-1 break-words">{option.value}</span>
              <span className="shrink-0 text-xs text-faint">{option.count}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export default function CatalogFilterPanel({
  facets,
  filters,
  onChange,
  onClearAll,
  idPrefix
}: Props) {
  const [minPrice, setMinPrice] = useState(filters.minPrice);
  const [maxPrice, setMaxPrice] = useState(filters.maxPrice);

  useEffect(() => {
    setMinPrice(filters.minPrice);
    setMaxPrice(filters.maxPrice);
  }, [filters.minPrice, filters.maxPrice]);

  if (!facets) {
    return <p className="text-sm text-faint">Loading filters…</p>;
  }

  const currencies = facets.currencies ?? [];
  const priceCurrency = facets.price_currency ?? (filters.currency || null);
  const priceDisabled = !priceCurrency && currencies.length > 1;

  function toggleList(key: MultiFilterKey, value: string) {
    const current = filters[key];
    const exists = current.some((item) => item.toLowerCase() === value.toLowerCase());
    const next = exists
      ? current.filter((item) => item.toLowerCase() !== value.toLowerCase())
      : [...current, value];
    onChange({ [key]: next, page: 1 });
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">Filters</h2>
        {hasActiveCatalogFilters(filters) && (
          <button
            type="button"
            onClick={onClearAll}
            className="text-xs font-medium text-muted underline underline-offset-2 transition-colors hover:text-ink"
          >
            Clear all
          </button>
        )}
      </div>

      <fieldset>
        <legend className="mb-2 text-xs font-medium uppercase tracking-widest text-faint">
          Currency
        </legend>
        <Select
          aria-label="Currency"
          value={filters.currency}
          onChange={(event) =>
            onChange({ currency: event.target.value, minPrice: '', maxPrice: '', page: 1 })
          }
        >
          <option value="">All currencies</option>
          {currencies.map((option) => (
            <option key={option.value} value={option.value}>
              {currencyLabel(option.value)} ({option.count})
            </option>
          ))}
        </Select>
        {currencies.length > 1 && (
          <p className="mt-2 text-xs text-faint">
            Choose one currency to filter or sort by price.
          </p>
        )}
      </fieldset>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          onChange({
            minPrice: cleanPrice(minPrice),
            maxPrice: cleanPrice(maxPrice),
            page: 1
          });
        }}
      >
        <fieldset>
          <legend className="mb-2 text-xs font-medium uppercase tracking-widest text-faint">
            Price range
          </legend>
          <div className="flex items-center gap-2">
            <label htmlFor={`${idPrefix}-min-price`} className="sr-only">
              Minimum price
            </label>
            <Input
              id={`${idPrefix}-min-price`}
              variant="bare"
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              value={minPrice}
              onChange={(event) => setMinPrice(event.target.value)}
              placeholder="Min"
              className="flex-1 py-1.5 text-sm"
              disabled={priceDisabled}
            />
            <span aria-hidden className="text-sm text-faint">
              –
            </span>
            <label htmlFor={`${idPrefix}-max-price`} className="sr-only">
              Maximum price
            </label>
            <Input
              id={`${idPrefix}-max-price`}
              variant="bare"
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              value={maxPrice}
              onChange={(event) => setMaxPrice(event.target.value)}
              placeholder="Max"
              className="flex-1 py-1.5 text-sm"
              disabled={priceDisabled}
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            size="xs"
            className="mt-2 w-full"
            disabled={priceDisabled}
          >
            Apply price
          </Button>
          {priceCurrency && (facets.price_min !== null || facets.price_max !== null) ? (
            <p className="mt-2 text-xs text-faint">
              Range in this collection: {formatPrice(facets.price_min ?? 0, priceCurrency)} –{' '}
              {formatPrice(facets.price_max ?? 0, priceCurrency)}
            </p>
          ) : priceDisabled ? (
            <p className="mt-2 text-xs text-faint">
              Select a currency above to use the price range.
            </p>
          ) : null}
        </fieldset>
      </form>

      <fieldset>
        <legend className="mb-2 text-xs font-medium uppercase tracking-widest text-faint">
          Availability
        </legend>
        <div className="space-y-2">
          <label className="flex cursor-pointer items-start gap-2 text-sm text-muted transition-colors hover:text-ink">
            <Checkbox
              checked={filters.inStock}
              onChange={() => onChange({ inStock: !filters.inStock, page: 1 })}
              className="mt-0.5 shrink-0"
            />
            <span className="min-w-0 flex-1">In stock only</span>
            <span className="shrink-0 text-xs text-faint">{facets.in_stock_count}</span>
          </label>
          <label className="flex cursor-pointer items-start gap-2 text-sm text-muted transition-colors hover:text-ink">
            <Checkbox
              checked={filters.onSale}
              onChange={() => onChange({ onSale: !filters.onSale, page: 1 })}
              className="mt-0.5 shrink-0"
            />
            <span className="min-w-0 flex-1">On sale</span>
            <span className="shrink-0 text-xs text-faint">{facets.on_sale_count}</span>
          </label>
        </div>
      </fieldset>

      <CheckboxGroup
        title="Brand"
        options={facets.brands}
        selected={filters.brands}
        onToggle={(value) => toggleList('brands', value)}
      />
      <CheckboxGroup
        title="Material"
        options={facets.materials}
        selected={filters.materials}
        onToggle={(value) => toggleList('materials', value)}
      />
      <CheckboxGroup
        title="Size"
        options={facets.sizes}
        selected={filters.sizes}
        onToggle={(value) => toggleList('sizes', value)}
      />
      <CheckboxGroup
        title="Colour"
        options={facets.colors}
        selected={filters.colors}
        onToggle={(value) => toggleList('colors', value)}
      />
      <CheckboxGroup
        title="Pattern"
        options={facets.patterns}
        selected={filters.patterns}
        onToggle={(value) => toggleList('patterns', value)}
      />
    </div>
  );
}
