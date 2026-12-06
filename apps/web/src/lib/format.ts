import type { Country, Currency, OrderStatus, PaymentStatus } from '@fena/shared';

export { formatBps, formatMoney } from '@fena/shared';

export const countryName = (c: Country) => (c === 'GB' ? 'United Kingdom' : 'Ireland');

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

/** "9:05" for a countdown. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** "in 8s", "in 2 min" */
export function formatRelative(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `in ${s}s` : `in ${Math.round(s / 60)} min`;
}

export const paymentStatusLabel: Record<PaymentStatus, string> = {
  pending: 'Awaiting payment',
  paid: 'Paid',
  expired: 'Expired',
  refund_pending: 'Refund in progress',
  refunded: 'Refunded',
};

export const orderStatusLabel: Record<OrderStatus, string> = {
  awaiting_payment: 'Order open',
  confirmed: 'Order confirmed',
  cancelled: 'Order cancelled',
};

export const currencySymbol = (c: Currency) => (c === 'GBP' ? '£' : '€');
