import type { NormalizedColorVariant } from '@/lib/productColors';

type Props = {
  variants: NormalizedColorVariant[];
  selectedName: string | null;
  onSelect: (name: string) => void;
  size?: 'sm' | 'md';
  className?: string;
};

export default function ProductColorSwatches({
  variants,
  selectedName,
  onSelect,
  size = 'sm',
  className = ''
}: Props) {
  if (variants.length === 0) return null;

  const selected = selectedName
    ? variants.find((variant) => variant.name === selectedName) ?? null
    : null;
  const buttonSize = size === 'md' ? 'h-7 w-7' : 'h-5 w-5';

  return (
    <div className={className}>
      <p className="text-xs text-faint">
        {selected ? (
          <>
            Colour: <span className="font-medium text-label">{selected.name}</span>
          </>
        ) : (
          'Available colours'
        )}
      </p>
      <div
        role="group"
        aria-label="Available colours"
        className="mt-1.5 flex flex-wrap items-center gap-2"
      >
        {variants.map((variant) => {
          const active = variant.name === selectedName;
          return (
            <button
              key={variant.name}
              type="button"
              title={variant.name}
              aria-label={`Show ${variant.name}`}
              aria-pressed={active}
              onClick={() => onSelect(variant.name)}
              className={`${buttonSize} relative shrink-0 rounded-full border border-line-strong transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-1 ${
                active ? 'ring-2 ring-ink ring-offset-2' : 'hover:scale-110'
              }`}
              style={{ backgroundColor: variant.hex }}
            >
              <span className="sr-only">{variant.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
