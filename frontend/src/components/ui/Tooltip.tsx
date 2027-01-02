type Props = {
  tip: string;
};

/**
 * A small ⓘ icon that shows its `tip` text as a native browser tooltip on
 * hover/focus. No JS, no portal, no library — just a focusable span with a
 * `title` attribute. Place it inline after a field label.
 */
export default function Tooltip({ tip }: Props) {
  return (
    <span
      title={tip}
      tabIndex={0}
      aria-label={tip}
      className="ml-1 inline-flex h-3.5 w-3.5 cursor-default items-center justify-center rounded-full border border-current align-middle text-[9px] font-bold text-faint focus:outline-none focus:ring-1 focus:ring-ink"
    >
      i
    </span>
  );
}
