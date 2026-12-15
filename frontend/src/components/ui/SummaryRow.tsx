import type { ReactNode } from 'react';

type Props = {
  label: ReactNode;
  children: ReactNode;
  emphasis?: boolean;
  className?: string;
};

/** One label/value line in an order or cart totals block. */
export default function SummaryRow({ label, children, emphasis = false, className = '' }: Props) {
  return (
    <div className={`flex justify-between gap-6 ${className}`.trim()}>
      <span className={`min-w-0 ${emphasis ? '' : 'text-subtle'}`}>{label}</span>
      <span className="shrink-0 text-right">{children}</span>
    </div>
  );
}