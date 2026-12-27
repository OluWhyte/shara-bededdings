import type { BadgeTone } from '@/components/ui/Badge';

const ORDER_STATUS_TONES: Record<string, BadgeTone> = {
  pending: 'warning',
  processing: 'info',
  shipped: 'progress',
  delivered: 'success',
  cancelled: 'danger'
};

/** Badge tone for an order fulfilment status. */
export function orderStatusTone(status: string): BadgeTone {
  return ORDER_STATUS_TONES[status] ?? 'neutral';
}

/** Badge tone for an order payment status. */
export function paymentStatusTone(status: string): BadgeTone {
  if (status === 'paid') return 'success';
  if (status === 'pending') return 'warning';
  // A refund is a completed outcome, not a failure.
  if (status === 'refunded') return 'neutral';
  return 'danger';
}