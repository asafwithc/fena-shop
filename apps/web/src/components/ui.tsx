import type { ReactNode } from 'react';
import type { PaymentStatus } from '@fena/shared';
import { paymentStatusLabel } from '../lib/format';

const statusTone: Record<PaymentStatus, string> = {
  pending: 'warn',
  paid: 'ok',
  expired: 'neutral',
  refund_pending: 'info',
  refunded: 'neutral',
};

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  return <span className={`badge badge-${statusTone[status]}`}>{paymentStatusLabel[status]}</span>;
}

export function Badge({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'info' | 'neutral'; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

/** Shows an API or network error message. */
export function ErrorBanner({ error, title }: { error: unknown; title?: string }) {
  if (!error) return null;
  return (
    <div className="banner banner-error" role="alert">
      {title && <strong>{title} </strong>}
      {error instanceof Error ? error.message : 'Something went wrong.'}
    </div>
  );
}

export function QuantityStepper({
  value,
  max,
  onChange,
  label,
  disabled,
}: {
  value: number;
  max: number;
  onChange: (value: number) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" onClick={() => onChange(value - 1)} disabled={disabled || value <= 1} aria-label="Decrease">
        −
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={max}
        value={value}
        disabled={disabled}
        aria-label="Quantity"
        onChange={(e) => {
          const n = Math.floor(Number(e.target.value));
          if (Number.isFinite(n) && n >= 1) onChange(Math.min(n, max));
        }}
      />
      <button type="button" onClick={() => onChange(value + 1)} disabled={disabled || value >= max} aria-label="Increase">
        +
      </button>
    </div>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <p className="muted" role="status">
      {label}
    </p>
  );
}
